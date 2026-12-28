import OpenClawChatUI
import SwiftUI

/// The side chat on screen: what the title shows and the way back.
struct RoomHere {
    let name: String
    let state: String?
}

extension PinkieModel {
    /// Nil on the main chat, on an old computer and in the phone's direct chat.
    @MainActor func roomHere(directMode: Bool) -> RoomHere? {
        guard !directMode, let chat = self.chat, inRoom(chat.sessionKey, mainKey: self.mainKey, rooms: self.rooms.rooms, support: self.rooms.support) else { return nil }
        let room = self.rooms.room(chat.sessionKey)
        return RoomHere(name: roomName(chat.sessionKey, mainKey: self.mainKey, rooms: self.rooms.rooms, sessions: chat.sessions), state: room?.stateLabel)
    }

    /// Goes to another conversation, each keeping its own unsent words.
    @MainActor func openRoom(_ key: String, keeping: RoomKeeping) {
        guard let chat = self.chat else { return }
        keeping.move(chat, to: key)
    }
}

/// Everything the side chats add around the home screen: the drawer beside it, the links inside
/// replies, and asking the computer again when something may have changed.
/// `footer` sits at the bottom of the drawer.
struct RoomShell<Page: View, Footer: View>: View {
    let model: PinkieModel
    let directMode: Bool
    let keeping: RoomKeeping
    @Binding var isOpen: Bool
    @ViewBuilder let footer: Footer
    @ViewBuilder let page: Page

    private var connected: Bool { self.model.connection == .on }
    private var current: String { self.model.chat?.sessionKey ?? phoneMain(self.model.mainKey) }
    private var unread: Bool { self.model.rooms.room(self.current)?.unread == true }

    var body: some View {
        let store = self.model.rooms
        RoomDrawerHost(isOpen: self.isOpen, onClose: { self.isOpen = false }) {
            RoomDrawer(
                store: store,
                directMode: self.directMode,
                mainKey: self.model.mainKey,
                current: self.current,
                sessions: self.model.chat?.sessions ?? [],
                onCreate: { title in
                    let made = try await store.create(title: title)
                    self.model.chat?.refresh()
                    self.go(made.key)
                },
                onDelete: { key in try await self.delete(key) },
                onOpen: { self.go($0) },
                footer: { self.footer })
        } page: {
            self.page
                .environment(\.roomLinks, store.support == .yes && !self.directMode ? RoomLinks(rooms: store.rooms) { self.go($0) } : nil)
        }
        .task(id: self.model.computerId) {
            store.reset()
            self.keeping.clear()
        }
        // Asked again on connecting, on coming back to the main chat and whenever a reply ends.
        .task(id: [self.connected, self.current == phoneMain(self.model.mainKey), (self.model.chat?.pendingRunCount ?? 0) == 0]) {
            if self.connected { try? await store.refresh() }
        }
        // Looking at a chat reads it.
        .task(id: self.unread && !self.isOpen ? self.current : "") {
            if self.unread, !self.isOpen { try? await store.read(self.current) }
        }
    }

    private func go(_ key: String) {
        self.isOpen = false
        self.model.openRoom(key, keeping: self.keeping)
    }

    /// The conversation first, then its row; a chat on screen is left for the main one.
    private func delete(_ key: String) async throws {
        // Leaving first: the main chat gets its own unsent words back, and nothing written for the
        // deleted one holds the page on it.
        if let chat = self.model.chat, chat.sessionKey == key {
            chat.attachments = []
            self.model.openRoom(phoneMain(self.model.mainKey), keeping: self.keeping)
        }
        try await self.model.deleteChat(key)
        self.keeping.forget(key)
        try await self.model.rooms.remove(key)
    }
}
