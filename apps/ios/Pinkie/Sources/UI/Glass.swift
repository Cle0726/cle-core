import SwiftUI
import UIKit

/// Neutral surfaces: accent and sky change together, while reading contrast stays stable.
enum Glass {
    static let ink = both(0x2C2729, 0xF2F5FC)
    static let inkSoft = both(0x61585A, 0xBCC8DA)
    static let base = both(0xEDF1FA, 0x121923)
    static let accent = both(0x822744, 0xA3CEFF)
    /// A shade under a floating surface, so a card inside a card needs no outline.
    static let cell = both(0xF5F3F4, 0x1F2836)
    static let fill = both(0xEAE7EA, 0x354256)
    /// A surface that floats: nearly solid, told apart by its shadow.
    static let float = both(0xFEFDFD, 0x2A3446)
    static let light = both(0xFFFFFF, 0xFFFFFF, 0.95, 0.12)
    static let onMine = Color.white
    static let primary = both(0x742741, 0xF2F5FC)
    static let onPrimary = both(0xFFFFFF, 0x142237)
    static let picked = both(0x822744, 0xA3CEFF, 0.12, 0.14)
    static let pane = both(0xFFFFFF, 0x222D3D, 0.49, 0.67)
    static let edge = both(0x26354E, 0xFFFFFF, 0.10, 0.13)
    static let good = both(0x167856, 0x70DFAC)
    static let danger = both(0xA3211A, 0xFF8A80)
    static let shadow = both(0x24345B, 0x000000, 0.11, 0.44)
    static let line = both(0x26354E, 0xFFFFFF, 0.10, 0.10)

    /// Four corners, and the capsule. Outer corner = inner corner + the space between them.
    enum Radius {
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

    private static func make(_ hex: UInt32, _ alpha: CGFloat) -> UIColor {
        UIColor(red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: alpha)
    }
}

struct Backdrop: View {
    @Environment(\.colorScheme) private var scheme
    @AppStorage("pinkie.light") private var light = LensLight.folio

    var body: some View {
        LinearGradient(colors: self.light.sky, startPoint: .top, endPoint: .bottom)
            .overlay {
                Image(self.light.artwork)
                    .resizable()
                    .overlay {
                        GeometryReader { box in
                            if let charm = self.light.charm {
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
                    .opacity(self.scheme == .dark ? 0.105 : 1.0)
                    .id(self.light)
                    .transition(.opacity)
                    .allowsHitTesting(false)
            }
            .animation(.easeInOut(duration: 0.32), value: self.light)
            .ignoresSafeArea()
            .accessibilityHidden(true)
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
        configuration.label
            .font(.headline)
            .foregroundStyle(Glass.onPrimary)
            .padding(.horizontal, 20)
            .frame(minHeight: 50)
            .background {
                Capsule().fill(Glass.primary)
                    .overlay(Capsule().fill(LinearGradient(colors: [.white.opacity(0.16), .clear, .black.opacity(0.08)], startPoint: .top, endPoint: .bottom)))
                    .lift(configuration.isPressed ? .pressed : .resting, tone: self.enabled ? Glass.primary : .clear)
            }
            .overlay(alignment: .trailing) {
                if self.forward && !self.working {
                    PocketGlyph("chevron.right", 16).foregroundStyle(Glass.onPrimary)
                        .padding(.trailing, 22).accessibilityHidden(true).allowsHitTesting(false)
                }
            }
            .modifier(PressLight(pressed: configuration.isPressed && self.enabled))
            .opacity(self.enabled || self.working ? 1 : 0.35)
            .squash(configuration.isPressed)
    }
}

struct QuietPill: ButtonStyle {
    var working = false
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(Glass.ink)
            .padding(.horizontal, 20)
            .frame(minHeight: 50)
            .background(Glass.fill, in: .capsule)
            .opacity(self.enabled || self.working ? 1 : 0.4)
            .squash(configuration.isPressed)
    }
}

struct RoundButton: View {
    let icon: String
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: self.action) {
            // The glass is part of the label, so the whole circle squashes.
            PocketGlyph(self.icon, 23)
                .foregroundStyle(self.icon == "sparkles" ? Glass.accent : Glass.ink)
                .frame(width: 46, height: 46).contentShape(.circle).glass(.circle, responsive: true)
        }
        .buttonStyle(Jelly(down: 0.91))
        .accessibilityLabel(self.label)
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

/// One action at a time, with its failure in words the user can act on.
@MainActor
@Observable
final class Doing {
    private(set) var busy = false
    private(set) var problem: String?

    /// A problem belongs to the step it happened on.
    func clear() { self.problem = nil }

    func run(_ work: @escaping @MainActor () async throws -> Void) {
        guard !self.busy else { return }
        self.busy = true
        self.problem = nil
        Task {
            do { try await work() } catch is CancellationError {} catch { self.problem = (error as? PinkieProblem)?.text ?? "没有完成，请再试一次。" }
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
