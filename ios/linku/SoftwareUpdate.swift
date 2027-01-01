import Foundation
import CryptoKit
import SwiftUI
import CoreTransferable
import UniformTypeIdentifiers

private let releases = "https://github.com/guotuLuo/linku/releases"
let phoneVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "—"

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
              let source = release.assets["ios-source"], (1...33554432).contains(source.size),
              source.sha256.utf8.count == 64, source.sha256.allSatisfy({ "0123456789abcdef".contains($0) })
        else { throw URLError(.cannotDecodeContentData) }
        return release
    }

    private static func download(_ url: URL, limit: Int) async throws -> Data {
        let config = URLSessionConfiguration.ephemeral
        config.urlCredentialStorage = nil
        config.httpCookieStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForResource = limit <= 32768 ? 20 : 120
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let (bytes, response) = try await session.bytes(from: url)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
              let target = http.url, target.scheme == "https", target.port == nil,
              target.user == nil, target.password == nil, http.expectedContentLength <= limit,
              ["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"].contains(target.host ?? "")
        else { throw URLError(.badServerResponse) }
        var data = Data()
        for try await byte in bytes {
            guard data.count < limit else { throw URLError(.cannotDecodeContentData) }
            data.append(byte)
        }
        return data
    }

    static func manifest() async throws -> Data {
        try await download(URL(string: releases + "/latest/download/linku-update.json")!, limit: 32768)
    }

    func isNewer(than installed: String) -> Bool {
        version.compare(installed, options: .numeric) == .orderedDescending
    }

    var name: String { "linku-\(version)-ios-source.zip" }
    var sourceURL: URL { URL(string: releases + "/download/v\(version)/" + name)! }
    var sourceSize: Int { assets["ios-source"]?.size ?? 0 }
    var page: URL { URL(string: releases + "/tag/v\(version)")! }

    func validate(_ data: Data) throws {
        guard let source = assets["ios-source"], data.count == source.size,
              SHA256.hash(data: data).map({ String(format: "%02x", $0) }).joined() == source.sha256
        else { throw URLError(.cannotDecodeContentData) }
    }

    func fetchArchive() async throws -> URL {
        let data = try await Self.download(sourceURL, limit: sourceSize)
        try validate(data)
        try Task.checkCancellation()
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("linku-updates", isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let file = root.appendingPathComponent(name)
        try data.write(to: file, options: .atomic)
        return file
    }
}

@MainActor
final class PhoneUpdates: ObservableObject {
    private enum Key {
        static let automatic = "linkuAutomaticUpdates"
        static let manifest = "linkuSignedRelease"
        static let checked = "linkuCheckedRelease"
    }
    @Published private(set) var latest: PhoneRelease?
    @Published private(set) var checked: Date?
    @Published private(set) var checking = false
    @Published private(set) var failed = false
    @Published var automatic: Bool {
        didSet { defaults.set(automatic, forKey: Key.automatic) }
    }
    private let defaults: UserDefaults
    private let publisher: String
    private var failedAt: Date?
    private let fetch: () async throws -> Data

    init(defaults: UserDefaults = .standard, publisher: String = PhoneRelease.publisher,
         fetch: @escaping () async throws -> Data = PhoneRelease.manifest) {
        self.defaults = defaults
        self.publisher = publisher
        self.fetch = fetch
        automatic = defaults.object(forKey: Key.automatic) == nil || defaults.bool(forKey: Key.automatic)
        if let data = defaults.data(forKey: Key.manifest),
           let release = try? PhoneRelease.verified(data, publisher: publisher) {
            latest = release
            checked = defaults.object(forKey: Key.checked) as? Date
        }
    }

    var available: PhoneRelease? {
        guard let latest, latest.isNewer(than: phoneVersion) else { return nil }
        return latest
    }

