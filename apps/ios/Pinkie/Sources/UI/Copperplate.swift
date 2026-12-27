import SwiftUI

/// A score of fixed quadratic/cubic Béziers. Coordinates stay in the original art's view boxes.
private struct InkLine: Decodable {
    let path: [CGFloat]
    let clip: [CGFloat]
    let color: String
    let fill: String
    let w: CGFloat
    let t: CGFloat
    let d: CGFloat
}

private struct PenGroup: Decodable, Sendable {
    let x, y, dx, dy, angle, zoom, phase: CGFloat
    let lines: [InkLine]
}

private struct Flourish: Decodable {
    let period: CGFloat
    let groups: [PenGroup]
}

private struct PlateData: Decodable {
    let strokes: [InkLine]
    let art: [InkLine]
    let origin: [CGFloat]
    let target: [CGFloat]
}

private func ease(_ fraction: CGFloat) -> CGFloat {
    let p = min(1, max(0, fraction))
    return p * p * (3 - 2 * p)
}

private func pigment(_ hex: String) -> Color? {
    guard hex.hasPrefix("#"), let rgb = Int(hex.dropFirst(), radix: 16) else { return nil }
    return Color(red: Double(rgb >> 16) / 255, green: Double((rgb >> 8) & 255) / 255, blue: Double(rgb & 255) / 255)
}

private func outline(_ parts: [CGFloat]) -> Path {
    var path = Path()
    var i = 0
    func point() -> CGPoint {
        defer { i += 2 }
        return CGPoint(x: parts[i], y: parts[i + 1])
    }
    while i < parts.count {
        let op = Int(parts[i])
        i += 1
        switch op {
        case 0: path.move(to: point())
        case 1: path.addLine(to: point())
        case 2:
            let p = point()
            path.addQuadCurve(to: point(), control: p)
        case 3:
            let a = point()
            let b = point()
            path.addCurve(to: point(), control1: a, control2: b)
        case 4: path.closeSubpath()
        default: return Path()
        }
    }
    return path
}

private struct Etch {
    let path: Path
    let clip: Path?
    let stroke: Color?
    let fill: Color?
    let style: StrokeStyle
    let t: CGFloat
    let d: CGFloat

    init(_ line: InkLine) {
        self.path = outline(line.path)
        self.clip = line.clip.isEmpty ? nil : outline(line.clip)
        self.stroke = pigment(line.color)
        self.fill = pigment(line.fill)
        self.style = StrokeStyle(lineWidth: line.w, lineCap: .round, lineJoin: .round)
        self.t = line.t
        self.d = line.d
    }

    func render(_ ctx: GraphicsContext, time: CGFloat, ink: Color) {
        let p = min(1, (time - self.t) / self.d)
        guard p > 0 else { return }
        var c = ctx
        if let clip { c.clip(to: clip) }
        let line = p == 1 ? self.path : self.path.trimmedPath(from: 0, to: 0.45 * p + 0.55 * ease(p))
        if self.style.lineWidth > 0 { c.stroke(line, with: .color(self.stroke ?? ink), style: self.style) }
        if let fill { c.fill(self.path, with: .color(fill.opacity(Double(ease((p - 0.35) / 0.65))))) }
        if self.clip != nil, p < 1, let tip = line.currentPoint {
            c = ctx
            c.fill(Path(ellipseIn: CGRect(x: tip.x - 11, y: tip.y - 11, width: 22, height: 22)), with: .color(.yellow))
        }
    }
}

struct Copperplate: Sendable {
    private let ornaments: [String: (CGFloat, [(PenGroup, [Etch])])]
    private let letters: [Etch]
    private let curls: [Etch]
    private let origin: [CGFloat]
    private let target: [CGFloat]
    private let portrait: UIImage
    static let shared = Copperplate()

