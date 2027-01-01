import Foundation
import CryptoKit

// The public project URL and publishable key identify a login service. Neither
// is sufficient to read the directory. OAuth credentials remain in this sheet.
struct AccountDirectory {
    struct SignIn {
        let url: URL
        fileprivate let verifier, provider: String
    }
    struct Identity {
        let owner: String
        fileprivate let token: String
    }
    struct Computer: Decodable, Identifiable {
        let owner, slot, invitation, relay, platform: String
        let desktop_key: String
        var id: String { slot }
    }
    private struct AuthUser: Decodable {
        struct Metadata: Decodable { let provider: String?; let providers: [String]? }
        let id: String
        let app_metadata: Metadata
    }
    private struct Token: Decodable { let access_token: String }
    typealias Load = (URLRequest) async throws -> (Data, URLResponse)
    let origin, provider: String
    private let key: String
    private let load: Load
    private let table = "/rest/v1/linku_phone_directory"
    private let columns = "owner,slot,invitation,relay,platform,desktop_key"

    init(_ value: String, load: @escaping Load = Transport.accountData) throws {
        let parts = value.trimmingCharacters(in: .whitespacesAndNewlines)
            .split(separator: "|", omittingEmptySubsequences: false).map(String.init)
        guard value.utf8.count < 400, parts.count == 4, parts[0] == "linku-login",
              ["google", "apple"].contains(parts[3]),
              parts[1].wholeMatch(of: #/https://[a-z0-9][a-z0-9-]{5,60}\.supabase\.co/#) != nil,
              parts[2].wholeMatch(of: #/sb_publishable_[A-Za-z0-9_-]{15,200}/#) != nil else {
            throw LinkError("请粘贴电脑上的登录配置，不能使用配对码或连接密钥。")
        }
        origin = parts[1]
        key = parts[2]
        provider = parts[3]
        self.load = load
    }

    func begin() throws -> SignIn {
        let verifier = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0).base64URL }
        let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URL
        var url = URLComponents(string: origin + "/auth/v1/authorize")
        url?.queryItems = [
            URLQueryItem(name: "provider", value: provider),
            URLQueryItem(name: "redirect_to", value: "linku://phone/sign-in"),
            URLQueryItem(name: "code_challenge_method", value: "s256"),
            URLQueryItem(name: "code_challenge", value: challenge),
        ]
        guard let target = url?.url else { throw LinkError("登录配置无效") }
        let login = PhoneLogin(ticket: "", url: target)
        return try SignIn(url: login.authorizeURL(provider: provider), verifier: verifier, provider: provider)
    }

    private func fetch(_ route: String, method: String = "GET", token: String? = nil,
                       body: [String: String]? = nil) async throws -> Data {
        guard let url = URL(string: origin + route) else { throw LinkError("登录地址无效") }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.httpMethod = method
        request.setValue(key, forHTTPHeaderField: "apikey")
        if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }
        if method == "PATCH" { request.setValue("return=representation", forHTTPHeaderField: "Prefer") }
        let (data, response) = try await load(request)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode),
              data.count < 512 * 1024 else {
            throw LinkError(route.hasPrefix(table) ? "设备目录不可用，请检查电脑上的免扫码设置。" : "登录未完成，请核对账号服务。")
        }
        return data
    }

    func verify(_ signIn: SignIn, callback: URL) async throws -> Identity {
        let proof = try PhoneLogin(ticket: "", url: signIn.url).verification(callback)
        guard let code = proof.code else { throw LinkError("未收到授权码") }
        let bytes = try await fetch("/auth/v1/token?grant_type=pkce", method: "POST", body: [
            "auth_code": code, "code_verifier": signIn.verifier,
        ])
        let token = try JSONDecoder().decode(Token.self, from: bytes).access_token
        guard !token.isEmpty, token.utf8.count < 65536,
              token.utf8.allSatisfy({ $0 >= 33 && $0 <= 126 }) else { throw LinkError("登录凭证无效") }
        do {
            let user = try await fetch("/auth/v1/user", token: token)
            let value = try JSONDecoder().decode(AuthUser.self, from: user)
            guard let id = UUID(uuidString: value.id), value.app_metadata.provider == signIn.provider
                    || value.app_metadata.providers?.contains(signIn.provider) == true else {
                throw LinkError("请使用电脑登录时选择的账号")
            }
            return Identity(owner: id.uuidString.lowercased(), token: token)
        } catch {
            await end(Identity(owner: "", token: token))
            throw error
        }
    }

    func end(_ account: Identity) async {
        _ = try? await fetch("/auth/v1/logout?scope=local", method: "POST", token: account.token)
    }

    func list(_ account: Identity) async throws -> [Computer] {
        let query = "?owner=eq.\(account.owner)&expires_at=gt.now&order=expires_at.desc&limit=32&select=\(columns)"
        let data = try await fetch(table + query, token: account.token)
        let rows = try JSONDecoder().decode([Computer].self, from: data)
        return rows.filter { pc in
            guard pc.owner == account.owner, UUID(uuidString: pc.slot)?.uuidString.lowercased() == pc.slot,
                  UUID(uuidString: pc.invitation)?.uuidString.lowercased() == pc.invitation,
                  ["Windows", "Mac", "Linux"].contains(pc.platform),
                  let key = Data(base64URL: pc.desktop_key), key.count == 65, key.first == 4 else { return false }
            return (try? Device.relay(pc.relay)) != nil
        }
    }

    func prepare(_ pc: Computer, for account: Identity) async throws -> Device {
        guard pc.owner == account.owner, UUID(uuidString: pc.slot) != nil,
              UUID(uuidString: pc.invitation) != nil, let bytes = Data(base64URL: pc.desktop_key) else {
            throw LinkError("请选择当前账号的电脑")
        }
        let peer = try P256.KeyAgreement.PublicKey(x963Representation: bytes)
        let phone = P256.KeyAgreement.PrivateKey()
        let shared = try phone.sharedSecretFromKeyAgreement(with: peer)
        let secret = shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: Data(pc.invitation.utf8),
            sharedInfo: Data("linku/1/account-pairing".utf8), outputByteCount: 32)
        let key = secret.withUnsafeBytes { Data($0).base64URL }
        let invitation = try Device.invitation("linku1|\(pc.relay)|\(pc.invitation)|\(key)")
        let query = "?owner=eq.\(account.owner)&slot=eq.\(pc.slot)&invitation=eq.\(pc.invitation)" +
            "&desktop_key=eq.\(pc.desktop_key)&expires_at=gt.now&select=\(columns)"
        let data = try await fetch(table + query, method: "PATCH", token: account.token, body: [
            "phone_key": phone.publicKey.x963Representation.base64URL,
        ])
        let result = try JSONDecoder().decode([Computer].self, from: data)
        guard result.count == 1, let row = result.first, row.owner == pc.owner, row.slot == pc.slot,
              row.invitation == pc.invitation, row.desktop_key == pc.desktop_key, row.relay == pc.relay else {
            throw LinkError("连接信息已变化，请刷新电脑列表")
        }
        return invitation
    }
}
