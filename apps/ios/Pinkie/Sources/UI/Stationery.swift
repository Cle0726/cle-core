import SwiftUI
import UIKit

// 信笺: what the function pages are made of. Paper with an airmail edge, a ribbon under the page's
// name, a postmark for a date, a wax seal for the one thing the page is for. The same as on Android.

/// The Song face the app carries: iPhones have none built in. It is a cut of Noto Serif SC with the
/// everyday characters (Fonts/PinkieSong-OFL.txt, tools/subset_song.py).
enum Song {
    static func name(_ weight: Font.Weight) -> String {
        weight == .bold || weight == .semibold || weight == .heavy ? "PinkieSong-Bold" : "PinkieSong-Regular"
    }

    private static let characters: CharacterSet = {
        guard let font = UIFont(name: "PinkieSong-Regular", size: 17) else { return CharacterSet() }
        return CTFontCopyCharacterSet(font as CTFont) as CharacterSet
    }()

    /// Whether every character of the line is in the cut. A line is never set in two faces: with one
    /// character missing all of it goes to the system's. Emoji draw in their own colour face either way.
    static func covers(_ line: String) -> Bool {
        line.unicodeScalars.allSatisfy { scalar in
            self.characters.contains(scalar)
                || scalar.properties.isWhitespace
                || scalar.properties.isEmojiPresentation
                || scalar.properties.isVariationSelector
                || scalar == "\u{200D}"
        }
    }
}

extension Font {
    /// For the app's own words. What a user wrote goes through `songLine` instead.
    static func song(_ size: CGFloat, _ weight: Font.Weight = .regular, relativeTo style: Font.TextStyle = .body) -> Font {
        .custom(Song.name(weight), size: size, relativeTo: style)
    }

    /// The same italic serif the website uses; Latin only.
    static func cormorant(_ size: CGFloat, relativeTo style: Font.TextStyle = .body) -> Font {
        .custom("CormorantGaramondLight-MediumItalic", size: size, relativeTo: style)
    }
}

extension View {
    /// The Song face for a line a user wrote, or the system's face for all of it when the cut lacks a character.
    func songLine(_ line: String, _ size: CGFloat, _ weight: Font.Weight = .regular, relativeTo style: Font.TextStyle = .body) -> some View {
        self.modifier(SongLine(line: line, size: size, weight: weight, style: style))
    }
}

private struct SongLine: ViewModifier {
    let line: String
    let weight: Font.Weight
    @ScaledMetric private var size: CGFloat

    init(line: String, size: CGFloat, weight: Font.Weight, style: Font.TextStyle) {
        self.line = line
        self.weight = weight
        self._size = ScaledMetric(wrappedValue: size, relativeTo: style)
    }

    func body(content: Content) -> some View {
        content.font(Song.covers(self.line) ? .custom(Song.name(self.weight), fixedSize: self.size) : .system(size: self.size, weight: self.weight))
    }
}

/// The page's name, one italic word, and a gold ribbon drawn under them as the page arrives.
struct PageTitle: View {
    let title: String
    let english: String
    @State private var drawn: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        let large = self.type > .large
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .lastTextBaseline, spacing: Glass.Space.s) {
                Text(self.title).font(.song(large ? 27 : 30, .bold, relativeTo: .title)).foregroundStyle(Glass.ink)
                Text(self.english).font(.cormorant(large ? 22 : 26, relativeTo: .title2)).foregroundStyle(Glass.accent).lineLimit(1)
            }
            Ribbon()
                .trim(from: 0, to: self.still ? 1 : self.drawn)
                .stroke(Glass.gold, style: StrokeStyle(lineWidth: 1.55, lineCap: .round))
                .frame(width: 172, height: 16)
                .accessibilityHidden(true)
        }
        .onAppear { withAnimation(.easeInOut(duration: 0.72).delay(0.14)) { self.drawn = 1 } }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// Back key and the page's name; also the handle that pulls the page back to where it came from.
struct LetterHeader: View {
    let title: String
    let english: String
    let pull: PagePull
    let onClose: @MainActor () -> Void

    var body: some View {
        HStack(spacing: 0) {
            RoundButton(icon: "chevron.left", label: "返回") { self.onClose() }
            PageTitle(title: self.title, english: self.english).padding(.horizontal, Glass.Space.m)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, Glass.Space.l)
        .padding(.vertical, Glass.Space.s)
        .contentShape(.rect)
        .gesture(self.pull.handle)
    }
}