    private init?() {
        guard let url = Bundle.main.url(forResource: "letter", withExtension: "json", subdirectory: "engraving"),
              let data = try? Data(contentsOf: url),
              let marks = Bundle.main.url(forResource: "flourishes", withExtension: "json", subdirectory: "engraving"),
              let drawingData = try? Data(contentsOf: marks),
              let drawings = try? JSONDecoder().decode([String: Flourish].self, from: drawingData),
              let score = try? JSONDecoder().decode(PlateData.self, from: data),
              score.target.count == score.origin.count, score.target.count >= 6, score.target.count.isMultiple(of: 2),
              let image = Bundle.main.url(forResource: "portrait", withExtension: "webp", subdirectory: "engraving"),
              let picture = UIImage(contentsOfFile: image.path) else { return nil }
        self.ornaments = drawings.mapValues { scene in
            (scene.period, scene.groups.map { ($0, $0.lines.map(Etch.init)) })
        }
        self.letters = score.strokes.map(Etch.init)
        self.curls = score.art.map(Etch.init)
        self.origin = score.origin
        self.target = score.target
        self.portrait = picture
    }

    func flourish(_ ctx: GraphicsContext, state: InkState, ms: CGFloat, ink: Color, still: Bool) {
        guard let (period, groups) = self.ornaments[state.rawValue] else { return }
        for (g, lines) in groups {
            let v = still ? 0 : sin(2 * CGFloat.pi * (ms / period + g.phase))
            var c = ctx
            c.translateBy(x: g.x + g.dx * v, y: g.y + g.dy * v)
            c.rotate(by: .degrees(Double(g.angle * v)))
            let scale = 1 + g.zoom * v
            c.scaleBy(x: scale, y: scale)
            c.translateBy(x: -g.x, y: -g.y)
            for line in lines { line.render(c, time: ms + 95, ink: ink) }
        }
    }

    func sign(_ ctx: GraphicsContext, progress: CGFloat, ink: Color) {
        for line in self.letters { line.render(ctx, time: 1350 * progress, ink: ink) }
    }

    func picture(_ ctx: GraphicsContext, progress: CGFloat, ink: Color) {
        let time = 2250 * progress
        var c = ctx
        c.translateBy(x: 354, y: -65)
        c.scaleBy(x: 0.439, y: 0.439)
        let wash = ease((time - 1070) / 742)
        let edge = wash * 1402
        if wash < 1 {
            var pencil = c
            if wash > 0 { pencil.clip(to: Path(CGRect(x: 0, y: edge, width: 1122, height: 1402 - edge))) }
            for line in self.curls { line.render(pencil, time: time, ink: ink) }
        }
        if wash > 0 {
            if wash < 1 { c.clip(to: Path(CGRect(x: 0, y: 0, width: 1122, height: edge))) }
            c.draw(Image(uiImage: self.portrait), in: CGRect(x: 0, y: 0, width: 1122, height: 1402))
            if time >= 1650, time < 2125 {
                let r = 31 * sin(CGFloat.pi * (time - 1650) / 475)
                c.fill(Path(ellipseIn: CGRect(x: 546, y: 984 - r, width: 8, height: 2 * r)), with: .color(.white))
                c.fill(Path(ellipseIn: CGRect(x: 550 - r, y: 980, width: 2 * r, height: 8)), with: .color(.white))
            }
        }
    }

    func morph(_ ctx: GraphicsContext, progress: CGFloat, ink: Color) {
        let u = ease(progress)
        func point(_ i: Int) -> CGFloat { self.origin[i] * (1 - u) + self.target[i] * u }
        var path = Path()
        path.move(to: CGPoint(x: point(0), y: point(1)))
        for i in stride(from: 2, to: self.target.count, by: 2) {
            path.addLine(to: CGPoint(x: point(i), y: point(i + 1)))
        }
        path.closeSubpath()
        ctx.fill(path, with: .color(ink))
        ctx.stroke(path, with: .color(ink), style: StrokeStyle(lineWidth: 9, lineJoin: .round))
    }
}
