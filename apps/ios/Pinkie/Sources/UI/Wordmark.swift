import SwiftUI

// "Pinkie" as our own round lettering, one pen stroke after another. The same numbers are in the
// Android app. Letter space: baseline at 150, capitals 150 tall; the whole word is placed on a
// 390 x 310 sheet, tilted up to the right.

/// Draws the name once when the page appears; the pointer stays where the last stroke ends.
struct Wordmark: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var written = 0.0
    @State private var tapped = 0.0

    var body: some View {
        Writing(written: self.written, tapped: self.tapped)
            .accessibilityElement()
            .accessibilityLabel("Pinkie")
            .onAppear {
                guard !self.still else {
                    self.written = 1
                    self.tapped = 1
                    return
                }
                withAnimation(.easeInOut(duration: 1.9).delay(0.2)) {
                    self.written = 1
                } completion: {
                    withAnimation(.linear(duration: 0.7)) { self.tapped = 1 }
                }
            }
    }
}

private struct Letter {
    let path: Path
    let start: CGPoint
    let end: CGPoint
    /// Only decides how long the stroke takes.
    let length: CGFloat
    var pen: CGFloat = 30
    var dot: CGPoint?

    init(_ start: CGPoint, _ end: CGPoint, length: CGFloat, pen: CGFloat = 30, dot: CGPoint? = nil, _ rest: (inout Path) -> Void) {
        var path = Path()
        path.move(to: start)
        rest(&path)
        self.path = path
        self.start = start
        self.end = end
        self.length = length
        self.pen = pen
        self.dot = dot
    }

    static func line(_ start: CGPoint, _ end: CGPoint, dot: CGPoint? = nil) -> Letter {
        Letter(start, end, length: hypot(end.x - start.x, end.y - start.y), dot: dot) { $0.addLine(to: end) }
    }
}

private func at(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x, y: y) }

private let word: [Letter] = [
    Letter(at(0, 150), at(0, 75), length: 332) {
        $0.addLine(to: at(0, 0))
        $0.addLine(to: at(32, 0))
        $0.addArc(center: at(32, 37.5), radius: 37.5, startAngle: .degrees(-90), endAngle: .degrees(90), clockwise: false)
        $0.addLine(to: at(0, 75))
    },
    .line(at(122, 54), at(122, 150), dot: at(122, 10)),
    .line(at(172, 150), at(172, 54)),
    Letter(at(172, 92), at(248, 150), length: 177) {
        $0.addArc(center: at(210, 92), radius: 38, startAngle: .degrees(180), endAngle: .degrees(360), clockwise: false)
        $0.addLine(to: at(248, 150))
    },
    .line(at(298, 0), at(298, 150)),
    .line(at(354, 54), at(300, 106)),
    .line(at(320, 88), at(360, 150)),
    .line(at(410, 54), at(410, 150), dot: at(410, 10)),
    Letter(at(454, 106), at(538, 137), length: 380) {
        $0.addLine(to: at(553, 106))
        $0.addArc(center: at(503, 101), radius: 50.25, startAngle: .degrees(5.7), endAngle: .degrees(45.8), clockwise: true)
    },
    Letter(at(538, 137), at(296, 266), length: 350, pen: 12) {
        $0.addCurve(to: at(330, 204), control1: at(500, 184), control2: at(420, 206))
        $0.addCurve(to: at(296, 266), control1: at(250, 202), control2: at(236, 244))
    },
]

/// For each letter: where its turn starts and ends on the whole journey. The pen moves in the air faster than it writes.
private let turns: [ClosedRange<CGFloat>] = {
    var so: CGFloat = 0
    return word.indices.map { index in
        if index > 0 { so += hypot(word[index].start.x - word[index - 1].end.x, word[index].start.y - word[index - 1].end.y) * 0.5 }
        let turn = so...(so + word[index].length)
        so = turn.upperBound
        return turn
    }
}()

private func penAt(_ walked: CGFloat) -> CGPoint {
    for index in word.indices {
        let turn = turns[index]
        if walked < turn.lowerBound {
            let from = word[index - 1].end, to = word[index].start
            let part = (walked - turns[index - 1].upperBound) / (turn.lowerBound - turns[index - 1].upperBound)
            return at(from.x + (to.x - from.x) * part, from.y + (to.y - from.y) * part)
        }
        if walked <= turn.upperBound {
            let part = (walked - turn.lowerBound) / word[index].length
            return word[index].path.trimmedPath(from: 0, to: max(part, 0.001)).currentPoint ?? word[index].start
        }
    }
    return word[word.count - 1].end
}

