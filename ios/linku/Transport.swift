import Foundation
import CryptoKit

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

struct Transport {
    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.httpShouldSetCookies = false
        config.timeoutIntervalForRequest = 29
        config.timeoutIntervalForResource = 35
        config.waitsForConnectivity = false
        return URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
    }()

    static func accountData(_ request: URLRequest) async throws -> (Data, URLResponse) {
        try await session.data(for: request)
    }

    static func pair(_ invitation: Device) async throws -> Device {
        let key = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
        var message = Request(.pair)
        message.key = key.base64URL
        let reply = try await call(message, using: invitation)
        guard reply.id == invitation.id else { throw LinkError("配对未完成") }
        // The long-lived credential is independent of the single-use invitation.
        return Device(origin: invitation.origin, id: invitation.id, key: key)
    }

    static func call(_ request: Request, using device: Device) async throws -> Response {
        var reply = try await packet(request, using: device)
        guard request.op == .sync, request.before == nil, request.offset == nil,
              var view = reply.view, view.next != nil else { return reply }
        // An incomplete index would wrongly discard drafts and close the
        // selected thread. Never publish a page after the grant has changed.
        while let offset = view.next {
            try Task.checkCancellation()
            guard let key = view.pageKey, offset > 0,
                  offset == max(view.records.count, view.projects.count) else {
                throw LinkError("会话列表分页无效")
            }
            var next = Request(.sync)
            next.id = request.id
            next.offset = offset
            next.revision = key
            let response = try await packet(next, using: device)
            guard let page = response.view, page.pageKey == key else {
                // Data changed during paging. Let the next poll read a fresh snapshot.
                reply.view = nil
                return reply
            }
            if let following = page.next, following <= offset { throw LinkError("会话列表分页无效") }
            view.records.append(contentsOf: page.records)
            view.projects.append(contentsOf: page.projects)
            view.next = page.next
        }
        reply.view = view
        return reply
    }

    private static func packet(_ request: Request, using device: Device) async throws -> Response {
        var http = URLRequest(url: device.origin.appendingPathComponent("v1/phone"))
        http.httpMethod = "POST"
        http.cachePolicy = .reloadIgnoringLocalCacheData
        http.setValue("application/json", forHTTPHeaderField: "Content-Type")
        http.httpBody = try JSONEncoder().encode(Packet(request, using: device))
        let (data, response) = try await session.data(for: http)
        try Task.checkCancellation()
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        switch status {
        case 200:
            guard data.count <= 2 * 1024 * 1024 else { throw LinkError("回复过大，请在电脑上查看") }
            return try Packet.decode(data, using: device, request: request.request)
        case 401:
            throw LinkError(request.op == .pair ? "配对码已过期或已使用，请重新生成" : "设备授权已失效，请重新配对", status: 401)
        case 429: throw LinkError("请求较多，请稍后刷新", status: status)
        case 503: throw LinkError("电脑离线，请保持 linku 运行", status: status)
        case 504: throw LinkError("电脑暂未响应", status: status)
        default: throw LinkError("中转服务暂不可用", status: status)
        }
    }
}
