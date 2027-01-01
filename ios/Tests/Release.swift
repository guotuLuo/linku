// Runs on the Mac build host, without contacting any real release server.
import Foundation
import CryptoKit

@main
struct ReleaseCheck {
    @MainActor static func main() async throws {
        let key = Curve25519.Signing.PrivateKey()
        let publisher = key.publicKey.rawRepresentation.base64EncodedString()
        let archive = Data("isolated Xcode archive".utf8)
        let digest = SHA256.hash(data: archive).map { String(format: "%02x", $0) }.joined()
        let zip = ["size": archive.count, "sha256": digest] as [String: Any]
        func signed(_ version: String) throws -> Data {
            let release: [String: Any] = [
                "app": "guotuLuo/linku", "version": version, "schema": 1, "notes": ["新版本"],
                "assets": ["ios-source": zip]
            ]
            let content = try JSONSerialization.data(withJSONObject: release)
            return try JSONSerialization.data(withJSONObject: [
                "payload": content.base64EncodedString(),
                "signature": key.signature(for: content).base64EncodedString()
            ])
        }
        let valid = try signed("1.10.1")
        let decoded = try PhoneRelease.verified(valid, publisher: publisher)
        precondition(decoded.version == "1.10.1" && decoded.notes == ["新版本"])
        precondition((try? PhoneRelease.verified(valid)) == nil)
        for version in ["2..0", "../v1.0", "1.9.0-rc", "1.0.01"] {
            let invalid = try signed(version)
            precondition((try? PhoneRelease.verified(invalid, publisher: publisher)) == nil)
        }
        precondition(decoded.sourceURL.lastPathComponent == "linku-1.10.1-ios-source.zip")
        precondition(decoded.isNewer(than: "1.9.99") && !decoded.isNewer(than: "1.10.1"))
        try decoded.validate(archive)
        precondition((try? decoded.validate(Data(archive.dropLast()))) == nil)
        precondition((try? decoded.validate(Data(repeating: 1, count: archive.count))) == nil)

        let name = "linku-test-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: name)!
        defer { defaults.removePersistentDomain(forName: name) }
        let now = Date()
        var next = valid, calls = 0
        let service = PhoneUpdates(defaults: defaults, publisher: publisher) {
            calls += 1
            return next
        }
        precondition(service.automatic)
        await service.check(now: now)
        await service.check(now: now.addingTimeInterval(21599))
        precondition(calls == 1 && service.latest?.version == decoded.version)
        next = try signed("1.9.9")
        await service.check(now: now.addingTimeInterval(21600))
        await service.check(now: now.addingTimeInterval(21601))
        precondition(calls == 2 && service.latest?.version == decoded.version && !service.failed)
        service.automatic = false
        next = Data()
        await service.check(now: now.addingTimeInterval(35000))
        precondition(calls == 2)
        await service.check(manual: true)
        precondition(calls == 3 && service.failed && service.latest?.version == decoded.version)
        let restored = PhoneUpdates(defaults: defaults, publisher: publisher)
        precondition(!restored.automatic && restored.latest?.version == decoded.version && restored.checked != nil)
        precondition(PhoneUpdates(defaults: defaults).latest == nil)
        next = try signed("1.11.0")
        await service.check(manual: true)
        precondition(calls == 4 && service.latest?.version == "1.11.0" && !service.failed)
        print("iOS signature, source checksum, cadence, offline cache and rollback checks passed")
    }
}