    func check(manual: Bool = false, now: Date = Date()) async {
        guard !checking else { return }
        if !manual {
            guard automatic else { return }
            if let checked, (0..<21600).contains(now.timeIntervalSince(checked)) { return }
            if let failedAt, (0..<1800).contains(now.timeIntervalSince(failedAt)) { return }
        }
        checking = true
        failed = false
        defer { checking = false }
        do {
            let data = try await fetch()
            try Task.checkCancellation()
            guard manual || automatic else { return }
            let release = try PhoneRelease.verified(data, publisher: publisher)
            if let latest, latest.isNewer(than: release.version) { throw URLError(.badServerResponse) }
            latest = release
            checked = now
            failedAt = nil
            defaults.set(data, forKey: Key.manifest)
            defaults.set(now, forKey: Key.checked)
        } catch {
            if !Task.isCancelled {
                failedAt = now
                failed = manual
            }
        }
    }
}

#if !LINKU_TESTS
private struct ProjectArchive: Transferable {
    let url: URL
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .zip) { archive in
            SentTransferredFile(archive.url)
        }
    }
}

private struct DownloadProject: View {
    let release: PhoneRelease
    @State private var file: URL?
    @State private var downloading = false
    @State private var error = false

    var body: some View {
        Section {
            if let file {
                ShareLink(item: ProjectArchive(url: file), preview: SharePreview(release.name)) {
                    Label("发送工程到 Mac", systemImage: "square.and.arrow.up")
                }
                Label("已校验 \(release.name)", systemImage: "checkmark.seal")
                    .font(.footnote).foregroundStyle(.secondary)
            } else {
                Button {
                    downloading.toggle()
                } label: {
                    HStack {
                        if downloading { ProgressView() }
                        else { Image(systemName: "arrow.down.circle") }
                        Text(downloading ? "取消下载" : error ? "重新下载工程" : "下载 iOS 工程")
                        Spacer()
                        Text(ByteCountFormatter.string(fromByteCount: Int64(release.sourceSize), countStyle: .file))
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                if error { Text("未能下载或校验工程，请重试。").font(.footnote).foregroundStyle(.secondary) }
            }
            ShareLink(item: release.sourceURL) {
                Label("分享工程链接", systemImage: "link")
            }
        } footer: {
            Text("通过隔空投送将工程发到 Mac。用 Xcode 沿用原签名和包标识，覆盖安装到 iPhone。")
        }
        .task(id: downloading) {
            guard downloading else { return }
            error = false
            do {
                let archive = try await release.fetchArchive()
                if !Task.isCancelled { file = archive }
            } catch {
                if !Task.isCancelled { self.error = true }
            }
            if !Task.isCancelled { downloading = false }
        }
    }
}

struct SoftwareUpdate: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var updates: PhoneUpdates
    @State private var manual = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("当前版本", value: "linku \(phoneVersion)")
                    if let release = updates.available {
                        LabeledContent("可用更新", value: release.version)
                    }
                    Button { manual = true } label: {
                        HStack {
                            Text(updates.failed ? "重新检查" : "检查更新")
                            Spacer()
                            if updates.checking { ProgressView() }
                            else if let checked = updates.checked {
                                Text(checked, format: .dateTime.month().day().hour().minute())
                                    .font(.footnote).foregroundStyle(.secondary)
                            }
                        }
                    }
                    .accessibilityLabel(updates.failed ? "重新检查" : "检查更新")
                    .disabled(updates.checking || manual)
                } footer: {
                    if updates.failed { Text("未能获取或验证更新，请稍后重试。") }
                    else if updates.latest != nil && updates.available == nil && !updates.checking {
                        Text("已是最新版本")
                    }
                }
                if let latest = updates.available {
                    DownloadProject(release: latest).id(latest.version)
                    Section("更新内容") {
                        ForEach(latest.notes.indices, id: \.self) { index in
                            Text(verbatim: latest.notes[index]).font(.subheadline)
                        }
                    }
                }
                Section {
                    Toggle("自动检查更新", isOn: $updates.automatic)
                    Link(destination: updates.latest?.page ?? URL(string: releases + "/latest")!) {
                        Label("查看发布页", systemImage: "arrow.up.right.square")
                    }
                } footer: {
                    Text("打开或返回 App 时从 GitHub 检查版本。安装新版需要 Mac 和 Xcode。")
                }
            }
            .navigationTitle("软件更新")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } }
            }
            .task(id: manual) {
                guard manual else { return }
                await updates.check(manual: true)
                manual = false
            }
        }
    }
}
#endif
