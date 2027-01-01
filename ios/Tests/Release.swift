// Runs on the Mac build host, without contacting any real release server.
import Foundation
import CryptoKit

@main
struct ReleaseCheck {
    static func main() throws {
        let key = Curve25519.Signing.PrivateKey()
        let publisher = key.publicKey.rawRepresentation.base64EncodedString()
        let zip = ["size": 123, "sha256": String(repeating: "a", count: 64)] as [String: Any]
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
        print("iOS update signature, source selection and version checks passed")
    }
}
