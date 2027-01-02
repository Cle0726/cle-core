import SwiftUI
import UIKit

/// The same as on Android: warm neutrals by day; by night the neutrals are the chosen paper's own dusk,
/// and the accents follow the paper.
enum Glass {
    static let ink = both(0x2C2729, 0xF3E7DF)
    static let inkSoft = both(0x655954, 0xCDBBBF)
    static let base = lit { light, dark in dark ? mix(light.values.dusk, 0x000000, 0.36) : 0xEDF1FA }
    static let accent = lit { light, dark in dark ? light.values.glint : light.values.accent }
    /// A shade under a floating surface, so a card inside a card needs no outline.
    static let cell = lit { light, dark in dark ? mix(light.values.dusk, 0xFFFFFF, 0.08) : mix(0xF7F3F2, light.values.accent, 0.035) }
    static let fill = lit { light, dark in dark ? mix(light.values.dusk, 0xFFFFFF, 0.2) : mix(0xFFFFFF, light.values.accent, 0.11) }
    /// A surface that floats: nearly solid, told apart by its shadow.
    static let float = lit { light, dark in dark ? mix(light.values.dusk, 0xFFFFFF, 0.04) : 0xFFFCFB }
    static let light = both(0xFFFFFF, 0xFFFFFF, 0.95, 0.18)
    static let onMine = Color.white
    static let primary = lit { light, dark in dark ? light.values.glint : light.values.ink }
    static let onPrimary = lit { light, dark in dark ? light.values.dusk : 0xFFFFFF }
    static let picked = Color(uiColor: UIColor { traits in
        let dark = traits.userInterfaceStyle == .dark
        let paper = traits[LensLightTrait.self]
        return make(dark ? paper.values.glint : paper.values.accent, dark ? 0.14 : 0.12)
    })
    /// A sheet or stamp lying on a panel: a step lighter than it, by day and by night.
    static let paper = both(0xFFFAF3, 0x4A374F)
    static let gold = both(0xBB8547, 0xD6AA6C)
    static let rose = both(0x822744, 0xEFABC0)
    static let airmailBlue = both(0x9DB7CC, 0x6F8CA6)
    static let scrim = both(0x2C2729, 0x000000, 0.30, 0.54)
    static let wellShade = both(0x000000, 0x000000, 0.10, 0.34)
    static let wellLip = both(0xFFFFFF, 0xFFFFFF, 0.90, 0.08)
    /// The side of a pale key.
    static let paleEdge = lit { light, dark in dark ? mix(mix(light.values.dusk, 0xFFFFFF, 0.04), 0x000000, 0.45) : mix(0xFFFCFB, light.values.accent, 0.24) }
    static let pane = both(0xFFFFFF, 0x222D3D, 0.49, 0.67)
    static let edge = both(0x26354E, 0xFFFFFF, 0.10, 0.13)
    static let good = both(0x167856, 0x70DFAC)
    static let danger = both(0xA3211A, 0xFF8A80)
    static let shadow = both(0x24345B, 0x000000, 0.11, 0.44)
    static let line = both(0x26354E, 0xFFFFFF, 0.10, 0.10)

    /// Four corners, and the capsule. Outer corner = inner corner + the space between them.
    enum Radius {
        /// The corner of a sheet of writing paper.
        static let paper: CGFloat = 6
        static let tag: CGFloat = 12
        static let cell: CGFloat = 18
        static let card: CGFloat = 28
        static let sheet: CGFloat = 36
    }

    /// Five steps of space. A page does not write its own.
    enum Space {
        static let xs: CGFloat = 4
        static let s: CGFloat = 8
        static let m: CGFloat = 12
        static let l: CGFloat = 16
        static let xl: CGFloat = 24
    }

