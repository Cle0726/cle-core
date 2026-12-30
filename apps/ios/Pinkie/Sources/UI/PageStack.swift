import SwiftUI

/// One way of moving for the whole app.
enum Motion {
    /// Anything that travels: pages, cards, lines above the composer. It arrives once, without a wobble.
    static let travel = Animation.spring(response: 0.34, dampingFraction: 0.88)
    /// Anything that only changes how solid it is, and everything when less motion is asked for.
    static let fade = Animation.easeOut(duration: 0.2)
}

extension View {
    /// How a line or a card comes to stand above the composer: up from where it will be, not out of nowhere.
    func arrives(still: Bool) -> some View {
        self.transition(still ? .opacity : .move(edge: .bottom).combined(with: .opacity))
    }
}

extension EnvironmentValues {
    /// True while a page lies on top of this one.
    @Entry var covered = false
}

/// Pages lie on top of each other: the new one slides in while the one underneath gives way and dims.
/// Pulled from the left edge it follows the finger, and can be let go or thrown.
struct PageStack<Under: View, Over: View>: View {
    let isOver: Bool
    let onBack: () -> Void
    @ViewBuilder let under: Under
    @ViewBuilder let over: Over
    @GestureState(resetTransaction: Transaction(animation: Motion.travel)) private var pulled: CGFloat = 0
    /// Where a finger let go of a page that is leaving.
    @State private var thrown: CGFloat = 0
    @State private var width: CGFloat = 1
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.covered) private var covered

    var body: some View {
        let offset = max(self.pulled, self.thrown)
        let progress = self.isOver ? max(0, 1 - offset / self.width) : 0
        ZStack {
            self.under
                .environment(\.covered, self.covered || self.isOver)
                .offset(x: self.still ? 0 : -self.width * 0.24 * progress)
                .overlay { Color.black.opacity(0.16 * progress).ignoresSafeArea().allowsHitTesting(false) }
                .allowsHitTesting(!self.isOver)
                .accessibilityHidden(self.isOver)
            if self.isOver {
                self.over
                    .offset(x: offset)
                    .overlay(alignment: .leading) {
                        Color.clear
                            .frame(width: 24)
                            .contentShape(.rect)
                            .padding(.vertical, 64)
                            .gesture(self.back)
                            .accessibilityHidden(true)
                    }
                    .transition(self.still ? .opacity : .move(edge: .trailing))
                    .zIndex(1)
            }
        }
        .onGeometryChange(for: CGFloat.self) { max($0.size.width, 1) } action: { self.width = $0 }
        .animation(self.still ? Motion.fade : Motion.travel, value: self.isOver)
        .onChange(of: self.isOver) { _, over in
            if over { self.thrown = 0 }
        }
    }

    private var back: some Gesture {
        DragGesture(minimumDistance: 16, coordinateSpace: .global)
            .updating(self.$pulled) { value, pulled, _ in
                if value.startLocation.x < 32 { pulled = max(0, value.translation.width) }
            }
            .onEnded { value in
                guard value.startLocation.x < 32, value.predictedEndTranslation.width > self.width * 0.5 else { return }
                self.thrown = max(0, value.translation.width)
                self.onBack()
            }
    }
}
