import Foundation
import Security

enum Keychain {
    private static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: (Bundle.main.bundleIdentifier ?? "linku") + ".pairing",
         kSecAttrAccount as String: "desktop"]
    }

    static func load() throws -> Device? {
        var read = query
        read[kSecMatchLimit as String] = kSecMatchLimitOne
        read[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(read as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data else {
            throw LinkError("请解锁 iPhone 后重试")
        }
        return try JSONDecoder().decode(Device.self, from: data)
    }

    static func save(_ value: Device) throws {
        let attrs: [String: Any] = [
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
            kSecValueData as String: try JSONEncoder().encode(value)]
        var result = SecItemUpdate(query as CFDictionary, attrs as CFDictionary)
        if result == errSecItemNotFound {
            result = SecItemAdd(query.merging(attrs) { _, v in v } as CFDictionary, nil)
        }
        guard result == errSecSuccess else { throw LinkError("无法保存配对，请在电脑撤销后重试") }
    }

    static func clear() throws {
        let result = SecItemDelete(query as CFDictionary)
        if result != errSecSuccess && result != errSecItemNotFound {
            throw LinkError("清除配对失败，请解锁后重试")
        }
    }
}