    static func both(_ day: UInt32, _ night: UInt32, _ dayAlpha: CGFloat = 1, _ nightAlpha: CGFloat = 1) -> Color {
        Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? Self.make(night, nightAlpha) : Self.make(day, dayAlpha) })
    }

    /// A colour that follows both the chosen paper and day or night.
    private static func lit(_ pick: @escaping @Sendable (LensLight, Bool) -> UInt32) -> Color {
        Color(uiColor: UIColor { Self.make(pick($0[LensLightTrait.self], $0.userInterfaceStyle == .dark), 1) })
    }

    /// `amount` of the way from one colour to the other.
    static func mix(_ from: UInt32, _ to: UInt32, _ amount: Double) -> UInt32 {
        func part(_ shift: UInt32) -> UInt32 {
            let a = Double(from >> shift & 0xFF), b = Double(to >> shift & 0xFF)
            return UInt32((a + (b - a) * amount).rounded()) << shift
        }
        return part(16) | part(8) | part(0)
    }

    private static func make(_ hex: UInt32, _ alpha: CGFloat) -> UIColor {
        UIColor(red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: alpha)
    }
}

struct Backdrop: View {
    /// Off on pages with a title in the upper left, where the little ornament would sit on the words.
    var charm = true
    @Environment(\.colorScheme) private var scheme
    @AppStorage("pinkie.light") private var light = LensLight.folio

    var body: some View {
        LinearGradient(colors: self.light.sky, startPoint: .top, endPoint: .bottom)
            .overlay {
                self.art
                    .resizable()
                    .opacity(self.scheme == .dark ? 0.18 : 1)
                    .overlay {
                        // A film of cream lies over the day's art, so the sky never competes.
                        if self.scheme != .dark {
                            LinearGradient(stops: [
                                .init(color: Glass.both(0xFFFAF3, 0xFFFAF3, 0.55, 0.55), location: 0),
                                .init(color: Glass.both(0xFFF8EE, 0xFFF8EE, 0.80, 0.80), location: 0.4),
                                .init(color: Glass.both(0xFFF5EB, 0xFFF5EB, 0.62, 0.62), location: 1),
                            ], startPoint: .top, endPoint: .bottom)
                        }
                    }
                    .overlay {
                        GeometryReader { box in
                            if self.charm, let charm = self.light.charm {
                                let width = box.size.width
                                let height = box.size.height
                                Image(charm.asset)
                                    .resizable()
                                    .aspectRatio(self.light == .mist ? width * charm.rect.width / max(1, height * charm.rect.height) : nil, contentMode: .fit)
                                    .frame(width: width * charm.rect.width, height: height * charm.rect.height)
                                    .offset(x: width * charm.rect.minX, y: height * charm.rect.minY)
                                    .opacity(0.92)
                            }
                        }
                    }
                    .id(self.light)
                    .transition(.opacity)
                    .allowsHitTesting(false)
            }
            .animation(.easeInOut(duration: 0.32), value: self.light)
            .ignoresSafeArea()
            .accessibilityHidden(true)
    }

    /// After dark only the pen strokes of the paper are left, so none of the day's sky greys the page.
    private var art: Image {
        if self.scheme == .dark, let night = UIImage(named: self.light.nightArtwork) { return Image(uiImage: night) }
        return Image(self.light.artwork)
    }
}

extension View {
    /// A floating surface over content: nearly solid, two soft shadows, light along the top.
    /// `responsive` marks the ones a finger presses; they sink a little with the squash.
    func glass(_ shape: some InsettableShape, responsive: Bool = false) -> some View {
        self.background { shape.fill(Glass.float.opacity(0.95)).lift(responsive ? .pressed : .resting) }
            .topLight(shape)
    }

    /// A group inside a floating surface: told apart by its shade, not by a line.
    func cell() -> some View {
        let shape = RoundedRectangle(cornerRadius: Glass.Radius.cell, style: .continuous)
        return self.background(shape.fill(Glass.cell))
    }