/// The ribbon's one stroke, drawn on a 190 x 18 strip.
private struct Ribbon: Shape {
    func path(in rect: CGRect) -> Path {
        func at(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x / 190 * rect.width, y: rect.minY + y / 18 * rect.height) }
        var path = Path()
        path.move(to: at(2, 11))
        path.addCurve(to: at(84, 10), control1: at(30, 3), control2: at(56, 14))
        path.addCurve(to: at(93, 2), control1: at(94, 8), control2: at(99, 2))
        path.addCurve(to: at(100, 11), control1: at(87, 2), control2: at(90, 11))
        path.addCurve(to: at(107, 2), control1: at(111, 11), control2: at(114, 2))
        path.addCurve(to: at(119, 11), control1: at(101, 2), control2: at(105, 9))
        path.addCurve(to: at(187, 7), control1: at(145, 15), control2: at(163, 4))
        return path
    }
}

/// Irregular pressed wax: the outline of a seal.
private struct WaxEdge: Shape {
    func path(in rect: CGRect) -> Path {
        let radius = min(rect.width, rect.height) / 2
        var path = Path()
        for step in 0...72 {
            let angle = CGFloat(step) / 72 * 2 * .pi
            let reach = radius * (0.91 + 0.052 * sin(angle * 7 + 1) + 0.034 * sin(angle * 11))
            let point = CGPoint(x: rect.midX + reach * cos(angle), y: rect.midY + reach * sin(angle))
            if step == 0 { path.move(to: point) } else { path.addLine(to: point) }
        }
        path.closeSubpath()
        return path
    }
}

private struct Wax: View {
    var body: some View {
        GeometryReader { box in
            let side = min(box.size.width, box.size.height)
            let radius = side / 2
            ZStack {
                // Offset impressions give the irregular wax a soft contact edge.
                ForEach(1...5, id: \.self) { drop in
                    WaxEdge().fill(.black.opacity(0.05)).offset(y: CGFloat(drop))
                }
                WaxEdge().fill(RadialGradient(
                    colors: [Glass.accent.mix(with: .white, by: 0.18), Glass.accent, Glass.accent.mix(with: .black, by: 0.36)],
                    center: UnitPoint(x: 0.35, y: 0.3), startRadius: 0, endRadius: box.size.width * 0.75))
                Circle().stroke(.black.opacity(0.22), lineWidth: 2).frame(width: radius * 1.32, height: radius * 1.32)
                Circle().stroke(.white.opacity(0.28), lineWidth: 1).frame(width: radius * 1.32, height: radius * 1.32).offset(y: 1)
            }
        }
        .accessibilityHidden(true)
    }
}

/// A wax seal, pressed on as it arrives. A page has one at most, on the thing it is for.
/// `label` is what it does, for the screen reader; `text` is what is written in the wax.
struct SealButton: View {
    let text: String
    let label: String
    var enabled = true
    let action: () -> Void
    @State private var landed: CGFloat = 0
    @State private var presses = 0
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        let landed = self.still ? 1 : self.landed
        Button {
            self.presses += 1
            self.action()
        } label: {
            Text(self.text).font(.song(15, .bold)).foregroundStyle(Glass.onPrimary)
                .frame(width: 68, height: 68)
                .background { Wax() }
                .contentShape(.circle)
        }
        .buttonStyle(Jelly(down: 0.9))
        .disabled(!self.enabled)
        .scaleEffect(1.45 - 0.45 * landed)
        .rotationEffect(.degrees(-12 * Double(1 - landed)))
        .opacity(Double(min(1, max(0, landed))) * (self.enabled ? 1 : 0.5))
        .accessibilityLabel(self.label)
        .sensoryFeedback(.impact(weight: .medium), trigger: self.presses)
        .onAppear { withAnimation(.spring(response: 0.39, dampingFraction: 0.5)) { self.landed = 1 } }
    }
}

/// The wax seal that is not pressed on as the page arrives: it stands there, sinks under the finger and
/// stamps back.
struct WaxSeal<Content: View>: View {
    let label: String
    var enabled = true
    let action: () -> Void
    @ViewBuilder let content: Content
    @State private var presses = 0

    var body: some View {
        Button {
            self.presses += 1
            self.action()
        } label: {
            self.content
                .frame(width: 64, height: 64)
                .background { Wax() }
                .contentShape(.circle)
        }
        .buttonStyle(Jelly(down: 0.9))
        .disabled(!self.enabled)
        .opacity(self.enabled ? 1 : 0.5)
        .accessibilityLabel(self.label)
        .sensoryFeedback(.impact(weight: .medium), trigger: self.presses)
    }
}

/// A round postmark with its three wavy lines, for the day something is due or renews.
struct Postmark: View {
    let date: String
    let note: String

