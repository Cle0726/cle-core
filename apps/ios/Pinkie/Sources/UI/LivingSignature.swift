import SwiftUI

/// Keep the word in place. Just the gilding, the pen mark and the caption change between actions.
struct LivingSignature: View {
    let cue: InkCue
    let finger: CGFloat?
    let still: Bool
    @State private var start = Date.now
    @Environment(\.scenePhase) private var scene
    private static let letters = Array("Super Pinkie")

    var body: some View {
        let period = self.cue.score.periodMs
        let paused = self.still || self.scene == .background || self.cue == .idle || period == 0 || self.finger != nil
        return TimelineView(.animation(minimumInterval: 1.0 / 30, paused: paused)) { tick in
            let elapsed = max(0, tick.date.timeIntervalSince(self.start))
            let phase = paused ? 0.0 : (InkState.firstPhase + elapsed * 1000 / Double(max(1, period))).truncatingRemainder(dividingBy: 1)
            VStack(spacing: 0) {
                HStack(spacing: 4) {
                    self.spark(at: 0, phase: phase)
                    HStack(spacing: 0) {
                        ForEach(Self.letters.indices, id: \.self) { i in
                            let glow = self.light(at: Double(i) / Double(Self.letters.count - 1), phase: phase)
                            let glyph = Text(String(Self.letters[i]))
                                .font(.custom("CormorantGaramondLight-MediumItalic", fixedSize: 29))
                            glyph.foregroundStyle(Glass.accent)
                                .overlay { glyph.foregroundStyle(Glass.gold).opacity(glow) }
                                .offset(y: -1.6 * CGFloat(glow))
                        }
                    }
                    .fixedSize()
                    self.spark(at: 1, phase: phase)
                }
                .frame(height: 35)
                .offset(y: 1)
                SignatureThread(cue: self.cue)
                    .id(self.cue)
                    .transition(.opacity)
                    .frame(width: 130, height: 11)
            }
            .frame(width: 170, height: 46)
        }
        .onChange(of: self.cue) { self.start = .now }
    }

    private func light(at position: Double, phase: Double) -> Double {
        if self.still { return 0 }
        if let finger { return InkCue.think.light(at: position, phase: Double(finger)) }
        if self.cue == .idle { return 0 }
        return self.cue.light(at: position, phase: phase)
    }

    private func spark(at position: Double, phase: Double) -> some View {
        let glow = self.light(at: position, phase: phase)
        return Path { path in
            path.move(to: CGPoint(x: 4, y: 0))
            path.addQuadCurve(to: CGPoint(x: 8, y: 5), control: CGPoint(x: 4.5, y: 4.5))
            path.addQuadCurve(to: CGPoint(x: 4, y: 10), control: CGPoint(x: 4.5, y: 5.5))
            path.addQuadCurve(to: CGPoint(x: 0, y: 5), control: CGPoint(x: 3.5, y: 5.5))
            path.addQuadCurve(to: CGPoint(x: 4, y: 0), control: CGPoint(x: 3.5, y: 4.5))
        }
        .fill(Glass.gold)
        .frame(width: 8, height: 10)
        .scaleEffect(0.86 + 0.35 * CGFloat(glow))
    }
}

private struct SignatureThread: View {
    let cue: InkCue

    var body: some View {
        Canvas { context, _ in
            var line = Path()
            line.move(to: CGPoint(x: 2, y: 6))
            line.addCurve(to: CGPoint(x: 56, y: 5), control1: CGPoint(x: 22, y: 1), control2: CGPoint(x: 34, y: 9))
            line.move(to: CGPoint(x: 74, y: 5))
            line.addCurve(to: CGPoint(x: 128, y: 5), control1: CGPoint(x: 96, y: 1), control2: CGPoint(x: 108, y: 10))
            context.stroke(line, with: .color(Glass.gold), lineWidth: 0.85)
            var mark = Path()
            if self.cue == .idle {
                mark.move(to: CGPoint(x: 56, y: 5))
                mark.addCurve(to: CGPoint(x: 74, y: 5), control1: CGPoint(x: 56, y: -5), control2: CGPoint(x: 74, y: 15))
                mark.addCurve(to: CGPoint(x: 56, y: 5), control1: CGPoint(x: 74, y: -5), control2: CGPoint(x: 56, y: 15))
            } else {
                for stroke in self.cue.score.mark.split(separator: " ") {
                    let points = stroke.compactMap(\.wholeNumberValue)
                    for i in stride(from: 0, to: points.count - 1, by: 2) {
                        let point = CGPoint(x: 60.5 + CGFloat(points[i]), y: 1 + CGFloat(points[i + 1]))
                        if i == 0 { mark.move(to: point) } else { mark.addLine(to: point) }
                    }
                }
            }
            let style = StrokeStyle(lineWidth: 1.25, lineCap: .round, lineJoin: .round)
            context.stroke(mark, with: .color(Glass.gold), style: style)
        }
    }
}
