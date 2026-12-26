import SwiftUI

/// Shared look of Pinkie on phone and computer. The colour sets themselves are in Skin.swift.
enum Glass {
    static let ink = both(0x2A1C24, 0xF3F2F7)
    static let inkSoft = both(0x62555D, 0xABAABB)
    /// The ground, top to bottom.
    static var sky: [Color] { Wardrobe.shared.palette.sky.map { both($0) } }
    static var accent: Color { both(Wardrobe.shared.palette.accent) }
    static var cell: Color { both(Wardrobe.shared.palette.cell) }
    static var fill: Color { both(Wardrobe.shared.palette.fill) }
    static var mine: Color { both(Wardrobe.shared.palette.mine) }
    static var onMine: Color { both(Wardrobe.shared.palette.onMine) }
    static var primary: Color { both(Wardrobe.shared.palette.primary) }
    static let onPrimary = both(0xFFFFFF, 0x1B1830)
    static var picked: Color { accent.opacity(0.16) }
    static var pane: Color { both(Wardrobe.shared.palette.pane, 0.72) }
    static let edge = both(0x4A1F36, 0xE6ECFF, 0.08, 0.10)
    static let good = both(0x1F6B47, 0x6FCB98)
    static let danger = both(0xA3211A, 0xFF8A80)
    static let shadow = both(0x5A2A42, 0x000000, 0.12, 0.50)
    static let line = both(0x4A1F36, 0xE6ECFF, 0.08, 0.08)

    enum Radius {
        static let sheet: CGFloat = 32
        static let card: CGFloat = 26
        static let cell: CGFloat = 18
    }

    static func both(_ pair: Palette.Pair, _ alpha: CGFloat = 1) -> Color { both(pair.0, pair.1, alpha, alpha) }

    static func both(_ day: UInt32, _ night: UInt32, _ dayAlpha: CGFloat = 1, _ nightAlpha: CGFloat = 1) -> Color {
        Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? Self.make(night, nightAlpha) : Self.make(day, dayAlpha) })
    }

    private static func make(_ hex: UInt32, _ alpha: CGFloat) -> UIColor {
        UIColor(red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: alpha)
    }
}

struct Backdrop: View {
    var body: some View {
        LinearGradient(stops: [.init(color: Glass.sky[0], location: 0), .init(color: Glass.sky[1], location: 0.55), .init(color: Glass.sky[2], location: 1)], startPoint: .top, endPoint: .bottom)
            .ignoresSafeArea()
            .accessibilityHidden(true)
    }
}

extension View {
    /// Frosted glass for things that float over content. The system's own glass where it exists.
    @ViewBuilder
    func glass(_ shape: some InsettableShape) -> some View {
        if #available(iOS 26, *) {
            self.glassEffect(.regular.tint(Glass.pane), in: shape)
        } else {
            self.background(shape.fill(.ultraThinMaterial).overlay(shape.fill(Glass.pane)))
                .overlay(shape.strokeBorder(Glass.edge, lineWidth: 1))
                .shadow(color: Glass.shadow, radius: 18, y: 8)
        }
    }

    func cell() -> some View {
        let shape = RoundedRectangle(cornerRadius: Glass.Radius.cell, style: .continuous)
        return self.background(shape.fill(Glass.cell))
            .overlay(shape.strokeBorder(Glass.edge, lineWidth: 1))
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

struct MainPill: ButtonStyle {
    /// Busy or done: disabled, but the button keeps its full colour so the spinner reads as progress.
    var working = false
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(Glass.onPrimary)
            .padding(.horizontal, 20)
            .frame(minHeight: 50)
            .background(Glass.primary, in: .capsule)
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
            .overlay(Capsule().strokeBorder(Glass.edge, lineWidth: 1))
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
