import Foundation
import Security

/// The sign-in lives in the keychain and never leaves this device.
struct PinkieVault: Sendable {
    var service = "cv.cle0726.pinkie"
    private static let account = "session"

    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: self.service, kSecAttrAccount as String: Self.account]
    }

    func load() -> PinkieSession? {
        var found: CFTypeRef?
        let query = self.query.merging([kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]) { $1 }
        guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return nil }
        return try? JSONDecoder().decode(PinkieSession.self, from: data)
    }

    func save(_ session: PinkieSession?) {
        SecItemDelete(self.query as CFDictionary)
        guard let session, let data = try? JSONEncoder().encode(session) else { return }
        let item = self.query.merging([kSecValueData as String: data, kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 }
        SecItemAdd(item as CFDictionary, nil)
    }
}
