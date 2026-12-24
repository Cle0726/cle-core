import SwiftUI

/// Shared look of Pinkie on phone and computer; values come from the glass spec used by both.
enum Glass {
    static let ink = both(0x1D181B, 0xF8EFF4)
    static let inkSoft = both(0x564851, 0xCBB9C4)
    static let paper = both(0xFFFFFF, 0x15101C)
    static let accent = both(0xCF3A7B, 0xFF93C0)
    static let cell = both(0xFFFFFF, 0xFFFFFF, 0.36, 0.09)
    static let mine = both(0xF49EC2, 0x8D3462, 0.46, 0.50)
    static let pane = both(0xFFFFFF, 0x2A1F2D, 0.28, 0.34)
    static let edge = both(0xFFFFFF, 0xFFFFFF, 0.78, 0.18)
    static let good = both(0x2BA55D, 0x4CD080)

    static let rimLight = both(0xFFFFFF, 0xFFFFFF, 0.94, 0.34)
    static let rimMid = both(0xFFFFFF, 0xFFFFFF, 0.32, 0.09)
    static let rimDark = both(0xC98BA8, 0xE7A2C7, 0.38, 0.18)
    static let sheenTop = both(0xFFFFFF, 0xFFFFFF, 0.36, 0.14)
    static let sheenBottom = both(0xFFFFFF, 0xFFFFFF, 0.08, 0.03)
    static let shadow = both(0x6B2848, 0x000000, 0.20, 0.48)

    static var rim: LinearGradient {
        LinearGradient(
            stops: [
                .init(color: self.rimLight, location: 0),
                .init(color: self.rimMid, location: 0.45),
                .init(color: self.rimDark, location: 1),
            ],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }

    static var sheen: LinearGradient {
        LinearGradient(colors: [self.sheenTop, .clear, self.sheenBottom], startPoint: .top, endPoint: .bottom)
    }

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
            let wide = max(size.width, size.height)
            LinearGradient(colors: [Glass.both(0xF9D7E7, 0x231222), Glass.both(0xF6EAF3, 0x15101C), Glass.both(0xECE6FB, 0x101322)], startPoint: .top, endPoint: .bottom)
                .overlay {
                    Self.glow(Glass.both(0xF38DB8, 0xA63670, 0.72, 0.58), radius: wide * 0.55).position(x: size.width * 0.12, y: size.height * 0.08)
                    Self.glow(Glass.both(0xB59CF6, 0x4E3FA3, 0.66, 0.56), radius: wide * 0.58).position(x: size.width * 0.92, y: size.height * 0.42)
                    Self.glow(Glass.both(0xFCBA9E, 0x83305D, 0.56, 0.46), radius: wide * 0.54).position(x: size.width * 0.14, y: size.height * 0.80)
                    Self.glow(Glass.both(0xEBA0D5, 0x2E4D88, 0.52, 0.46), radius: wide * 0.50).position(x: size.width * 0.86, y: size.height * 0.90)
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
            self.glassEffect(.regular.tint(Glass.pane), in: shape)
        } else {
            self.background(shape.fill(.ultraThinMaterial).overlay(shape.fill(Glass.pane)).overlay(shape.fill(Glass.sheen)))
                .overlay(shape.strokeBorder(Glass.rim, lineWidth: 1))
                .shadow(color: Glass.shadow, radius: 18, y: 8)
        }
    }

    func cell() -> some View {
        let shape = RoundedRectangle(cornerRadius: Glass.Radius.cell, style: .continuous)
        return self.background(shape.fill(Glass.cell).overlay(shape.fill(Glass.sheen).opacity(0.55)))
            .overlay(shape.strokeBorder(Glass.rim, lineWidth: 1))
    }
}

struct MainPill: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(Glass.paper)
            .padding(.horizontal, 20)
            .frame(minHeight: 50)
            .background(Glass.ink, in: .capsule)
            .opacity(self.enabled ? (configuration.isPressed ? 0.75 : 1) : 0.35)
    }
}

struct QuietPill: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(Glass.ink)
            .padding(.horizontal, 20)
            .frame(minHeight: 50)
            .background(Glass.cell, in: .capsule)
            .overlay(Capsule().strokeBorder(Glass.rim, lineWidth: 1))
            .opacity(self.enabled ? (configuration.isPressed ? 0.6 : 1) : 0.4)
    }
}

struct RoundButton: View {
    let icon: String
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: self.action) {
            Image(systemName: self.icon).font(.system(size: 18, weight: .semibold)).frame(width: 46, height: 46).contentShape(.circle)
        }
        .buttonStyle(.plain)
        .glass(.circle)
        .accessibilityLabel(self.label)
    }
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
        .overlay(shape.strokeBorder(Glass.rim, lineWidth: 1))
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
        .presentationBackground { Rectangle().fill(.ultraThinMaterial).overlay(Glass.pane).overlay(Glass.sheen) }
        .foregroundStyle(Glass.ink)
    }
}
