import Foundation
import CryptoKit
import SwiftUI

private let releases = "https://github.com/guotuLuo/linku/releases"
private let current = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "—"

private struct SignedRelease: Decodable {
    let payload: Data
    let signature: Data
}

struct PhoneRelease: Decodable {
    private struct Asset: Decodable { let size: Int; let sha256: String }
    private let schema: Int
    private let app: String
    let version: String
    let notes: [String]
    private let assets: [String: Asset]
    static let publisher = "amGb1TQyncF1CA0yrr1XdJVhpsrVvH0aLfxIdUj+mnM="

    static func verified(_ data: Data, publisher: String = PhoneRelease.publisher) throws -> PhoneRelease {
        let decoder = JSONDecoder()
        guard data.count <= 32768, let key = Data(base64Encoded: publisher) else { throw URLError(.cannotDecodeContentData) }
        let message = try decoder.decode(SignedRelease.self, from: data)
        let signer = try Curve25519.Signing.PublicKey(rawRepresentation: key)
        guard signer.isValidSignature(message.signature, for: message.payload) else { throw URLError(.cannotDecodeContentData) }
        let release = try decoder.decode(PhoneRelease.self, from: message.payload)
        guard release.schema == 1, release.app == "guotuLuo/linku",
              release.version.split(separator: ".", omittingEmptySubsequences: false).count == 3,
              release.version.split(separator: ".", omittingEmptySubsequences: false).allSatisfy({ part in
                  part.count <= 6 && Int(part).map({ $0 >= 0 && String($0) == String(part) }) == true
              }), release.notes.count <= 8, release.notes.allSatisfy({ $0.utf16.count <= 500 }),
              let source = release.assets["ios-source"], (1...536870912).contains(source.size),
              source.sha256.utf8.count == 64, source.sha256.allSatisfy({ "0123456789abcdef".contains($0) })
        else { throw URLError(.cannotDecodeContentData) }
        return release
    }

    static func check() async throws -> PhoneRelease {
        let config = URLSessionConfiguration.ephemeral
        config.urlCredentialStorage = nil
        config.httpCookieStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForResource = 20
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let (bytes, response) = try await session.bytes(from: URL(string: releases + "/latest/download/linku-update.json")!)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
              let url = http.url, url.scheme == "https", url.port == nil, url.user == nil, url.password == nil,
              ["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"].contains(url.host ?? "")
        else { throw URLError(.badServerResponse) }
        var data = Data()
        for try await byte in bytes {
            guard data.count < 32768 else { throw URLError(.cannotDecodeContentData) }
            data.append(byte)
        }
        return try verified(data)
    }

    var newer: Bool { version.compare(current, options: .numeric) == .orderedDescending }
}

#if !LINKU_TESTS
struct SoftwareUpdate: View {
    @Environment(\.dismiss) private var dismiss
    @State private var release: PhoneRelease?
    @State private var checking = false
    @State private var failed = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("当前版本", value: "linku \(current)")
                    if let latest = release {
                        if latest.newer { LabeledContent("可用更新", value: latest.version) }
                        else { Label("已是最新版本", systemImage: "checkmark.circle") }
                    }
                    Button {
                        checking = true
                        failed = false
                        release = nil
                    } label: {
                        HStack {
                            Text(failed ? "重新检查" : "检查更新")
                            Spacer()
                            if checking { ProgressView() }
                        }
                    }.disabled(checking)
                } footer: {
                    if failed { Text("未能获取或验证更新，请稍后重试。") }
                }
                if let latest = release, latest.newer {
                    Section("更新内容") {
                        ForEach(latest.notes.indices, id: \.self) { index in
                            Text(verbatim: latest.notes[index]).font(.subheadline)
                        }
                    }
                }
                Section {
                    if let latest = release, latest.newer {
                        let asset = "/download/v\(latest.version)/linku-\(latest.version)-ios-source.zip"
                        ShareLink(item: URL(string: releases + asset)!) {
                            Label("分享 iOS 工程链接", systemImage: "square.and.arrow.up")
                        }
                    }
                    Link(destination: URL(string: releases + (release.map { "/tag/v\($0.version)" } ?? "/latest"))!) {
                        Label("查看发布页", systemImage: "arrow.up.right.square")
                    }
                } footer: {
                    Text("在 Mac 上用 Xcode 打开新版 iOS 工程，沿用原签名和包标识，覆盖安装到 iPhone。")
                }
            }
            .navigationTitle("软件更新")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } }
            }
            .task(id: checking) {
                guard checking else { return }
                do { release = try await PhoneRelease.check() }
                catch { failed = true }
                checking = false
            }
        }
    }
}
#endif
