import Foundation
import Observation
import OpenClawChatUI

/// A key of a chat this phone started; only those can be side chats.
func isRoomKey(_ key: String, mainKey: String) -> Bool { key.hasPrefix(phoneMain(mainKey) + "-") }

/// Whether the chat on screen is a side chat, so it gets its own title and the way back.
func inRoom(_ key: String, mainKey: String, rooms: [PinkieRoom], support: RoomSupport) -> Bool {
    support == .yes && key != phoneMain(mainKey) && (rooms.contains { $0.key == key } || isRoomKey(key, mainKey: mainKey))
}

/// A side chat without a name of its own shows the title its conversation got by itself.
func roomName(_ key: String, mainKey: String, rooms: [PinkieRoom], sessions: [OpenClawChatSessionEntry]) -> String {
    if let title = rooms.first(where: { $0.key == key })?.title, !title.isEmpty { return title }
    return sessionTitle(key, mainKey: mainKey, sessions: sessions)
}

/// The list the drawer shows: current or archived, narrowed by what was typed.
func roomRows(_ rooms: [PinkieRoom], archived: Bool, query: String, name: (PinkieRoom) -> String) -> [PinkieRoom] {
    let words = query.trimmingCharacters(in: .whitespacesAndNewlines)
    return rooms.filter { $0.archived == archived && (words.isEmpty || name($0).localizedCaseInsensitiveContains(words) || $0.last.localizedCaseInsensitiveContains(words)) }
}

/// Each conversation keeps what was not sent, and where it was read to.
@MainActor
final class RoomKeeping {
    private struct Draft {
        var input: String
        var attachments: [OpenClawPendingAttachment]
    }

    private var drafts: [String: Draft] = [:]
    /// When the message the reader had at the top was said; absent means at the newest line.
    var places: [String: Double] = [:]

    /// Puts the composer's words away with the chat they belong to and takes out the other one's.
    /// Returns false when the chat would not switch, leaving everything as it was.
    @discardableResult
    func move(_ chat: OpenClawChatViewModel, to key: String) -> Bool {
        let from = chat.sessionKey
        guard from != key else { return true }
        let leaving = Draft(input: chat.input, attachments: chat.attachments)
        chat.input = ""
        chat.attachments = []
        chat.switchSession(to: key)
        guard chat.sessionKey == key else {
            chat.input = leaving.input
            chat.attachments = leaving.attachments
            return false
        }
        self.drafts[from] = leaving
        let next = self.drafts.removeValue(forKey: key)
        chat.input = next?.input ?? ""
        chat.attachments = next?.attachments ?? []
        return true
    }

    func forget(_ key: String) {
        self.drafts[key] = nil
        self.places[key] = nil
    }

    func clear() {
        self.drafts = [:]
        self.places = [:]
    }
}
