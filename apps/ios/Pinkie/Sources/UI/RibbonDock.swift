import SwiftUI

/// The dead band is wider than the row we remove. A layout change cannot undo a fold.
enum RibbonZone {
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

struct RibbonDock<Content: View>: View {
    @Binding var folded: Bool
    let touch: RibbonDrag
    let ongoing: Bool
    let onTasks: () -> Void
    let onWorks: () -> Void
    let onMemory: () -> Void
    let onSchedule: () -> Void
    @ViewBuilder let composer: () -> Content
    @Environment(\.accessibilityReduceMotion) private var still

    @GestureState private var pull: CGFloat?

    private func progress(_ distance: CGFloat) -> CGFloat {
        min(1, max(0, (self.folded ? 1 : 0) + distance / 56))
    }

    private var handleDrag: some Gesture {
        DragGesture(minimumDistance: 6, coordinateSpace: .global)
            .updating(self.$pull) { value, state, _ in
                state = self.progress(value.translation.height)
            }
            .onEnded { value in
                self.folded = RibbonDrag.settle(progress: self.progress(value.translation.height), velocity: value.velocity.height)
            }
    }

    var body: some View {
        let follow = self.still ? nil : (self.pull ?? self.touch.fraction)
        let amount: CGFloat = follow ?? (self.folded ? 1 : 0)
        ZStack(alignment: .bottomLeading) {
            // One field throughout: don't lose marked text, selection or the attachment picker.
            self.composer()
                .padding(.leading, 55 * amount)
                .padding(.bottom, 56 * (1 - amount))
            HStack(spacing: 9) {
                RoundButton(icon: "sparkles", label: self.folded ? "展开工具栏" : "收起工具栏") {
                    self.folded.toggle()
                }
                .highPriorityGesture(self.handleDrag)
                .accessibilityHint("向下拖动收起，向上拖动展开")
                .rotationEffect(.degrees(self.still ? 0 : -12 * Double(amount)))
                .scaleEffect(self.still ? 1 : 1 + 0.09 * sin(amount * .pi))
                HStack(spacing: 0) {
                    self.item("任务", "checklist", self.onTasks)
                        .overlay(alignment: .topTrailing) {
                            if self.ongoing { Circle().fill(Glass.good).frame(width: 6, height: 6).padding(7).allowsHitTesting(false) }
                        }
                    self.item("作品", "folder", self.onWorks)
                    self.item("记忆", "book", self.onMemory)
                    self.item("课表", "calendar", self.onSchedule)
                }
                .padding(.horizontal, 4)
                .glass(.capsule)
                .scaleEffect(self.still ? 1 : 1 - 0.48 * amount, anchor: .leading)
                .opacity(max(0, 1 - 1.75 * Double(amount)))
                .allowsHitTesting(!self.folded && amount < 0.3)
                .accessibilityHidden(self.folded)
            }
            .padding(.bottom, 5 * amount)
        }
        .sensoryFeedback(.selection, trigger: self.folded)
        .animation(self.still || follow != nil ? nil : .spring(response: 0.32, dampingFraction: 0.78), value: amount)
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
        .buttonStyle(RibbonPress())
        .accessibilityLabel(name)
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
