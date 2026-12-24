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

    private func pinQuery(_ computerId: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: self.service, kSecAttrAccount as String: "e2e.idpk.\(computerId)"]
    }

    func loadHostPin(_ computerId: String) -> String? {
        var found: CFTypeRef?
        let query = self.pinQuery(computerId).merging([kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]) { $1 }
        guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    func saveHostPin(_ computerId: String, idPk: String?) {
        SecItemDelete(self.pinQuery(computerId) as CFDictionary)
        guard let idPk, !idPk.isEmpty else { return }
        let item = self.pinQuery(computerId).merging([kSecValueData as String: Data(idPk.utf8), kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 }
        SecItemAdd(item as CFDictionary, nil)
    }
}
