import SwiftUI

/// Shared look of Pinkie on phone and computer; values come from the glass spec used by both.
enum Glass {
    static var ink: Color { Skin.shared.teal ? both(0x142224, 0xEDF6F6) : both(0x1D181B, 0xF6EDF1) }
    static var inkSoft: Color { Skin.shared.teal ? both(0x4C7478, 0xA9BCBD) : both(0x6A5C64, 0xBBA9B2) }
    static let paper = both(0xFFFFFF, 0x1D181B)
    static var accent: Color { Skin.shared.teal ? both(0x3F8F92, 0x5CC6C4) : both(0xCF3A7B, 0xFF93C0) }
    static let cell = both(0xFFFFFF, 0xFFFFFF, 0.72, 0.08)
    static var mine: Color { Skin.shared.teal ? both(0xC4E7E5, 0x24575A, 0.8, 0.8) : both(0xF9C6D9, 0x6B2F4C, 0.8, 0.8) }
    static var pane: Color { Skin.shared.teal ? both(0xFFFFFF, 0x222B2C, 0.58, 0.62) : both(0xFFFFFF, 0x2B2329, 0.58, 0.62) }
    static let edge = both(0xFFFFFF, 0xFFFFFF, 0.7, 0.12)
    static var line: Color { Skin.shared.teal ? both(0x142224, 0xFFFFFF, 0.08, 0.1) : both(0x1D181B, 0xFFFFFF, 0.08, 0.1) }
    static let good = both(0x2BA55D, 0x4CD080)

    enum Radius {
        static let sheet: CGFloat = 32
        static let card: CGFloat = 26
        static let cell: CGFloat = 18
    }

    static func both(_ day: UInt32, _ night: UInt32, _ dayAlpha: CGFloat = 1, _ nightAlpha: CGFloat = 1) -> Color {
        Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? Self.make(night, nightAlpha) : Self.make(day, dayAlpha) })
    }

    private static func make(_ hex: UInt32, _ alpha: CGFloat) -> UIColor {
        UIColor(red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: alpha)
    }
}

struct Backdrop: View {
    var body: some View {
        GeometryReader { space in
            let size = space.size
            LinearGradient(colors: [Skin.pick((0xFBDDE8, 0x2A1822), (0xDCF0EF, 0x14282A)), Skin.pick((0xFCEFF2, 0x1B141A), (0xEFF7F6, 0x121C1E)), Skin.pick((0xF4EEF8, 0x17151F), (0xEEF3F8, 0x141A1F))], startPoint: .top, endPoint: .bottom)
                .overlay {
                    Self.glow(Skin.pick((0xF6B9D0, 0x5A2840), (0xB9E2E0, 0x1F4A4C)), radius: size.width * 0.85).position(x: 0, y: size.height * 0.06)
                    Self.glow(Skin.pick((0xD8CDF4, 0x352E55), (0xCDE0F4, 0x23384C)), radius: size.width * 0.9).position(x: size.width, y: size.height * 0.5)
                }
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }

    private static func glow(_ color: Color, radius: CGFloat) -> some View {
        RadialGradient(colors: [color, color.opacity(0)], center: .center, startRadius: 0, endRadius: radius)
            .frame(width: radius * 2, height: radius * 2)
    }
}

extension View {
    /// Frosted glass for things that float over content. The system's own glass where it exists.
    @ViewBuilder
    func glass(_ shape: some InsettableShape) -> some View {
        if #available(iOS 26, *) {
            self.glassEffect(.regular.tint(Glass.pane.opacity(0.5)), in: shape)
        } else {
            self.background(shape.fill(.ultraThinMaterial).overlay(shape.fill(Glass.pane)))
                .overlay(shape.strokeBorder(Glass.edge, lineWidth: 1))
                .shadow(color: .black.opacity(0.08), radius: 16, y: 6)
        }
    }

    func cell() -> some View { self.background(Glass.cell, in: .rect(cornerRadius: Glass.Radius.cell, style: .continuous)) }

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

struct MainPill: ButtonStyle {
    /// Busy or done: disabled, but the button keeps its full colour so the spinner reads as progress.
    var working = false
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(Glass.paper)
            .padding(.horizontal, 20)
            .frame(minHeight: 50)
            .background(Glass.ink, in: .capsule)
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
            .background(Glass.cell, in: .capsule)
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
            Image(systemName: self.icon).font(.system(size: 18, weight: .semibold)).frame(width: 46, height: 46).contentShape(.circle).glass(.circle)
        }
        .buttonStyle(Jelly(down: 0.86))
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
        .background(Glass.cell, in: .rect(cornerRadius: self.lines == nil ? 27 : Glass.Radius.cell, style: .continuous))
        .accessibilityLabel(self.label)
    }
}

struct Problem: View {
    let text: String?

    var body: some View {
        if let text { Text(text).font(.subheadline).foregroundStyle(Glass.accent).multilineTextAlignment(.center) }
    }
}

struct Avatar: View {
    var size: CGFloat

    var body: some View { Image("Avatar").resizable().scaledToFill().frame(width: self.size, height: self.size).clipShape(.circle).accessibilityHidden(true) }
}

/// One action at a time, with its failure in words the user can act on.
@MainActor
@Observable
final class Doing {
    private(set) var busy = false
    private(set) var problem: String?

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

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(self.title).font(.title2.weight(.semibold)).padding(.horizontal, 4)
            self.content
        }
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(Glass.Radius.sheet)
        .presentationBackground { Rectangle().fill(.ultraThinMaterial).overlay(Glass.pane) }
        .foregroundStyle(Glass.ink)
    }
}