    var body: some View {
        Canvas { context, _ in
            let middle = CGPoint(x: 31, y: 31)
            context.translateBy(x: middle.x, y: middle.y)
            context.rotate(by: .degrees(-9))
            context.translateBy(x: -middle.x, y: -middle.y)
            func circle(_ radius: CGFloat) -> Path {
                Path(ellipseIn: CGRect(x: middle.x - radius, y: middle.y - radius, width: radius * 2, height: radius * 2))
            }
            let gold = GraphicsContext.Shading.color(Glass.gold)
            context.stroke(circle(28), with: gold, lineWidth: 1.1)
            context.stroke(circle(22), with: gold, style: StrokeStyle(lineWidth: 1, dash: [2, 2.5]))
            for row in 0...2 {
                let y = middle.y - 9 + CGFloat(row) * 9
                var wave = Path()
                wave.move(to: CGPoint(x: middle.x + 27, y: y))
                for hump in 0...3 {
                    let x = middle.x + 27 + CGFloat(hump) * 8
                    wave.addQuadCurve(to: CGPoint(x: x + 8, y: y), control: CGPoint(x: x + 4, y: y + (hump % 2 == 0 ? -4 : 4)))
                }
                context.stroke(wave, with: gold, lineWidth: 1.1)
            }
            context.draw(Text(self.date).font(.cormorant(17)).foregroundStyle(Glass.gold), at: CGPoint(x: middle.x, y: middle.y - 4), anchor: .center)
            context.draw(Text(self.note).font(.song(9)).foregroundStyle(Glass.gold), at: CGPoint(x: middle.x, y: middle.y + 4), anchor: .top)
        }
        .frame(width: 92, height: 62)
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}

/// The slanted red and blue along the top of an airmail envelope.
struct AirmailEdge: View {
    var body: some View {
        Canvas { context, size in
            let tall: CGFloat = 6
            let wide: CGFloat = 14
            var x: CGFloat = 0
            var odd = false
            while x < size.width {
                var stripe = Path()
                stripe.move(to: CGPoint(x: x + tall * 0.6, y: 0))
                stripe.addLine(to: CGPoint(x: x + tall * 0.6 + wide, y: 0))
                stripe.addLine(to: CGPoint(x: x + wide, y: tall))
                stripe.addLine(to: CGPoint(x: x, y: tall))
                stripe.closeSubpath()
                context.fill(stripe, with: .color(odd ? Glass.airmailBlue : Glass.accent))
                x += 22
                odd.toggle()
            }
        }
        .frame(height: 6)
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}

/// A row of stitches between lines on the same sheet.
struct StitchLine: View {
    var body: some View {
        Canvas { context, size in
            var line = Path()
            line.move(to: CGPoint(x: 0, y: size.height / 2))
            line.addLine(to: CGPoint(x: size.width, y: size.height / 2))
            context.stroke(line, with: .color(Glass.gold.opacity(0.55)), style: StrokeStyle(lineWidth: 1, dash: [4, 4]))
        }
        .frame(height: 1)
        .accessibilityHidden(true)
    }
}

/// A group's name on the page, then a gold rule.
struct RuleHead: View {
    let text: String
    var tint = Glass.ink

    var body: some View {
        HStack(spacing: Glass.Space.s) {
            Text(self.text).font(.song(15, .semibold)).foregroundStyle(self.tint)
                .padding(Glass.Space.xs)
            Rectangle().fill(Glass.gold.opacity(0.5)).frame(height: 1).accessibilityHidden(true)
        }
        .padding(.top, Glass.Space.s)
        .accessibilityAddTraits(.isHeader)
    }
}

/// A stamp's toothed outline.
struct StampEdge: Shape {
    /// How far a stamp's teeth bite in. Content keeps this much clear, plus its own space.
    static let tooth: CGFloat = 2.6

