import SwiftUI

/// A single graduated reading surface. Only its handle competes for vertical drags.
struct MistTray<Content: View>: View {
    let activeDesk: Bool
    let expanded: Bool
    /// Whether there are words to read over the picture.
    var wordy = true
    let onFold: () -> Void
    @ViewBuilder let content: () -> Content
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.accessibilityReduceTransparency) private var opaque
    @AppStorage("pinkie.light") private var light = LensLight.folio
    @Environment(\.underBar) private var underBar
    @State private var chip: CGFloat = 0
    @GestureState(resetTransaction: Transaction(animation: .spring(response: 0.32, dampingFraction: 0.86))) private var pull = CGFloat.zero

    var body: some View {
        VStack(spacing: 0) {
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
            self.content()
                .environment(\.underBar, self.underBar + self.chip)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .overlay(alignment: .top) {
                    if !self.activeDesk || self.expanded {
                        VStack(spacing: 0) { NextClass() }
                            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { self.chip = $0 }
                            .padding(.top, self.underBar)
                            .onPage(.chat)
                    }
                }
        }
        // No card and no edge: under the words the wallpaper fades towards its own ground colour, so
        // they read; with nothing said yet the picture stays clear.
        .background {
            LinearGradient(
                stops: [.init(color: .clear, location: 0), .init(color: self.ground.opacity(self.veil), location: 0.18), .init(color: self.ground.opacity(self.veil), location: 1)],
                startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea(.container, edges: .bottom)
                .allowsHitTesting(false)
                .animation(Motion.fade, value: self.veil)
        }
        .offset(y: self.still ? 0 : self.pull)
    }

    private var ground: Color { self.light.sky[1] }
    private var veil: Double { self.opaque ? 1 : (self.wordy ? (self.activeDesk && !self.expanded ? 0.9 : 0.66) : 0.12) }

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
