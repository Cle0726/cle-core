import Foundation

public struct OpenClawChatUnsentDraft: Equatable, Sendable {
    /// The message's idempotency key: sent again unchanged it carries the same one, so it cannot post twice.
    let key: String
    let sessionKey: String
    let text: String
    let attachmentIDs: [UUID]
    /// The computer answered and said no.
    public let refused: Bool
}

extension OpenClawChatViewModel {
    /// The key of the last try, while the composer still holds exactly what that try carried.
    func unsentKey(text: String, attachments: [OpenClawPendingAttachment], session: SessionSnapshot) -> String? {
        guard let unsent = self.unsentDraft,
              !unsent.refused,
              unsent.sessionKey == session.key,
              unsent.text == text.trimmingCharacters(in: .whitespacesAndNewlines),
              unsent.attachmentIDs == attachments.map(\.id)
        else { return nil }
        return unsent.key
    }

    /// Remembers that what the composer holds did not get through.
    func markUnsent(
        key: String,
        text: String,
        attachments: [OpenClawPendingAttachment],
        session: SessionSnapshot,
        refused: Bool = false)
    {
        self.unsentDraft = OpenClawChatUnsentDraft(
            key: key,
            sessionKey: session.key,
            text: text.trimmingCharacters(in: .whitespacesAndNewlines),
            attachmentIDs: attachments.map(\.id),
            refused: refused)
    }

    /// Puts a message that did not get through back into the composer, ahead of anything typed while it waited.
    func keepUnsent(
        key: String,
        text: String,
        attachments: [OpenClawPendingAttachment],
        session: SessionSnapshot,
        refused: Bool = false)
    {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        self.input = [words, self.input].filter { !$0.isEmpty }.joined(separator: "\n")
        let present = Set(self.attachments.map(\.id))
        self.attachments.insert(contentsOf: attachments.filter { !present.contains($0.id) }, at: 0)
        self.markUnsent(key: key, text: words, attachments: attachments, session: session, refused: refused)
    }

    /// A message found in the computer's own history did arrive, so it leaves the composer.
    func confirmUnsentDraft(in incoming: [OpenClawChatMessage]) {
        guard let unsent = self.unsentDraft else { return }
        let keys: Set<String> = [unsent.key, "\(unsent.key):user"]
        guard incoming.contains(where: { $0.role.lowercased() == "user" && $0.idempotencyKey.map(keys.contains) == true })
        else { return }
        self.unsentDraft = nil
        if !unsent.text.isEmpty {
            if self.input.trimmingCharacters(in: .whitespacesAndNewlines) == unsent.text {
                self.input = ""
            } else if self.input.hasPrefix(unsent.text + "\n") {
                self.input = String(self.input.dropFirst(unsent.text.count + 1))
            } else {
                // Changed by hand since: it is the user's to keep.
                return
            }
        }
        self.attachments.removeAll { unsent.attachmentIDs.contains($0.id) }
    }
}
