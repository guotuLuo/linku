// Run on macOS from the repository root. The test talks only to its temporary
// desktop and relay over loopback, using the same CryptoKit / URLSession code as iOS.
import Foundation

@main
struct Bridge {
    static func main() async throws {
        guard let code = readLine() else { throw LinkError("Missing test invitation") }
        let invitation = try Device.invitation(code)
        precondition(invitation.origin.host == "127.0.0.1")
        for bad in ["not-a-code", code + "x", code.replacingOccurrences(of: "127.0.0.1", with: "example.org"),
                    code.replacingOccurrences(of: "127.0.0.1", with: "user@127.0.0.1")] {
            precondition((try? Device.invitation(bad)) == nil)
        }
        let device = try await Transport.pair(invitation)
        precondition(device.key != invitation.key)
        do {
            _ = try await Transport.pair(invitation)
            throw LinkError("Code accepted twice")
        } catch let e as LinkError where e.status == 401 {}

        var epoch: String?
        var serverTime: Int64?
        func execute(_ action: Request) async throws -> Response {
            var message = action
            message.epoch = epoch
            message.time = serverTime
            let result = try await Transport.call(message, using: device)
            epoch = result.epoch
            serverTime = result.time
            return result
        }
        func lookup(_ id: String? = nil, until match: (Overview) -> Bool) async throws -> Overview {
            for _ in 0..<60 {
                var request = Request(.sync)
                request.id = id
                if let view = try await execute(request).view, match(view) { return view }
                try await Task.sleep(for: .milliseconds(150))
            }
            throw LinkError("Timed out waiting for test desktop")
        }

        let initial = try await lookup { $0.rights.start == true }
        precondition(initial.records.isEmpty)
        precondition(initial.projects.count == 1)
        var create = Request(.send)
        create.engine = "Codex"
        create.question = "iPhone 集成测试 🧪"
        create.projectId = initial.projects[0].id
        create.edit = true
        guard let id = try await execute(create).id else { throw LinkError("Missing new session") }
        let review = try await lookup(id) { $0.records.first?.approval != nil }
        precondition(review.records.count == 1 && review.thread?.turns.first?.q == create.question)
        var consent = Request(.decide, session: review.records.first)
        consent.requestId = review.records.first?.approval?.requestId
        consent.allow = true
        _ = try await execute(consent)
        let input = try await lookup(id) { $0.records.first?.input != nil }
        var answer = Request(.answer, session: input.records.first)
        answer.requestId = input.records.first?.input?.requestId
        answer.answers = ["继续"]
        _ = try await execute(answer)
        let ready = try await lookup(id) { $0.thread?.turns.last?.a == "已选 继续" }
        var followup = Request(.send, session: ready.records.first)
        followup.question = "第二轮只读"
        _ = try await execute(followup)
        let running = try await lookup(id) { $0.thread?.turns.count == 2 && $0.records.first?.running == true }
        _ = try await execute(Request(.stop, session: running.records.first))
        _ = try await lookup(id) { $0.records.first?.running == false }
        _ = try await execute(Request(.logout))
        do {
            _ = try await execute(Request(.sync))
            throw LinkError("Revocation did not take effect")
        } catch let e as LinkError where e.status == 401 {}
        print("Swift / Node cross-platform pairing, project, approve, answer, stop and revoke passed")
    }
}
