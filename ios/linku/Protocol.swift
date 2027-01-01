import Foundation
import CryptoKit

// Keep this small wire contract in sync with shared/phone.ts.
// Dates in packets are milliseconds since the Unix epoch.
struct Access: Decodable, Equatable {
    let reply, approve, stop: Bool
    let start, edit, answer, personal: Bool?
    let diff, files, upload, terminal, models: Bool?
}

struct Project: Decodable, Identifiable {
    let id, name: String
    let git, tools: Bool?
    let syncStatus: String?
}

struct Approval: Decodable, Identifiable {
    let requestId, kind, detail: String
    let reason: String?
    var id: String { requestId }
}

struct Questions: Decodable, Identifiable {
    struct Item: Decodable, Identifiable {
        struct Option: Decodable {
            let label, description: String
        }
        let id, header, question: String
        let isOther: Bool?
        let options: [Option]?
    }

    let requestId: String
    let questions: [Item]
    var id: String { requestId }
}

struct Session: Decodable, Identifiable, Hashable {
    struct Step: Decodable { let step, status: String }
    struct Tool: Decodable { let label, status: String }

    let id, title, engine, status: String
    let project, projectId, model, phase, needs: String?
    let at: Int64
    let queue, changes: Int?
    let tools: [Tool]?
    let steps: [Step]?
    let approval: Approval?
    let input: Questions?
    let editable: Bool?

