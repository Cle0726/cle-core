import OpenClawChatUI
import SwiftUI

/// The drawer lies to the left of the page: opening pushes the whole page aside, rounded and dimmed.
/// It follows the finger both ways and can be caught halfway. With less motion it only fades in over the page.
struct RoomDrawerHost<Page: View, Drawer: View>: View {
    let isOpen: Bool
    /// Whether a pull from the left edge opens it; inside a side chat that pull means going back.
    let canPull: Bool
    let onOpen: () -> Void
    let onClose: () -> Void
    @ViewBuilder let drawer: Drawer
    @ViewBuilder let page: Page
    @GestureState(resetTransaction: Transaction(animation: Motion.travel)) private var pulled: CGFloat = 0
    @State private var width: CGFloat = 1
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.covered) private var covered

    var body: some View {
        let wide = min(self.width * 0.84, 340)
        let base: CGFloat = self.isOpen ? 1 : 0
        let shown = max(0, min(1, base + self.pulled / wide))
        ZStack(alignment: .leading) {
            if !self.still { self.side(wide, shown: shown) }
            self.page
                .receded(self.still ? 0 : shown, shift: wide)
                .overlay {
                    if self.isOpen {
                        // What is left of the page: a tap or a pull there brings it back.
                        Color.clear.contentShape(.rect).ignoresSafeArea()
                            .offset(x: self.still ? wide : wide * shown)
                            .onTapGesture(perform: self.onClose)
                            .gesture(self.close(wide))
                            .accessibilityLabel("关闭子聊天列表")
                            .accessibilityAddTraits(.isButton)
                            .accessibilityAction(.default, self.onClose)
                    }
                }
                .accessibilityHidden(self.isOpen)
            if self.still { self.side(wide, shown: shown) }
        }
        .overlay(alignment: .leading) {
            if !self.isOpen, self.canPull, !self.covered {
                Color.clear.frame(width: 32).contentShape(.rect).padding(.vertical, 90)
                    .gesture(self.open(wide))
                    .accessibilityHidden(true)
            }
        }
        .onGeometryChange(for: CGFloat.self) { max($0.size.width, 1) } action: { self.width = $0 }
        .animation(self.still ? Motion.fade : Motion.travel, value: self.isOpen)
        .sensoryFeedback(.impact(weight: .light), trigger: self.isOpen)
    }

    @ViewBuilder private func side(_ wide: CGFloat, shown: CGFloat) -> some View {
        if shown > 0 {
            self.drawer
                .frame(width: wide)
                .frame(maxHeight: .infinity)
                .background { RoomLetterGround() }
                // Comes a little slower than the page leaves, so it reads as lying underneath.
                .offset(x: self.still ? 0 : -wide * 0.3 * (1 - shown))
                .opacity(self.still ? shown : min(1, shown * 2))
                .simultaneousGesture(self.close(wide))
                .transition(self.still ? .opacity : .offset(x: -wide * 0.3).combined(with: .opacity))
        }
    }

    private func open(_ wide: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 12, coordinateSpace: .global)
            .updating(self.$pulled) { value, pulled, _ in pulled = max(0, value.translation.width) }
            .onEnded { value in
                if value.predictedEndTranslation.width > wide * 0.5 { self.onOpen() }
            }
    }

    private func close(_ wide: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 16, coordinateSpace: .global)
            .updating(self.$pulled) { value, pulled, _ in
                if abs(value.translation.width) > abs(value.translation.height) { pulled = min(0, value.translation.width) }
            }
            .onEnded { value in
                if value.predictedEndTranslation.width < -wide * 0.4 { self.onClose() }
            }
    }
}

/// The drawer as it is today: the name, the list, and whatever sits at its foot.
struct RoomDrawer<Footer: View>: View {
    let store: PinkieRooms
    let directMode: Bool
    let mainKey: String
    let current: String
    let sessions: [OpenClawChatSessionEntry]
    /// Why the list could not be read just now.
    let problem: String?
    /// Makes the chat and goes into it.
    let onCreate: @MainActor (String) async throws -> Void
    /// Deletes the conversation itself, then takes it off the list.
    let onDelete: @MainActor (String) async throws -> Void
    let onOpen: (String) -> Void
    @ViewBuilder let footer: Footer

    var body: some View {
        VStack(alignment: .leading, spacing: Glass.Space.xs) {
            RibbonTitle(cue: "panel", points: 36)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.leading, 4)
                .padding(.bottom, Glass.Space.xs)
            RoomList(store: self.store, directMode: self.directMode, mainKey: self.mainKey, current: self.current, sessions: self.sessions,
                     problem: self.problem, onCreate: self.onCreate, onDelete: self.onDelete, onOpen: self.onOpen)
            self.footer
        }
        .padding(.horizontal, Glass.Space.m)
        .padding(.vertical, 10)
        .foregroundStyle(Glass.ink)
    }
}

/// The drawer's own paper: warm by day and deep plum by night, with the flowers barely showing.
private struct RoomLetterGround: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let top = Glass.both(0xFFFAF3, 0x2B2030)
        let bottom = Glass.both(0xFDF4E9, 0x221A26)
        LinearGradient(colors: [top, bottom], startPoint: .top, endPoint: .bottom)
            .overlay {
                Image("pinkie_folio")
                    .resizable()
                    .scaledToFill()
                    .opacity(self.scheme == .dark ? 0.04 : 0.06)
                    .clipped()
            }
            .ignoresSafeArea()
            .accessibilityHidden(true)
            .allowsHitTesting(false)
    }
}
