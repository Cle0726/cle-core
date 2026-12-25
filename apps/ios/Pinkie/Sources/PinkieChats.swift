import Foundation

/// Renames and deletes conversations on the connected computer.
struct PinkieChats: Sendable {
    let request: PinkieRequest

    func rename(_ key: String, to name: String) async throws {
        do {
            try await self.send("sessions.patch", ["key": key, "label": name.trimmingCharacters(in: .whitespacesAndNewlines)])
        } catch let problem as PinkieProblem where problem.code != nil {
            throw PinkieProblem(text: problem.text.contains("already in use") ? "已经有同名的对话了。" : "没有改成，请再试一次。")
        }
    }

    /// A phone may only delete archived chats, so it archives first; a chat that then stays is put back.
    func delete(_ key: String) async throws {
        do {
            try await self.archive(key)
            try await self.remove(key)
        } catch let problem as PinkieProblem where problem.code != nil {
            let working = problem.text.contains("active run") || problem.text.contains("still active")
            throw PinkieProblem(text: working ? "它正在干活，停下来再删。" : "没有删掉，请再试一次。")
        }
    }

    private func archive(_ key: String) async throws {
        do {
            try await self.setArchived(key, true)
        } catch let problem as PinkieProblem where problem.code == nil {
            // No answer: it may have been archived all the same.
            try? await self.setArchived(key, false)
            throw problem
        }
    }

    private func remove(_ key: String) async throws {
        do {
            try await self.send("sessions.delete", ["key": key, "deleteTranscript": true, "archivedOnly": true])
        } catch let problem as PinkieProblem where problem.code != nil {
            // Without an answer it may well be deleted, and putting it back would make an empty chat of it.
            try? await self.setArchived(key, false)
            throw problem
        }
    }

    private func setArchived(_ key: String, _ archived: Bool) async throws {
        try await self.send("sessions.patch", ["key": key, "archived": archived])
    }

    private func send(_ method: String, _ params: [String: Any]) async throws {
        _ = try await self.request(method, jsonText(params), 20)
    }
}
