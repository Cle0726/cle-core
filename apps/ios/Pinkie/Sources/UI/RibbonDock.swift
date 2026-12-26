import SwiftUI

/// The dead band is wider than the row we remove. A layout change cannot undo a fold.
enum RibbonZone {
    case end, between, far

    init(distance: CGFloat) {
        self = distance <= 24 ? .end : distance >= 116 ? .far : .between
    }
}

struct RibbonDock<Content: View>: View {
    @Binding var folded: Bool
    let onChats: () -> Void
    let onClips: () -> Void
    let onMemory: () -> Void
    let onSchedule: () -> Void
    @ViewBuilder let composer: () -> Content
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            // One field throughout: don't lose marked text, selection or the attachment picker.
            self.composer()
                .padding(.leading, self.folded ? 55 : 0)
                .padding(.bottom, self.folded ? 0 : 56)
            HStack(spacing: 9) {
                RoundButton(icon: "sparkles", label: self.folded ? "展开工具栏" : "收起工具栏") {
                    self.folded.toggle()
                }
                .rotationEffect(.degrees(self.folded && !self.still ? -10 : 0))
                HStack(spacing: 0) {
                    self.item("会话", "bubble.left.and.bubble.right", self.onChats)
                    self.item("摘录", "folder", self.onClips)
                    self.item("记忆", "book", self.onMemory)
                    self.item("课表", "calendar", self.onSchedule)
                }
                .padding(.horizontal, 4)
                .glass(.capsule)
                .scaleEffect(self.folded && !self.still ? 0.52 : 1, anchor: .leading)
                .opacity(self.folded ? 0 : 1)
                .allowsHitTesting(!self.folded)
                .accessibilityHidden(self.folded)
            }
            .padding(.bottom, self.folded ? 5 : 0)
        }
        .animation(self.still ? nil : .spring(response: 0.34, dampingFraction: 0.89), value: self.folded)
    }

    private func item(_ name: String, _ symbol: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 4) {
                    PocketGlyph(symbol, 17)
                    Text(name).font(.caption.weight(.medium))
                }.fixedSize()
                PocketGlyph(symbol, 21)
            }
            .foregroundStyle(Glass.ink)
            .frame(maxWidth: .infinity, minHeight: 46)
            .contentShape(.capsule)
        }
        .buttonStyle(Jelly(down: 0.91))
        .accessibilityLabel(name)
    }
}
