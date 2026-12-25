import Foundation

/// Renames and deletes conversations on the connected computer.
struct PinkieChats: Sendable {
    let request: PinkieRequest

    func rename(_ key: String, to name: String) async throws {}

    func delete(_ key: String) async throws {
        _ = try await self.request("sessions.delete", jsonText(["key": key, "deleteTranscript": true, "archivedOnly": true]), 20)
    }
}
