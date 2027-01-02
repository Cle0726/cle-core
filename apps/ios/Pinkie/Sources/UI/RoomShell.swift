import Observation
import OpenClawChatUI
import SwiftUI

/// The side chat on screen: what the title shows and the way back.
struct RoomHere {
    let name: String
    let state: String?
    let working: Bool
}

/// What the drawer and the home screen under it tell each other.
@MainActor
@Observable
final class RoomFront {
    var isOpen = false
    /// A page of its own lies on the home screen: the left edge belongs to it, not to the side chats.
    var covered = false
    /// The home screen is chatting straight to the model, without the computer.
    var directMode = false
    /// Counts up: the menu row at the foot of the drawer was tapped.
    private(set) var menuAsked = 0
    /// Counts up: the user went to a conversation, so the chat page has to be the one showing.
    private(set) var went = 0
    @ObservationIgnored let keeping = RoomKeeping()
    /// Whose side chats are held: the page coming back must not start them over.
    @ObservationIgnored var computer: String?

    func askMenu() {
        self.isOpen = false
        self.menuAsked += 1
    }

    fileprivate func arrive() {
        self.isOpen = false
        self.went += 1
    }
}

extension EnvironmentValues {
    @Entry var roomKeeping: RoomKeeping?
}

extension PinkieModel {
    /// Whether the corner button opens side chats. With the computer off it still does, to say they need it.
    @MainActor var roomsEntry: Bool { self.front.directMode ? self.computerId != nil : self.rooms.support == .yes }

    /// Nil on the main chat, on an old computer and in the phone's direct chat.
    @MainActor var roomHere: RoomHere? {
        guard !self.front.directMode, let chat = self.chat, inRoom(chat.sessionKey, mainKey: self.mainKey, rooms: self.rooms.rooms, support: self.rooms.support) else { return nil }
        let room = self.rooms.room(chat.sessionKey)
        return RoomHere(name: roomName(chat.sessionKey, mainKey: self.mainKey, rooms: self.rooms.rooms, sessions: chat.sessions),
                        state: room?.stateLabel, working: room?.working == true && room?.archived == false)
    }

    /// Goes to another conversation, each keeping its own unsent words.
    @MainActor func openRoom(_ key: String) {
        guard let chat = self.chat else { return }
        self.front.keeping.move(chat, to: key)
        self.front.arrive()
    }

    @MainActor func leaveRoom() { self.openRoom(phoneMain(self.mainKey)) }
}

/// Everything the side chats add around the home screen: the drawer beside it, the links inside
/// replies, and asking the computer again when something may have changed.
struct RoomShell<Page: View>: View {
    let model: PinkieModel
    @ViewBuilder let page: Page
    /// Why the open list could not be read just now.
    @State private var problem: String?

    private var connected: Bool { self.model.connection == .on }
    private var current: String { self.model.chat?.sessionKey ?? phoneMain(self.model.mainKey) }
    /// New words or a failure in the chat on screen.
    private var unseen: Bool { self.model.rooms.room(self.current).map { $0.unread || $0.failed } ?? false }

    private var pendingTitle: String? {
        guard self.connected, !self.model.front.isOpen, !self.model.front.directMode,
              self.model.chat?.pendingRunCount == 0, let room = self.model.rooms.room(self.current),
              room.title == "新对话", !room.last.isEmpty else { return nil }
        return self.current
    }

    var body: some View {
        let store = self.model.rooms
        let front = self.model.front
        RoomDrawerHost(isOpen: front.isOpen, canPull: self.model.roomsEntry && self.model.roomHere == nil && !front.covered, onOpen: { front.isOpen = true }, onClose: { front.isOpen = false }) {
            RoomDrawer(
                store: store,
                directMode: front.directMode,
                mainKey: self.model.mainKey,
                current: self.current,
                sessions: self.model.chat?.sessions ?? [],
                problem: self.problem,
                onCreate: {
                    let made = try await store.createForTopic(phoneMain: phoneMain(self.model.mainKey))
                    self.model.chat?.refresh()
                    self.model.openRoom(made.key)
                },
                onDelete: { key in try await self.delete(key) },
                onOpen: { self.model.openRoom($0) },
                footer: { RoomMenuRow { front.askMenu() } })
        } page: {
            self.page
                .environment(\.roomLinks, store.support == .yes && !front.directMode ? RoomLinks(rooms: store.rooms) { self.model.openRoom($0) } : nil)
                .environment(\.roomKeeping, front.keeping)
        }
        .task(id: self.model.computerId) {
            guard front.computer != self.model.computerId else { return }
            front.computer = self.model.computerId
            store.reset()
            front.keeping.clear()
            front.isOpen = false
        }
        // Asked again on connecting, on coming back to the main chat and whenever a reply ends.
        .task(id: [self.connected, self.current == phoneMain(self.model.mainKey), (self.model.chat?.pendingRunCount ?? 0) == 0]) {
            if self.connected { try? await store.refresh() }
        }
        // The title is generated asynchronously after the reply finishes.
        .task(id: self.pendingTitle) {
            guard let key = self.pendingTitle else { return }
            for pause in [1500, 4000, 9000] {
                try? await Task.sleep(for: .milliseconds(pause))
                guard !Task.isCancelled else { return }
                try? await store.refreshTopic(key)
            }
        }
        // While the list is open it is asked again every few seconds; its looks only show what came back.
        .task(id: front.isOpen && !front.directMode) {
            guard front.isOpen, !front.directMode else { return }
            self.problem = nil
            while !Task.isCancelled {
                do {
                    try await store.refresh()
                    self.problem = nil
                } catch is CancellationError {
                } catch {
                    self.problem = (error as? PinkieProblem)?.text ?? "电脑没有连上。"
                }
                try? await Task.sleep(for: .seconds(5))
            }
        }
        // Looking at a chat reads it.
        .task(id: self.unseen && !front.isOpen ? self.current : "") {
            if self.unseen, !front.isOpen { try? await store.read(self.current) }
        }
    }

    /// The conversation first, then its row; a chat on screen is left for the main one.
    private func delete(_ key: String) async throws {
        // Leaving first: the main chat gets its own unsent words back, and nothing written for the
        // deleted one holds the page on it.
        if let chat = self.model.chat, chat.sessionKey == key {
            chat.attachments = []
            self.model.front.keeping.move(chat, to: phoneMain(self.model.mainKey))
        }
        try await self.model.deleteChat(key)
        self.model.front.keeping.forget(key)
        try await self.model.rooms.remove(key)
    }
}

/// The menu lives at the foot of the drawer while the corner button opens side chats.
private struct RoomMenuRow: View {
    let action: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            StitchLine()
            Button(action: self.action) {
                Text("菜单")
                    .font(.song(15, .semibold, relativeTo: .body))
                    .foregroundStyle(Glass.ink)
                    .frame(maxWidth: .infinity, minHeight: 50, alignment: .leading)
                    .padding(.horizontal, 14)
                    .contentShape(.rect)
            }
            .buttonStyle(Jelly(down: 0.97))
        }
    }
}
