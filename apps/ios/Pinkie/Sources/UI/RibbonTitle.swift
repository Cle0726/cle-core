import SwiftUI

func ribbonPosition(_ x: CGFloat, width: CGFloat) -> CGFloat {
    min(1, max(0, x / max(1, width)))
}

struct RibbonTitle: View {
    let cue: String
    var points: CGFloat = 34
    var working = false
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var phase: CGFloat = 0
    @GestureState private var finger: CGFloat?

    var body: some View {
        let width = self.points * 3.52
        RibbonInk(points: self.points, working: self.working, progress: self.finger ?? self.phase)
            .frame(width: width, height: self.points * 1.37)
            .contentShape(.rect)
            .simultaneousGesture(DragGesture(minimumDistance: 8).updating(self.$finger) { value, drag, _ in
                guard abs(value.translation.width) > abs(value.translation.height) else { return }
                drag = ribbonPosition(value.location.x, width: width)
            })
            .task(id: "\(self.cue)-\(self.working)-\(self.still)-\(self.finger == nil)") {
                guard !self.still else { self.phase = 1; return }
                guard self.finger == nil else { return }
                self.phase = 0
                try? await Task.sleep(for: .milliseconds(24))
                guard !Task.isCancelled else { return }
                withAnimation(.linear(duration: self.points > 40 ? 1.34 : 0.98)) { self.phase = 1 }
            }
    }
}

private struct RibbonInk: View, Animatable {
    let points: CGFloat
    let working: Bool
    var progress: CGFloat
    nonisolated var animatableData: CGFloat {
        get { self.progress }
        set { self.progress = newValue }
    }

    var body: some View {
        let lift = max(0, sin(.pi * self.progress))
        Text("Pinkie")
            .font(.custom("CormorantGaramondLight-MediumItalic", fixedSize: self.points))
            .foregroundStyle(.tint)
            .minimumScaleFactor(0.6).lineLimit(1)
            .scaleEffect(1 + 0.055 * lift)
            .rotationEffect(.degrees(Double((self.progress - 0.5) * 12 * lift)))
            .offset(y: -self.points * (0.055 + 0.07 * lift))
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .overlay {
                Canvas { context, size in
                    let gold = Color(red: 0.75, green: 0.54, blue: 0.28)
                    let w = size.width
                    let h = size.height
                    func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: w * x, y: h * y) }
                    var line = Path()
                    line.move(to: point(0.12, 0.85))
                    line.addCurve(to: point(0.5, 0.85), control1: point(0.28, 0.71), control2: point(0.42, 0.94))
                    line.addCurve(to: point(0.5, 0.85), control1: point(0.59, 0.61), control2: point(0.59, 1))
                    line.addCurve(to: point(0.5, 0.85), control1: point(0.41, 0.61), control2: point(0.41, 1))
                    line.addCurve(to: point(0.88, 0.85), control1: point(0.64, 0.96), control2: point(0.77, 0.70))
                    let thread = line.trimmedPath(from: 0, to: self.progress)
                    let pen = StrokeStyle(lineWidth: max(0.85, h * 0.015), lineCap: .round)
                    let ink = self.working ? Color.accentColor : gold
                    context.stroke(line, with: .color(gold.opacity(0.23)), style: pen)
                    context.stroke(thread, with: .color(ink.opacity(0.78)), style: pen)
                    func star(_ center: CGPoint, _ radius: CGFloat) -> Path {
                        var path = Path()
                        for n in 0...7 {
                            let angle = CGFloat(n) * .pi / 4
                            let r = n.isMultiple(of: 2) ? radius : radius * 0.34
                            let next = CGPoint(x: center.x + r * cos(angle), y: center.y + r * sin(angle) * 1.22)
                            if n == 0 { path.move(to: next) } else { path.addLine(to: next) }
                        }
                        path.closeSubpath()
                        return path
                    }
                    for side: CGFloat in [-1, 1] {
                        let x = 0.5 + side * (0.42 + 0.03 * lift)
                        let center = point(x, 0.46 - 0.18 * lift)
                        context.fill(star(center, h * 0.075), with: .color(ink))
                        let blue = point(x - side * 0.03, 0.58 - 0.5 * lift)
                        let r = h * 0.045 * lift
                        let bead = CGRect(x: blue.x - r, y: blue.y - r, width: r * 2, height: r * 2)
                        context.fill(Path(ellipseIn: bead), with: .color(Color(red: 0.44, green: 0.67, blue: 0.75)))
                    }
                    if let tip = thread.currentPoint, lift > 0 {
                        context.fill(star(tip, h * 0.14 * lift), with: .color(gold))
                    }
                }.allowsHitTesting(false).accessibilityHidden(true)
            }
    }
}