    /// Blur under the floating bar that fades out downwards, so text never runs into the pills.
    func topFade() -> some View {
        self.background(alignment: .top) {
            Rectangle()
                .fill(.ultraThinMaterial)
                .mask(LinearGradient(stops: [.init(color: .black, location: 0), .init(color: .black, location: 0.55), .init(color: .clear, location: 1)], startPoint: .top, endPoint: .bottom))
                .padding(.bottom, -22)
                .ignoresSafeArea(edges: .top)
                .allowsHitTesting(false)
        }
    }
}

/// Observes the touch point in UIKit hit-testing and returns nil so Button and ScrollView gestures stay untouched.
private struct TouchObserver: UIViewRepresentable {
    let onTouch: @MainActor (CGPoint) -> Void

    func makeUIView(context _: Context) -> Probe {
        let view = Probe()
        view.backgroundColor = .clear
        view.isAccessibilityElement = false
        view.accessibilityElementsHidden = true
        view.onTouch = self.onTouch
        return view
    }

    func updateUIView(_ uiView: Probe, context _: Context) {
        uiView.onTouch = self.onTouch
    }

    final class Probe: UIView {
        var onTouch: (@MainActor (CGPoint) -> Void)?
        private var last: CGPoint?

        override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
            if event?.type == .touches, self.bounds.contains(point), self.last != point {
                self.last = point
                Task { @MainActor [weak self] in self?.onTouch?(point) }
            }
            return nil
        }
    }
}

/// The same local highlight as the HTML button. Observe, never take over a scroll or a tap.
private struct PressLight: ViewModifier {
    let pressed: Bool
    @State private var finger: CGPoint?

    func body(content: Content) -> some View {
        content
            .overlay {
                GeometryReader { box in
                    let point = self.finger ?? CGPoint(x: box.size.width / 2, y: box.size.height / 2)
                    Capsule()
                        .fill(RadialGradient(
                            colors: [.white.opacity(0.34), .clear],
                            center: UnitPoint(x: point.x / max(1, box.size.width), y: point.y / max(1, box.size.height)),
                            startRadius: 0, endRadius: box.size.height))
                        .opacity(self.pressed ? 1 : 0)
                        .animation(.easeOut(duration: self.pressed ? 0.065 : 0.21), value: self.pressed)
                }
                .allowsHitTesting(false).accessibilityHidden(true)
            }
            .overlay {
                TouchObserver { self.finger = $0 }
                    .accessibilityHidden(true)
            }
    }
}

struct MainPill: ButtonStyle {
    /// Busy or done: disabled, but the button keeps its full colour so the spinner reads as progress.
    var working = false
    var forward = false
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        // While it works the button keeps its full colour; off, it is blank paper in a faint gold rim.
        let lit = self.enabled || self.working
        return configuration.label
            .font(.headline.weight(.bold))
            .foregroundStyle(lit ? Glass.onPrimary : Glass.inkSoft)
            .padding(.horizontal, 20)
            .frame(minHeight: 50)
            .background {
                if lit {
                    Capsule().fill(LinearGradient(colors: [Glass.primary.mix(with: .white, by: 0.16), Glass.primary], startPoint: .top, endPoint: .bottom))
                } else {
                    Capsule().fill(Glass.paper).overlay(Capsule().strokeBorder(Glass.gold.opacity(0.5), lineWidth: 1))
                }
            }
            .overlay(alignment: .trailing) {
                if self.forward && !self.working {
                    PocketGlyph("chevron.right", 16).foregroundStyle(lit ? Glass.onPrimary : Glass.inkSoft)
                        .padding(.trailing, 22).accessibilityHidden(true).allowsHitTesting(false)
                }
            }
            .topLight(Capsule())
            .modifier(PressLight(pressed: configuration.isPressed && self.enabled))
            .keyCap(Capsule(), edge: Glass.primary.mix(with: .black, by: 0.36), pressed: configuration.isPressed && self.enabled, raised: lit, tone: Glass.primary)
            .contentShape(.capsule)
            .squash(configuration.isPressed, to: 0.975)
    }
}