    func path(in rect: CGRect) -> Path {
        let radius = Self.tooth
        var path = Path()
        path.move(to: CGPoint(x: rect.minX, y: rect.minY))
        // Bites along one side, each a half circle turned into the stamp.
        func side(_ from: CGPoint, _ to: CGPoint, _ start: Double) {
            let length = hypot(to.x - from.x, to.y - from.y)
            guard length > 0 else { return }
            let bites = max(2, Int((length / (radius * 3.1)).rounded()))
            let step = length / CGFloat(bites)
            let along = CGPoint(x: (to.x - from.x) / length, y: (to.y - from.y) / length)
            for bite in 0..<bites {
                let at = CGFloat(bite) * step + step / 2
                path.addArc(
                    center: CGPoint(x: from.x + along.x * at, y: from.y + along.y * at), radius: radius,
                    startAngle: .degrees(start), endAngle: .degrees(start - 180), clockwise: true)
            }
            path.addLine(to: to)
        }
        let topLeft = CGPoint(x: rect.minX, y: rect.minY), topRight = CGPoint(x: rect.maxX, y: rect.minY)
        let bottomRight = CGPoint(x: rect.maxX, y: rect.maxY), bottomLeft = CGPoint(x: rect.minX, y: rect.maxY)
        side(topLeft, topRight, 180)
        side(topRight, bottomRight, 270)
        side(bottomRight, bottomLeft, 0)
        side(bottomLeft, topLeft, 90)
        path.closeSubpath()
        return path
    }
}

extension View {
    /// A stamp behind its content, with two offset copies of the outline for its shadow.
    func stamp(_ paper: Color) -> some View {
        self.background {
            let shade = Color(uiColor: UIColor(red: 0x3A / 255, green: 0x20 / 255, blue: 0x18 / 255, alpha: 1))
            ZStack {
                StampEdge().fill(shade.opacity(0.06)).offset(y: 3)
                StampEdge().fill(shade.opacity(0.08)).offset(y: 1)
                StampEdge().fill(paper)
            }
        }
    }

    /// The slanted stripes along the top, cut to the paper's corners.
    func airmail() -> some View {
        self.overlay(alignment: .top) { AirmailEdge() }
    }

    /// A sheet of writing paper lying on the page.
    func letterPaper(airmail: Bool = false) -> some View {
        let shape = RoundedRectangle(cornerRadius: Glass.Radius.paper, style: .continuous)
        return self
            .overlay(alignment: .top) { if airmail { AirmailEdge() } }
            .clipShape(shape)
            .background { shape.fill(Glass.paper).lift(.resting) }
    }
}

/// Search written on a gold line.
struct SearchLine: View {
    @Binding var text: String
    let hint: String
    let label: String

    var body: some View {
        HStack(spacing: Glass.Space.m) {
            Canvas { context, _ in
                context.stroke(Path(ellipseIn: CGRect(x: 2, y: 2, width: 11, height: 11)), with: .color(Glass.gold), lineWidth: 1.6)
                var handle = Path()
                handle.move(to: CGPoint(x: 12, y: 12))
                handle.addLine(to: CGPoint(x: 17, y: 17))
                context.stroke(handle, with: .color(Glass.gold), style: StrokeStyle(lineWidth: 1.6, lineCap: .round))
            }
            .frame(width: 18, height: 18)
            .accessibilityHidden(true)
            TextField(self.hint, text: self.$text)
                .foregroundStyle(Glass.ink)
                .tint(Glass.accent)
                .submitLabel(.search)
                .accessibilityLabel(self.label)
        }
        .frame(minHeight: 48)
        .overlay(alignment: .bottom) { Rectangle().fill(Glass.gold).frame(height: 1.5) }
    }
}

/// One of a few kinds, as a stamp; the chosen one is inked.
struct StampChip: View {
    let words: String
    let on: Bool
    var enabled = true
    let action: () -> Void

    var body: some View {
        Button(action: self.action) {
            Text(self.words).font(.song(15, .semibold, relativeTo: .subheadline))
                .foregroundStyle(self.on ? Glass.onPrimary : Glass.ink)
                .padding(.horizontal, Glass.Space.l)
                .frame(minWidth: 68, minHeight: 40)
                .stamp(self.on ? Glass.accent : Glass.paper)
                .contentShape(.rect)
        }
        .buttonStyle(Jelly(down: 0.95))
        .disabled(!self.enabled)
        .accessibilityAddTraits(self.on ? .isSelected : [])
        .sensoryFeedback(.selection, trigger: self.on)
    }
}

/// How much of the week is used, as a ribbon drawn along as far as that, ending in a bow. With no
/// figure yet the ribbon keeps drawing itself.
struct RibbonProgress: View {
    let percent: Int?
    @State private var drawn: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        let wine = (self.percent ?? 0) >= 100 ? Glass.danger : Glass.accent
        ZStack {
            RibbonBand().stroke(Glass.gold.opacity(0.55), style: StrokeStyle(lineWidth: 2, lineCap: .round))
            RibbonBand().stroke(wine, style: StrokeStyle(lineWidth: 5, lineCap: .round))
                .clipShape(RibbonReach(drawn: self.drawn))
            RibbonBow().stroke(Glass.gold, style: StrokeStyle(lineWidth: 1.6, lineCap: .round))
        }
        .frame(height: 24)
        .onAppear { self.draw() }
        .onChange(of: self.percent) { _, _ in self.draw() }
        .accessibilityElement()
        .accessibilityLabel("本周用量")
        .accessibilityValue(self.percent.map { "\($0)%" } ?? "")
        .accessibilityHidden(self.percent == nil)
    }

