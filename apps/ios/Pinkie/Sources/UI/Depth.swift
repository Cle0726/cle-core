import SwiftUI

// Depth for the whole app: what floats casts two soft shadows and catches a thread of light on top.
// No outlines, and no page invents its own.

/// How far a surface stands off the page.
enum Lift {
    case pressed, resting, raised

    /// Blur of the close, faint shadow that draws the edge.
    var near: CGFloat {
        switch self {
        case .pressed: 1
        case .resting: 2
        case .raised: 3
        }
    }

    /// Blur of the wide, soft one that carries the height, and how far down it falls.
    var far: CGFloat {
        switch self {
        case .pressed: 8
        case .resting: 17
        case .raised: 26
        }
    }
    var drop: CGFloat {
        switch self {
        case .pressed: 3
        case .resting: 8
        case .raised: 12
        }
    }
    var weight: Double {
        switch self {
        case .pressed: 0.85
        case .resting: 1
        case .raised: 1.3
        }
    }
}

extension View {
    /// The two shadows of a level. Put it on the filled shape itself.
    func lift(_ level: Lift = .resting, tone: Color? = nil) -> some View { self.modifier(Lifted(level: level, tone: tone)) }

    /// Set into its surface rather than lying on it: shade under the top lip, light on the bottom one.
    func well(_ shape: some InsettableShape) -> some View {
        self.overlay(
            shape.strokeBorder(
                LinearGradient(stops: [.init(color: Glass.wellShade, location: 0), .init(color: .clear, location: 0.45), .init(color: Glass.wellLip, location: 1)], startPoint: .top, endPoint: .bottom),
                lineWidth: 1)
                .allowsHitTesting(false))
    }

    /// A key with a body. The face stands `depth` above its edge; a finger pushes it down into it, and
    /// letting go springs it back. Every press ticks.
    func keyCap(_ shape: some Shape, edge: Color, depth: CGFloat = 4, pressed: Bool, raised: Bool = true, tone: Color? = nil) -> some View {
        self.modifier(KeyCap(shape: shape, edge: edge, depth: depth, pressed: pressed, raised: raised, tone: tone))
    }

    /// A thread of light along the top edge, in place of a grey outline.
    func topLight(_ shape: some InsettableShape) -> some View {
        self.overlay(
            shape.strokeBorder(LinearGradient(colors: [Glass.light, .clear], startPoint: .top, endPoint: .center), lineWidth: 1)
                .allowsHitTesting(false))
    }
}

private struct KeyCap<Face: Shape>: ViewModifier {
    let shape: Face
    let edge: Color
    let depth: CGFloat
    let pressed: Bool
    let raised: Bool
    let tone: Color?
    @Environment(\.accessibilityReduceMotion) private var still

    func body(content: Content) -> some View {
        content
            .offset(y: self.raised && self.pressed ? self.depth : 0)
            .background {
                if self.raised {
                    self.shape.fill(self.edge).lift(self.pressed ? .pressed : .resting, tone: self.tone).offset(y: self.depth)
                        .allowsHitTesting(false)
                }
            }
            .animation(self.still ? nil : (self.pressed ? .easeOut(duration: 0.06) : .spring(response: 0.25, dampingFraction: 0.42)), value: self.pressed)
            .sensoryFeedback(.impact(weight: .light, intensity: 0.7), trigger: self.pressed) { _, now in now }
    }
}

private struct Lifted: ViewModifier {
    let level: Lift
    let tone: Color?
    @Environment(\.colorScheme) private var scheme
    @AppStorage("pinkie.light") private var light = LensLight.folio

    func body(content: Content) -> some View {
        let dark = self.scheme == .dark
        // A darkened version of the ground it lies on, never plain black by day.
        let shade = self.tone ?? (dark ? Color.black : (self.light.sky.last ?? .black).mix(with: .black, by: 0.62))
        content
            .shadow(color: shade.opacity((dark ? 0.30 : 0.07) * self.level.weight), radius: self.level.near, y: 1)
            .shadow(color: shade.opacity((dark ? 0.38 : 0.12) * self.level.weight), radius: self.level.far, y: self.level.drop)
    }
}