    var date: Date { Date(timeIntervalSince1970: Double(at) / 1000) }
    var running: Bool { status == "busy" }
    var attention: Bool { needs != nil || status == "error" }
    var subtitle: String { [project, engine, model].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ") }
    var progress: String {
        if needs == "approval" { return "待审批" }
        if needs == "input" { return "待回答" }
        if status == "error" { return "需查看" }
        if !running { return (queue ?? 0) > 0 ? "排队中" : "已完成" }
        switch phase {
        case "waitingWriter": return "等待会话释放"
        case "thinking": return "思考中"
        case "formatting": return "整理回复"
        case "tool": return "使用工具"
        case "retry", "reconnecting": return "重新连接"
        default: return "进行中"
        }
    }

    static func == (lhs: Self, rhs: Self) -> Bool { lhs.id == rhs.id }
    func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

struct Message: Decodable, Identifiable {
    let at: Int64
    let q, a, status: String
    let truncated: Bool?
    let steers, textKey: String?
    let changes: Int?
    var id: Int64 { at }
}

struct QueueEntry: Decodable, Identifiable {
    let id, text: String
    let write: Bool
    let attachments: Int?
    let editId: String?
    let editing, canEdit, canSteer, canResume: Bool?
}

struct SessionQueue: Decodable {
    let key: String
    let paused: String?
    let full, editing, canSteer, steerWrites, canAdd: Bool?
    let items: [QueueEntry]
    var editor: QueueEntry? { items.first { $0.editId != nil } }
    var reason: String? {
        switch paused {
        case "failed": return "上一条执行失败"
        case "stopped": return "任务已停止"
        case "restart": return "电脑端已重启"
        case "unconfirmed": return "引导结果未确认，请先核对"
        case "permission": return "需重新确认权限"
        case .some: return "队列已暂停"
        case nil: return full == true ? "队列已满" : nil
        }
    }
}

struct Page: Decodable {
    let id: String
    let turns: [Message]
    let more: Bool
    let queue: SessionQueue?
}

struct Overview: Decodable {
    let revision, name: String
    let provider: String?
    let signedIn: Bool?
    let canOrganize, canSyncProjects: Bool?
    let expires: Int64
    let rights: Access
    let engines: [String]
    let pageKey: String?
    var next: Int?
    var projects: [Project]
    var records: [Session]
    let thread: Page?
}

struct Request: Encodable {
    enum Operation: String, Encodable {
        case pair, sync, send, queue, turnText, decide, answer, stop, logout
        case signIn, verifySignIn, signOut
        case library, importHistory, projectFolders, addProject, moveProject, syncProject
        case models, diff, folder, preview, download, upload, terminal
    }
    let request = UUID().uuidString.lowercased()
    let op: Operation
    var epoch: String?
    var time: Int64?
    var key, id, revision: String?
    var ticket, code, mode: String?
    var before, at: Int64?
    var question, engine, projectId, requestId, beforeId: String?
    var queueAction, queueKey, item, target, editId: String?
    var edit, allow: Bool?
    var answers: [String]?
    var source, choice, effort, serviceTier, scope: String?
    var path, transfer, data, action, command: String?
    var offset, total: Int?

    init(_ operation: Operation, session: Session? = nil) {
        op = operation
        id = session?.id
        at = session?.at
    }
}

struct ModelMenu: Decodable {
    struct Source: Decodable {
        let key, label: String
    }
    let sources: [Source]?
    let unavailable: Bool?
    struct Option: Decodable, Identifiable {
        let key, label, model: String
        let base, inherited, tier: String?
        let efforts: [String]?
        let fast: Bool?
        var id: String { key }
        var name: String { model.isEmpty ? (base.flatMap { $0.isEmpty ? nil : $0 } ?? "跟随配置") : model }
    }
    let current, effort, serviceTier: String?
    let options: [Option]
}

struct Patch: Decodable {
    struct File: Decodable, Identifiable {
        let name, state: String
        let lines: [String]
        let note: String?
        let plus, minus: Int
        var id: String { name }
    }
    let branch: String
    let files: [File]
    let partial: Bool?
}

struct Folder: Decodable {
    struct Entry: Decodable, Identifiable {
        let name: String
        let folder: Bool
        var id: String { name }
    }
    let entries: [Entry]
    let truncated: Bool
}

struct ProjectFile: Decodable {
    let size: Int
    let revision: String
    let text, data: String?
    let truncated: Bool?
}

struct ShellOutput: Decodable {
    let running: Bool
    let text: String?
    let revision: String
}

struct PhoneLogin: Decodable {
    let ticket: String
    let url: URL

    func authorizeURL(provider: String) throws -> URL {
        let parts = URLComponents(url: url, resolvingAgainstBaseURL: false)
        func param(_ key: String) -> String? { parts?.queryItems?.first { $0.name == key }?.value }
        guard url.scheme == "https", url.host?.hasSuffix(".supabase.co") == true,
              url.user == nil, url.password == nil, url.port == nil, url.fragment == nil,
              url.path == "/auth/v1/authorize", ["google", "apple"].contains(provider),
              param("provider") == provider, param("redirect_to") == "linku://phone/sign-in",
              param("code_challenge_method")?.lowercased() == "s256", param("code_challenge") != nil
        else { throw LinkError("登录地址无效") }
        return url
    }

    func verification(_ callback: URL) throws -> Request {
        guard callback.scheme == "linku", callback.host == "phone", callback.path == "/sign-in",
              callback.port == nil, callback.fragment == nil, callback.user == nil, callback.password == nil,
              let params = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems,
              params.count == 1, params[0].name == "code", let code = params[0].value,
              (8...256).contains(code.utf8.count) else { throw LinkError("未能完成登录，请核对电脑账号") }
        var request = Request(.verifySignIn)
        request.ticket = ticket
        request.code = code
        return request
    }
}

struct RemoteDirectory: Decodable, Identifiable, Hashable {
    let id, name: String
    let projectId: String?
    let root: Bool?
}

struct LibrarySource: Decodable, Identifiable {
    let id, label, engine: String
}

struct NativeRecord: Decodable, Identifiable {
    let id, engine, title: String
    let project: String?
    let at: Int64
    let count: Int
    let resumable: Bool
    let addProject, archived, truncated: Bool?
    let threadId, copiedId: String?
    var date: Date { Date(timeIntervalSince1970: Double(at) / 1000) }
}

struct TurnText: Decodable {
    let kind, text: String
    let next: Int?
}

struct Response: Decodable {
    let turnText: TurnText?
    let folders: [RemoteDirectory]?
    let sources: [LibrarySource]?
    let history: [NativeRecord]?
    let next: Int?
    let login: PhoneLogin?
    let request, epoch: String
    let time: Int64
    let id, error: String?
    let status: Int?
    var view: Overview?
    let models: ModelMenu?
    let diff: Patch?
    let folder: Folder?
    let file: ProjectFile?
    let offset: Int?
    let terminal: ShellOutput?
}

struct LinkError: LocalizedError {
    let message: String
    let status: Int
    init(_ message: String, status: Int = 0) {
        self.message = message
        self.status = status
    }
    var errorDescription: String? { message }
}

extension Data {
    var base64URL: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    init?(base64URL text: String) {
        let standard = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        self.init(base64Encoded: standard + String(repeating: "=", count: (4 - standard.utf8.count % 4) % 4))
        guard base64URL == text else { return nil }
    }
}

// A pairing code is deliberately not a website link or an iOS URL scheme.
// Only the in-app scanner / paste action reads it. It is never sent to a browser.
struct Device: Codable {
    let origin: URL
    let id: String
    let key: Data

    var address: String { origin.absoluteString.replacingOccurrences(of: "https://", with: "") }

    static func invitation(_ value: String) throws -> Device {
        let parts = value.trimmingCharacters(in: .whitespacesAndNewlines)
            .split(separator: "|", omittingEmptySubsequences: false).map(String.init)
        let invalid = LinkError("请扫描电脑上「设备配对」里的 linku 二维码")
        guard value.utf8.count <= 512, parts.count == 4, parts[0] == "linku1",
              UUID(uuidString: parts[2])?.uuidString.lowercased() == parts[2],
              let secret = Data(base64URL: parts[3]), secret.count == 32 else { throw invalid }
        return try Device(origin: relay(parts[1]), id: parts[2], key: secret)
    }

    static func relay(_ value: String) throws -> URL {
        guard value.utf8.count < 400, let url = URL(string: value), let host = url.host, !host.isEmpty,
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
              url.path.isEmpty, url.absoluteString == value else { throw LinkError("中转地址无效") }
        var secure = url.scheme == "https"
        #if LINKU_TESTS || (DEBUG && targetEnvironment(simulator))
        secure = secure || (url.scheme == "http" && host == "127.0.0.1")
        #endif
        guard secure else { throw LinkError("中转地址必须使用 HTTPS") }
        return url
    }
}

struct Packet: Codable {
    let id: String
    let box: String

    struct Reply: Decodable { let box: String }
    init(_ request: Request, using device: Device) throws {
        id = device.id
        let sealed = try AES.GCM.seal(JSONEncoder().encode(request),
            using: SymmetricKey(data: device.key), authenticating: Data("linku/1/phone/\(id)".utf8))
        guard let bytes = sealed.combined else { throw LinkError("无法加密消息") }
        box = bytes.base64URL
    }

    static func decode(_ data: Data, using device: Device, request: String) throws -> Response {
        let invalid = LinkError("无法验证电脑回复")
        guard let reply = try? JSONDecoder().decode(Reply.self, from: data),
              let bytes = Data(base64URL: reply.box),
              let sealed = try? AES.GCM.SealedBox(combined: bytes),
              let text = try? AES.GCM.open(sealed, using: SymmetricKey(data: device.key),
                                         authenticating: Data("linku/1/desktop/\(device.id)".utf8)),
              let result = try? JSONDecoder().decode(Response.self, from: text),
              result.request == request, UUID(uuidString: result.epoch) != nil,
              (0...9_007_199_254_740_991).contains(result.time) else { throw invalid }
        if let error = result.error { throw LinkError(error, status: result.status ?? 400) }
        return result
    }
}

// Use the old number for a removal and the new number for an insertion or
// context. A clipped or unexpected hunk must not invent source line numbers.
struct PatchRow: Identifiable {
    let id: Int
    let line: String
    let number: Int?
    var header: Bool { line.hasPrefix("@@") }

    static func numbered(_ lines: [String]) -> [PatchRow] {
        var old: Int?, new: Int?
        func start(_ token: Substring) -> Int? {
            guard let n = Int(token.dropFirst().prefix(while: { $0.isNumber })),
                  n >= 0, n <= Int.max - lines.count else { return nil }
            return n
        }
        return lines.enumerated().map { index, line in
            var number: Int?
            if line.hasPrefix("@@") {
                let parts = line.split(separator: " ", maxSplits: 3)
                old = parts.count >= 3 && parts[1].hasPrefix("-") ? start(parts[1]) : nil
                new = parts.count >= 3 && parts[2].hasPrefix("+") ? start(parts[2]) : nil
            } else if line.hasPrefix("-") {
                number = old
                old = old.map { $0 + 1 }
            } else if line.hasPrefix("+") {
                number = new
                new = new.map { $0 + 1 }
            } else if line.hasPrefix(" ") || line.isEmpty {
                number = new
                old = old.map { $0 + 1 }
                new = new.map { $0 + 1 }
            }
            return PatchRow(id: index, line: line, number: number)
        }
    }
}
