import SwiftUI
import UIKit

/// The menu's panel, the same as on Android: out from the left, pushed back by a finger, and closed any
/// other way it shrinks into the key at the top left that opened it.
struct SideDrawer<Content: View>: View {
    @Binding var open: Bool
    @ViewBuilder let content: () -> Content
    @Environment(\.accessibilityReduceMotion) private var still
    /// How far the finger has it, leftwards.
    @State private var pull: CGFloat = 0
    /// Pushed away: it leaves the way the finger was going.
    @State private var pushed = false

    var body: some View {
        GeometryReader { space in
            let width = min(space.size.width * 0.86, 380)
            ZStack(alignment: .leading) {
                if self.open {
                    Color.black.opacity(0.32)
                        .opacity(1 + Double(self.pull / width))
                        .ignoresSafeArea()
                        .onTapGesture { self.open = false }
                        .gesture(self.drag(width))
                        .accessibilityLabel("关闭")
                        .accessibilityAddTraits(.isButton)
                        .transition(.opacity)
                        .zIndex(0)
                    self.panel(width)
                        .transition(self.way)
                        .zIndex(1)
                }
            }
        }
        .animation(self.still ? .easeOut(duration: 0.18) : .spring(response: 0.34, dampingFraction: 0.86), value: self.open)
        .onChange(of: self.open) { _, now in
            if now {
                self.pushed = false
                self.pull = 0
                UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
            }
        }
    }

    private var way: AnyTransition {
        if self.still { return .opacity }
        let back: AnyTransition = self.pushed ? .move(edge: .leading) : .scale(scale: 0.05, anchor: UnitPoint(x: 0.08, y: 0.04)).combined(with: .opacity)
        return .asymmetric(insertion: .move(edge: .leading), removal: back)
    }

    private func panel(_ width: CGFloat) -> some View {
        let shape = UnevenRoundedRectangle(bottomTrailingRadius: Glass.Radius.sheet, topTrailingRadius: Glass.Radius.sheet, style: .continuous)
        return self.content()
            .frame(width: width)
            .frame(maxHeight: .infinity, alignment: .top)
            .background { shape.fill(Glass.float).lift(.raised).ignoresSafeArea() }
            .offset(x: self.pull)
            .simultaneousGesture(self.drag(width))
            .accessibilityAddTraits(.isModal)
            .accessibilityAction(.escape) { self.open = false }
    }

    private func drag(_ width: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 14)
            .onChanged { value in
                // Up and down belongs to the list inside.
                guard self.pull < 0 || abs(value.translation.width) > abs(value.translation.height) else { return }
                self.pull = min(0, value.translation.width)
            }
            .onEnded { value in
                if self.pull < -width * 0.3 || (self.pull < 0 && value.predictedEndTranslation.width < -width * 0.6) {
                    self.pushed = true
                    // The way out is chosen when the panel is next drawn, so close after that.
                    Task { @MainActor in self.open = false }
                } else {
                    withAnimation(.spring(response: 0.3, dampingFraction: 0.82)) { self.pull = 0 }
                }
            }
    }
}