private func onSheet(_ point: CGPoint) -> CGPoint {
    let placed = CGAffineTransform(translationX: 28, y: 76).rotated(by: -9 * .pi / 180).scaledBy(x: 0.61, y: 0.61)
    return point.applying(placed)
}

/// The name alone, small, for the top bar.
struct WordmarkTitle: View {
    var body: some View {
        Canvas { context, size in
            let ink = Skin.pick((0xF4478C, 0xFF5C9E), (0x3F9FA2, 0x5CC6C4))
            // The letters with their round caps fill 600 x 200, from (-18, -20).
            let fit = min(size.width / 600, size.height / 200)
            context.translateBy(x: (size.width - 600 * fit) / 2 + 18 * fit, y: (size.height - 200 * fit) / 2 + 20 * fit)
            context.scaleBy(x: fit, y: fit)
            for letter in word where letter.pen == 30 {
                context.stroke(letter.path, with: .color(ink), style: StrokeStyle(lineWidth: letter.pen, lineCap: .round, lineJoin: .round))
                if let dot = letter.dot { context.fill(Path(ellipseIn: CGRect(x: dot.x - 20, y: dot.y - 20, width: 40, height: 40)), with: .color(ink)) }
            }
        }
        .accessibilityElement()
        .accessibilityLabel("Pinkie")
    }
}

/// Pinkie's pointer on its own, scaled to fit.
struct PointerMark: View {
    var body: some View {
        Canvas { context, size in
            let fit = min(size.width / 69, size.height / 96)
            context.scaleBy(x: fit, y: fit)
            context.translateBy(x: 4, y: 4)
            context.stroke(arrow, with: .color(.white), style: StrokeStyle(lineWidth: 8, lineJoin: .round))
            context.fill(arrow, with: .color(Skin.pick((0xE51D72, 0xFF2F86), (0x247F82, 0x2FB8B5))))
        }
        .accessibilityHidden(true)
    }
}

/// The pointer's outline, tip at the origin, in sheet units.
private let arrow: Path = {
    var path = Path()
    path.addLines([at(0, 0), at(0, 74), at(19, 57), at(33, 88), at(49, 81), at(35, 51), at(61, 49)])
    path.closeSubpath()
    return path
}()

private struct Writing: View, Animatable {
    var written: Double
    var tapped: Double

    nonisolated var animatableData: AnimatablePair<Double, Double> {
        get { AnimatablePair(self.written, self.tapped) }
        set {
            self.written = newValue.first
            self.tapped = newValue.second
        }
    }

    var body: some View {
        Canvas { context, size in
            let ink = Skin.pick((0xF4478C, 0xFF5C9E), (0x3F9FA2, 0x5CC6C4))
            let pointer = Skin.pick((0xE51D72, 0xFF2F86), (0x247F82, 0x2FB8B5))
            let fit = min(size.width / 390, size.height / 310)
            context.translateBy(x: (size.width - 390 * fit) / 2, y: (size.height - 310 * fit) / 2)
            context.scaleBy(x: fit, y: fit)
            let walked = CGFloat(self.written) * (turns.last?.upperBound ?? 0)

            var words = context
            words.translateBy(x: 28, y: 76)
            words.rotate(by: .degrees(-9))
            words.scaleBy(x: 0.61, y: 0.61)
            for (letter, turn) in zip(word, turns) where walked > turn.lowerBound {
                let part = min((walked - turn.lowerBound) / letter.length, 1)
                words.stroke(letter.path.trimmedPath(from: 0, to: part), with: .color(ink), style: StrokeStyle(lineWidth: letter.pen, lineCap: .round, lineJoin: .round))
                if part >= 1, let dot = letter.dot { words.fill(Path(ellipseIn: CGRect(x: dot.x - 20, y: dot.y - 20, width: 40, height: 40)), with: .color(ink)) }
            }

            guard walked > 0 else { return }
            let tip = onSheet(penAt(walked))
            let ring = { (radius: CGFloat) in Path(ellipseIn: CGRect(x: tip.x - radius, y: tip.y - radius, width: radius * 2, height: radius * 2)) }
            // One ripple as the pointer comes to rest, then a quiet ring.
            if self.tapped > 0 {
                context.stroke(ring(24 * self.tapped), with: .color(pointer.opacity(0.55)), lineWidth: 3)
                if self.tapped < 1 { context.stroke(ring(24 + 22 * self.tapped), with: .color(pointer.opacity(0.5 * (1 - self.tapped))), lineWidth: 2) }
            }
            let placed = arrow.applying(CGAffineTransform(translationX: tip.x, y: tip.y))
            context.stroke(placed, with: .color(.white), style: StrokeStyle(lineWidth: 8, lineJoin: .round))
            context.fill(placed, with: .color(pointer))
        }
    }
}
