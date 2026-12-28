import CoreGraphics

/// How one signature picture gives way to the next. The pen never leaves the paper empty:
/// the old picture stays whole until the new one has been drawing for a moment, then drains
/// while the new one goes on. A change in the middle of a change carries on from the frame
/// that is on screen. The same numbers are in the Android app. Times are milliseconds.
enum InkStage {
    /// A picture must have been drawing this long before the ones under it start to leave.
    static let holdMs: CGFloat = 160
    static let fadeMs: CGFloat = 360
    /// A picture that takes over starts its pen this far along, reached within `catchMs`.
    static let leadMs: CGFloat = 420
    static let catchMs: CGFloat = 300

    struct Layer: Equatable, Identifiable {
        let id: Int
        let state: InkState
        let born: CGFloat
        var retired: CGFloat?
        var lead: CGFloat = 0
    }

    private static func smooth(_ t: CGFloat) -> CGFloat {
        let x = min(1, max(0, t))
        return x * x * (3 - 2 * x)
    }

    /// How far into its drawing a layer is.
    static func time(_ layer: Layer, at now: CGFloat) -> CGFloat {
        let age = max(0, now - layer.born)
        return age + layer.lead * self.smooth(age / self.catchMs)
    }

    /// A layer leaves once a later one has lasted long enough to be seen.
    static func opacity(_ layers: [Layer], _ index: Int, at now: CGFloat) -> CGFloat {
        for next in layers.dropFirst(index + 1) where (next.retired ?? now) - next.born >= self.holdMs {
            return 1 - self.smooth((now - next.born - self.holdMs) / self.fadeMs)
        }
        return 1
    }

    static func prune(_ layers: [Layer], at now: CGFloat) -> [Layer] {
        layers.indices.filter { self.opacity(layers, $0, at: now) > 0 }.map { layers[$0] }
    }

    static func arrive(_ layers: [Layer], _ state: InkState, at now: CGFloat) -> [Layer] {
        guard let top = layers.last, top.state != state else { return layers }
        let retired = layers.map { layer in
            var layer = layer
            if layer.retired == nil { layer.retired = now }
            return layer
        }
        return self.prune(retired + [Layer(id: top.id + 1, state: state, born: now, lead: self.leadMs)], at: now)
    }
}
