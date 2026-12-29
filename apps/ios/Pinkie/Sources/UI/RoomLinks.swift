import SwiftUI

/// The side chats a reply may point at, and how to go there.
struct RoomLinks {
    let rooms: [PinkieRoom]
    let open: @MainActor (String) -> Void
}

extension EnvironmentValues {
    @Entry var roomLinks: RoomLinks?
}

/// One of Pinkie's replies with its links into the side chats; one to a chat not on the list is plain words.
struct RoomReply<Content: View>: View {
    let text: String
    @ViewBuilder let content: (String) -> Content
    @Environment(\.roomLinks) private var links
    @State private var opened = 0

    var body: some View {
        if let links {
            self.content(plainUnknownRooms(self.text, rooms: links.rooms))
                .environment(\.openURL, OpenURLAction { url in
                    // Only this one scheme of our own; anything else goes where it always went.
                    guard url.scheme == "pinkie" else { return .systemAction }
                    if let key = roomKey(of: url.absoluteString), links.rooms.contains(where: { $0.key == key }) { self.go(key, links) }
                    return .handled
                })
                .sensoryFeedback(.selection, trigger: self.opened)
        } else {
            self.content(self.text)
        }
    }

    private func go(_ key: String, _ links: RoomLinks) {
        self.opened += 1
        links.open(key)
    }
}