struct QuietPill: ButtonStyle {
    var working = false
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(Glass.primary)
            .padding(.horizontal, 20)
            .frame(minHeight: 50)
            .background(Glass.paper, in: .capsule)
            .overlay(Capsule().strokeBorder(Glass.gold.opacity(0.6), lineWidth: 1).allowsHitTesting(false))
            .opacity(self.enabled || self.working ? 1 : 0.4)
            .keyCap(Capsule(), edge: Glass.gold.opacity(0.3), depth: 2, pressed: configuration.isPressed, raised: self.enabled && !self.working)
            .contentShape(.capsule)
            .squash(configuration.isPressed, to: 0.975)
    }
}

struct RoundButton: View {
    let icon: String
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: self.action) {
            PocketGlyph(self.icon, 23)
                .foregroundStyle(self.icon == "sparkles" ? Glass.accent : Glass.ink)
                .frame(width: 46, height: 46)
                .contentShape(.circle)
        }
        .buttonStyle(Face())
        .accessibilityLabel(self.label)
    }

    /// A paper key with a gold rim; the whole circle sinks under the finger.
    private struct Face: ButtonStyle {
        func makeBody(configuration: Configuration) -> some View {
            configuration.label
                .background(Glass.paper, in: .circle)
                .overlay(Circle().strokeBorder(Glass.gold.opacity(0.6), lineWidth: 1).allowsHitTesting(false))
                .keyCap(Circle(), edge: Glass.gold.opacity(0.3), depth: 2, pressed: configuration.isPressed)
                .contentShape(.circle)
                .squash(configuration.isPressed, to: 0.97)
        }
    }
}

/// Settings-style list: one cell, hairlines between the rows.
struct RowDivider: View {
    var body: some View { Rectangle().fill(Glass.line).frame(height: 1).padding(.horizontal, 16) }
}

struct Field: View {
    let label: String
    @Binding var text: String
    var secure = false
    var lines: ClosedRange<Int>?

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: self.lines == nil ? 27 : Glass.Radius.cell, style: .continuous)
        Group {
            if self.secure {
                SecureField(self.label, text: self.$text)
            } else if let lines {
                TextField(self.label, text: self.$text, axis: .vertical).lineLimit(lines)
            } else {
                TextField(self.label, text: self.$text)
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 15)
        .background(shape.fill(Glass.cell))
        .overlay(shape.strokeBorder(Glass.edge, lineWidth: 1))
        .accessibilityLabel(self.label)
    }
}

struct Problem: View {
    let text: String?

    var body: some View {
        if let text { Text(text).font(.subheadline).foregroundStyle(Glass.danger).multilineTextAlignment(.center) }
    }
}

/// Dismisses the active software keyboard from any SwiftUI screen.
@MainActor
func dismissPinkieKeyboard() {
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
}

/// One action at a time, with its failure in words the user can act on.
@MainActor
@Observable
final class Doing {
    private(set) var busy = false
    private(set) var problem: String?
    private(set) var code: String?

    /// A problem belongs to the step it happened on.
    func clear() {
        self.problem = nil
        self.code = nil
    }

    func run(_ work: @escaping @MainActor () async throws -> Void) {
        guard !self.busy else { return }
        self.busy = true
        self.problem = nil
        self.code = nil
        Task {
            do {
                try await work()
            } catch is CancellationError {
            } catch let issue as PinkieProblem {
                self.problem = issue.text
                self.code = issue.code
            } catch {
                self.problem = "没有完成，请再试一次。"
            }
            self.busy = false
        }
    }
}

struct PaneSheet<Content: View>: View {
    let title: String
    @ViewBuilder let content: Content
    @Environment(\.pageTitle) private var page

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if self.title != self.page { Text(self.title).font(.title2.weight(.semibold)).padding(.horizontal, 4) }
            self.content
        }
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(Glass.Radius.sheet)
        .presentationBackground { Rectangle().fill(.ultraThinMaterial).overlay(Glass.float.opacity(0.9)) }
        .foregroundStyle(Glass.ink)
    }
}
