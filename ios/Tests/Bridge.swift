// Run on macOS from the repository root. The test talks only to its temporary
// desktop and relay over loopback, using the same CryptoKit / URLSession code as iOS.
import Foundation

@main
struct Bridge {
    static func main() async throws {
        let rows = PatchRow.numbered(["+untracked", "@@ -5,2 +7,3 @@", " one", "-two", "+three", "+four",
                                     "\\ No newline", "@@ -19 +42 @@", " context", "@@ broken", "+none"])
        precondition(rows.map(\.number) == [nil, nil, 7, 6, 8, 9, nil, nil, 42, nil, nil])
        let mock = URL(string: "https://linku-fixture.supabase.co/auth/v1/authorize?provider=apple&redirect_to=linku%3A%2F%2Fphone%2Fsign-in&code_challenge_method=s256&code_challenge=test")!
        let login = PhoneLogin(ticket: "device-bound", url: mock)
        let authorize = try login.authorizeURL(provider: "apple")
        precondition(authorize == mock)
        precondition((try? login.authorizeURL(provider: "google")) == nil)
        let verify = try login.verification(URL(string: "linku://phone/sign-in?code=temp-code")!)
        precondition(verify.ticket == login.ticket && verify.code == "temp-code")
        for url in ["https://phone/sign-in?code=temp-code", "linku://other/sign-in?code=temp-code",
                    "linku://phone/sign-in?code=short", "linku://phone/sign-in?code=temp-code&code=duplicate"] {
            precondition((try? login.verification(URL(string: url)!)) == nil)
        }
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
        let project = initial.projects[0].id
        var models = Request(.models)
        models.engine = "Codex"
        models.projectId = project
        let catalog = try await execute(models).models
        guard let pro = catalog?.options.first(where: { $0.model == "codex-pro" }),
              pro.fast == true, pro.efforts?.contains("high") == true else { throw LinkError("Missing model") }
        var folder = Request(.folder)
        folder.projectId = project
        let files = try await execute(folder).folder
        precondition(files?.entries.contains { $0.name == "app.ts" } == true)
        let bytes = Data(repeating: 42, count: 49157)
        let transfer = UUID().uuidString.lowercased()
        for offset in stride(from: 0, to: bytes.count, by: 36864) {
            let end = min(bytes.count, offset + 36864)
            var upload = Request(.upload)
            upload.projectId = project
            upload.path = "iPhone.bin"
            upload.transfer = transfer
            upload.offset = offset
            upload.total = bytes.count
            upload.data = bytes.subdata(in: offset..<end).base64URL
            let result = try await execute(upload)
            precondition(result.offset == end)
        }
        var preview = Request(.preview)
        preview.projectId = project
        preview.path = "iPhone.bin"
        let file = try await execute(preview).file
        var download = Request(.download)
        download.projectId = project
        download.path = preview.path
        download.offset = 0
        download.revision = file?.revision
        let block = try await execute(download).file
        precondition(block?.data == bytes.base64URL)

        var shell = Request(.terminal)
        shell.projectId = project
        shell.action = "send"
        shell.command = "printf 'linku-%s' 'ok'"
        _ = try await execute(shell)
        var received = false
        for _ in 0..<20 {
            var read = Request(.terminal)
            read.projectId = project
            read.action = "read"
            if try await execute(read).terminal?.text?.contains("linku-ok") == true {
                received = true
                break
            }
            try await Task.sleep(for: .milliseconds(150))
        }
        precondition(received)
        var close = Request(.terminal)
        close.projectId = project
        close.action = "stop"
        _ = try await execute(close)
        var create = Request(.send)
        create.choice = pro.key
        create.effort = "high"
        create.serviceTier = "priority"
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
        var patch = Request(.diff, session: ready.records.first)
        patch.scope = "turn"
        let diff = try await execute(patch).diff
        precondition(diff?.files.first?.lines.contains("+export const mode = 'ready'") == true)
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
        guard let second = readLine() else { throw LinkError("Missing personal test invitation") }
        let phone = try await Transport.pair(Device.invitation(second))
        let synced = try await Transport.call(Request(.sync), using: phone)
        guard let overview = synced.view, overview.rights.personal == true, overview.next == nil,
              overview.records.count == 1032, let oldest = overview.records.last else {
            throw LinkError("Personal library was not completely loaded")
        }
        precondition(Set(overview.records.map(\.id)).count == 1032 && oldest.title == "历史会话 0")
        let archive = try await Transport.call(Request(.sync, session: oldest), using: phone)
        precondition(archive.view?.thread?.turns.first?.a == "A0")
        var revoke = Request(.logout)
        revoke.epoch = archive.epoch
        revoke.time = archive.time
        _ = try await Transport.call(revoke, using: phone)
        guard let config = readLine(), let port = readLine().flatMap(Int.init) else { throw LinkError("No account fixture") }
        precondition((try? AccountDirectory(code)) == nil)
        precondition((try? AccountDirectory(config.replacingOccurrences(of: "sb_publishable_", with: "sb_secret_"))) == nil)
        precondition((try? AccountDirectory(config.replacingOccurrences(of: "supabase.co", with: "invalid.local"))) == nil)
        let service = try AccountDirectory(config) { request in
            guard let url = request.url, url.host == "example-fixture.supabase.co",
                  var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
                throw LinkError("Expected an isolated fixture service")
            }
            parts.scheme = "http"
            parts.host = "127.0.0.1"
            parts.port = port
            var local = request
            local.url = parts.url
            return try await URLSession.shared.data(for: local)
        }
        let signIn = try service.begin()
        let query = URLComponents(url: signIn.url, resolvingAgainstBaseURL: false)?.queryItems
        let challenge = query?.first(where: { $0.name == "code_challenge" })?.value
        guard let challenge, let url = URL(string: "linku://phone/sign-in?code=" + challenge) else {
            throw LinkError("Missing challenge")
        }
        let account = try await service.verify(signIn, callback: url)
        let hosts = try await service.list(account)
        guard hosts.count == 1, let pc = hosts.first else { throw LinkError("Account isolation failed") }
        let ticket = try await service.prepare(pc, for: account)
        let personal = try await Transport.pair(ticket)
        await service.end(account)
        let full = try await Transport.call(Request(.sync), using: personal)
        precondition(full.view?.signedIn == true && full.view?.records.count == 1032)
        precondition(full.view?.rights.terminal != true && full.view?.rights.approve == false)
        var logout = Request(.logout)
        logout.epoch = full.epoch
        logout.time = full.time
        _ = try await Transport.call(logout, using: personal)
        print("Swift / Node same-account login, pairing, 1032 sessions, diff, model, file transfer, shell, approve, answer, stop and revoke passed")
    }
}
