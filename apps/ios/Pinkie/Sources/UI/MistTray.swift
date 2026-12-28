import SwiftUI

/// A single graduated reading surface. Only its handle competes for vertical drags.
struct MistTray<Content: View>: View {
    let activeDesk: Bool
    let expanded: Bool
    let onFold: () -> Void
    @ViewBuilder let content: () -> Content
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.accessibilityReduceTransparency) private var opaque
    @GestureState(resetTransaction: Transaction(animation: .spring(response: 0.32, dampingFraction: 0.86))) private var pull = CGFloat.zero

    var body: some View {
        let shape = UnevenRoundedRectangle(topLeadingRadius: 34, topTrailingRadius: 34, style: .continuous)
        return VStack(spacing: 0) {
            if self.activeDesk {
                Button(action: self.onFold) {
                    Capsule().fill(Glass.inkSoft.opacity(0.32))
                        .frame(width: 34, height: 4)
                        .frame(width: 108, height: 23)
                        .contentShape(.rect)
                }
                .buttonStyle(Jelly())
                .accessibilityLabel(self.expanded ? "收起电脑" : "展开电脑")
                .simultaneousGesture(self.slide)
            }
            if !self.activeDesk || self.expanded { NextClass().onPage(.chat) }
            self.content().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background {
            ZStack {
                Rectangle().fill(.ultraThinMaterial)
                    .mask(LinearGradient(colors: [.black.opacity(0.2), .black, .black.opacity(0.46)], startPoint: .top, endPoint: .bottom))
                LinearGradient(colors: [Glass.cell.opacity(0.36), Glass.cell.opacity(0.47), Glass.cell.opacity(0.18)], startPoint: .topLeading, endPoint: .bottomTrailing)
                Glass.cell.opacity(self.opaque ? 1 : (self.activeDesk && !self.expanded ? 0.35 : 0))
            }
            .clipShape(shape)
            .overlay(shape.strokeBorder(LinearGradient(colors: [.white.opacity(0.8), .clear], startPoint: .top, endPoint: .center)))
            .ignoresSafeArea(.container, edges: .bottom)
            .allowsHitTesting(false)
        }
        .offset(y: self.still ? 0 : self.pull)
    }

    private var slide: some Gesture {
        DragGesture(minimumDistance: 10, coordinateSpace: .global)
            .updating(self.$pull) { value, offset, _ in
                offset = max(-32, min(32, value.translation.height * 0.55))
            }
            .onEnded { value in
                let delta = value.translation
                guard abs(delta.height) > abs(delta.width) else { return }
                if (self.expanded ? -delta.height : delta.height) > 32 { self.onFold() }
            }
    }
}
