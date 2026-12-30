import SwiftUI

/// The dead band is wider than the row we remove. A layout change cannot undo a fold.
enum RibbonZone: Equatable, Sendable {
    case end, between, far

    init(distance: CGFloat) {
        self = distance <= 24 ? .end : distance >= 116 ? .far : .between
    }
}

@Observable
final class RibbonDrag {
    var fraction: CGFloat?

    static func settle(progress: CGFloat, velocity: CGFloat) -> Bool {
        if velocity >= 420 { return true }
        if velocity <= -420 { return false }
        return progress >= 0.5
    }
    static func travel(_ distance: CGFloat) -> CGFloat { min(1, max(0, (distance - 4) / 112)) }
}

/// The dock and the composer. Read back or start typing and the dock draws itself into one round
/// button, the composer sliding in beside it; it is the same glass all the way through.
struct RibbonDock<Content: View>: View {
    @Binding var folded: Bool
    let touch: RibbonDrag
    let ongoing: Bool
    var keyboardUp = false
    let onSchedule: () -> Void
    @ViewBuilder let composer: () -> Content
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(Deck.self) private var deck
    @State private var width: CGFloat = 360

    @GestureState private var pull: CGFloat?

    private let side: CGFloat = 46
    private let gap: CGFloat = 9

    private func progress(_ distance: CGFloat) -> CGFloat {
        min(1, max(0, (self.folded ? 1 : 0) + distance / 56))
    }

    private var handleDrag: some Gesture {
        DragGesture(minimumDistance: 6, coordinateSpace: .global)
            .updating(self.$pull) { value, state, _ in
                state = self.progress(value.translation.height)
            }
            .onEnded { value in
                let next = RibbonDrag.settle(progress: self.progress(value.translation.height), velocity: value.velocity.height)
                if !next, self.keyboardUp { dismissPinkieKeyboard() }
                self.folded = next
            }
    }

    var body: some View {
        // Only the chat has something to make room for.
        let chat = self.deck.tab == .chat
        let follow = self.still || !chat ? nil : (self.pull ?? self.touch.fraction)
        let amount: CGFloat = follow ?? (self.folded && chat ? 1 : 0)
        let open = max(self.side, self.width - self.side - self.gap)
        ZStack(alignment: .bottomLeading) {
            // One field throughout: don't lose marked text, selection or the attachment picker.
            self.composer()
                .padding(.leading, (self.side + self.gap) * amount)
                .padding(.bottom, 56 * (1 - amount))
                .onPage(.chat)
            self.capsule(open: open, amount: amount)
                .padding(.bottom, 3 * amount)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .bottomTrailing) {
            RoundButton(icon: "calendar", label: "课表", action: self.onSchedule)
                .scaleEffect(self.still ? 1 : 1 - 0.4 * amount)
                .opacity(max(0, 1 - 2 * Double(amount)))
                .allowsHitTesting(amount < 0.5)
                .accessibilityHidden(amount >= 0.5)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width.rounded() } action: { next in
            if abs(self.width - next) >= 1 { self.width = next }
        }
        .sensoryFeedback(.selection, trigger: self.folded)
        .sensoryFeedback(.selection, trigger: self.deck.tab)
        // Skip spring layout interpolation while the keyboard is up so multiline TextField resizing
        // inside safeAreaInset never deadlocks against spring padding frames.
        .animation(self.still || follow != nil || self.keyboardUp ? nil : .spring(response: 0.34, dampingFraction: 0.84), value: amount)
    }

    private func capsule(open: CGFloat, amount: CGFloat) -> some View {
        let cell = (open - 8) / CGFloat(HomeTab.allCases.count)
        let chosen = CGFloat(self.deck.tab.rawValue)
        let closed = self.folded && self.deck.tab == .chat
        return ZStack(alignment: .leading) {
            // The mark of the chosen page slides as the pages do.
            Capsule().fill(Glass.picked)
                .frame(width: cell, height: self.side - 8)
                .offset(x: 4 + cell * chosen)
                .opacity(1 - Double(amount))
            HStack(spacing: 0) {
                ForEach(HomeTab.allCases, id: \.self) { tab in self.item(tab, width: cell, folding: amount) }
            }
            .padding(.horizontal, 4)
            .frame(width: open, alignment: .leading)
            // Folding brings the chosen one to the middle of the circle.
            .offset(x: -(4 + cell * chosen + cell / 2 - self.side / 2) * amount)
        }
        .frame(width: open + (self.side - open) * amount, height: self.side, alignment: .leading)
        .clipShape(.capsule)
        .glass(.capsule)
        .overlay {
            if closed {
                Button {
                    if self.keyboardUp { dismissPinkieKeyboard() }
                    self.folded = false
                } label: { Color.clear.contentShape(.circle) }
                    .accessibilityLabel("展开工具栏")
                    .accessibilityHint("向下拖动收起，向上拖动展开")
            }
        }
        .highPriorityGesture(self.handleDrag, including: self.deck.tab == .chat ? .all : .subviews)
    }

    private func item(_ tab: HomeTab, width: CGFloat, folding: CGFloat) -> some View {
        let chosen = tab == self.deck.tab
        // The word leaves, so the icon moves over to the middle of what was both of them.
        let shift = (CGFloat(tab.dock.count) * 12 + 4) / 2
        return Button { self.deck.select(tab) } label: {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 4) {
                    PocketGlyph(tab.glyph, 17).offset(x: shift * folding)
                    Text(tab.dock).font(.caption.weight(.medium)).opacity(max(0, 1 - 2 * Double(folding)))
                }.fixedSize()
                PocketGlyph(tab.glyph, 21)
            }
            .foregroundStyle(Glass.ink)
            .frame(width: width)
            .frame(minHeight: self.side)
            .overlay(alignment: .topTrailing) {
                if self.ongoing, tab == (self.deck.tab == .chat ? .work : .chat) {
                    Circle().fill(Glass.good).frame(width: 6, height: 6).padding(7).allowsHitTesting(false)
                }
            }
            .contentShape(.capsule)
        }
        .buttonStyle(RibbonPress())
        // The others leave as the dock closes; the chosen one stays.
        .opacity(chosen ? 1 : max(0, 1 - 2 * Double(folding)))
        .allowsHitTesting(folding < 0.3)
        .accessibilityLabel(tab.dock)
        .accessibilityAddTraits(chosen ? .isSelected : [])
        .accessibilityHidden(!chosen && folding >= 0.3)
    }
}

private struct RibbonPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(Glass.accent.opacity(configuration.isPressed ? 0.14 : 0), in: .capsule)
            .squash(configuration.isPressed, to: 0.87)
            .sensoryFeedback(.impact(weight: .light), trigger: configuration.isPressed) { _, down in down }
    }
}
