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

    /// A thread of light along the top edge, in place of a grey outline.
    func topLight(_ shape: some InsettableShape) -> some View {
        self.overlay(
            shape.strokeBorder(LinearGradient(colors: [Glass.light, .clear], startPoint: .top, endPoint: .center), lineWidth: 1)
                .allowsHitTesting(false))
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