    private func draw() {
        if let percent {
            let to = CGFloat(min(max(percent, 0), 100)) / 100
            withAnimation(self.still ? nil : .easeInOut(duration: 0.7).delay(0.14)) { self.drawn = to }
        } else if self.still {
            self.drawn = 1
        } else {
            self.drawn = 0
            withAnimation(.easeInOut(duration: 1.4).repeatForever(autoreverses: true)) { self.drawn = 1 }
        }
    }
}

// Both drawn on a 230 x 24 strip, stretched to the width there is.
private func ribbonPoint(_ rect: CGRect, _ x: CGFloat, _ y: CGFloat) -> CGPoint {
    CGPoint(x: rect.minX + x / 230 * rect.width, y: rect.minY + y / 24 * rect.height)
}

private struct RibbonBand: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: ribbonPoint(rect, 4, 14))
        path.addCurve(to: ribbonPoint(rect, 104, 13), control1: ribbonPoint(rect, 40, 5), control2: ribbonPoint(rect, 66, 20))
        path.addCurve(to: ribbonPoint(rect, 206, 13), control1: ribbonPoint(rect, 142, 6), control2: ribbonPoint(rect, 170, 6))
        return path
    }
}

private struct RibbonBow: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: ribbonPoint(rect, 206, 13))
        path.addCurve(to: ribbonPoint(rect, 223, 12), control1: ribbonPoint(rect, 214, 3), control2: ribbonPoint(rect, 226, 4))
        path.addCurve(to: ribbonPoint(rect, 206, 13), control1: ribbonPoint(rect, 220, 20), control2: ribbonPoint(rect, 210, 16))
        path.addCurve(to: ribbonPoint(rect, 215, 22), control1: ribbonPoint(rect, 204, 22), control2: ribbonPoint(rect, 212, 26))
        path.move(to: ribbonPoint(rect, 206, 13))
        path.addCurve(to: ribbonPoint(rect, 197, 23), control1: ribbonPoint(rect, 205, 20), control2: ribbonPoint(rect, 201, 23))
        return path
    }
}

/// The part of the strip the ribbon has reached. A sliver shows even at one in a hundred.
private struct RibbonReach: Shape {
    var drawn: CGFloat

    var animatableData: CGFloat {
        get { self.drawn }
        set { self.drawn = newValue }
    }

    func path(in rect: CGRect) -> Path {
        let reach = self.drawn > 0 ? max(self.drawn * 202, 12) : 0
        guard reach > 0 else { return Path() }
        return Path(CGRect(x: rect.minX, y: rect.minY - 4, width: (4 + reach) / 230 * rect.width, height: rect.height + 8))
    }
}

/// A page with nothing on it yet: a letter waiting to be written, with one seal to start it.
struct EmptyLetter<Seal: View>: View {
    let kind: String
    let title: String
    let icon: String
    var mark: String?
    @ViewBuilder let seal: Seal

    var body: some View {
        let day = Calendar.current.dateComponents([.month, .day], from: Date())
        VStack(alignment: .leading, spacing: Glass.Space.l) {
            HStack(spacing: 0) {
                Text(self.kind).font(.song(16, .bold)).tracking(3).foregroundStyle(Glass.primary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Postmark(date: "\(day.month ?? 0)·\(day.day ?? 0)", note: self.mark ?? self.kind)
                PocketGlyph(self.icon, 24).foregroundStyle(Glass.gold)
                    .frame(width: 36, height: 44)
                    .overlay(Rectangle().stroke(Glass.gold.opacity(0.5), lineWidth: 1))
                    .padding(Glass.Space.s)
                    .stamp(Glass.paper)
                    .accessibilityHidden(true)
            }
            Text(self.title).font(.song(26, .bold, relativeTo: .title2)).lineSpacing(4).foregroundStyle(Glass.ink)
            StitchLine()
            StitchLine().padding(.top, Glass.Space.m)
        }
        .padding(.horizontal, 20)
        .padding(.top, Glass.Space.xl)
        .padding(.bottom, 44)
        .frame(maxWidth: .infinity)
        .letterPaper(airmail: true)
        .overlay(alignment: .bottomTrailing) { self.seal.offset(x: -Glass.Space.l, y: Glass.Space.xl) }
        .padding(.bottom, Glass.Space.xl)
    }
}
