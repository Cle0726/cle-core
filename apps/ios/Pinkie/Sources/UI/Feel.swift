import SwiftUI

// How the app answers a finger, the same as on Android: everything pressable squashes and springs
// back; actions that send the computer to work also get Pinkie's pointer tapping the spot.

// With "Reduce Motion" on, nothing squashes, jumps, shakes or spins: things dim, fade or simply change.

/// A size something would grow or shrink to; itself (1) when the system asks for less motion.
func motionScale(_ wanted: CGFloat, still: Bool) -> CGFloat { still ? 1 : wanted }

/// A distance something would travel; none when the system asks for less motion.
func motionShift(_ wanted: CGFloat, still: Bool) -> CGFloat { still ? 0 : wanted }

/// The newest line is out of sight once this much of the thread is below the screen.
func awayFromLatest(contentHeight: CGFloat, visibleBottom: CGFloat) -> Bool { contentHeight - visibleBottom > 240 }

/// The send button stops the work only while there is work and nothing typed to send.
func showsStop(pendingRuns: Int, nothingToSend: Bool) -> Bool { pendingRuns > 0 && nothingToSend }

extension View {
    /// Squashes while pressed, then springs a little past its size.
    func squash(_ pressed: Bool, to down: CGFloat = 0.946) -> some View {
        self.modifier(Squash(pressed: pressed, down: down))
    }

    /// For a commit (send, agree, take over). Put it before `.disabled`, so a greyed button stays quiet.
    /// [on] switches it off without giving the button a new identity.
    func poke(_ on: Bool = true) -> some View { self.modifier(Poke(on: on)) }

    /// A small head shake when something did not go through.
    func shake(_ problem: String?) -> some View { self.modifier(Shake(problem: problem)) }
}

/// A plain button that squashes and ticks under the finger.
struct Jelly: ButtonStyle {
    var down: CGFloat = 0.946

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .squash(configuration.isPressed, to: self.down)
            .sensoryFeedback(.impact(weight: .light, intensity: 0.9), trigger: configuration.isPressed) { _, pressed in pressed }
    }
}

/// A list row lights up while the finger is on it.
struct RowPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(configuration.isPressed ? Glass.line : .clear)
            // A row that closes its page still has to be felt: tick on the way down.
            .sensoryFeedback(.selection, trigger: configuration.isPressed) { _, pressed in pressed }
    }
}

private struct Squash: ViewModifier {
    let pressed: Bool
    let down: CGFloat
    @Environment(\.accessibilityReduceMotion) private var still

    func body(content: Content) -> some View {
        content
            .scaleEffect(motionScale(self.pressed ? self.down : 1, still: self.still))
            .opacity(self.still && self.pressed ? 0.7 : 1)
            .animation(self.pressed || self.still ? .easeOut(duration: 0.09) : .spring(response: 0.318, dampingFraction: 0.57), value: self.pressed)
    }
}

private struct Poke: ViewModifier {
    let on: Bool
    @State private var spot = CGPoint.zero
    @State private var count = 0

    func body(content: Content) -> some View {
        content
            .simultaneousGesture(SpatialTapGesture().onEnded { tap in
                guard self.on else { return }
                self.spot = tap.location
                self.count += 1
            })
            .overlay(alignment: .topLeading) {
                if self.count > 0 { PokeMark().id(self.count).position(self.spot).allowsHitTesting(false).accessibilityHidden(true) }
            }
            .sensoryFeedback(.impact(weight: .medium), trigger: self.count)
    }
}

/// One ring and the pointer tapping its middle, then gone.
private struct PokeMark: View {
    @State private var played = false
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        PokeFrame(time: self.played ? 1 : 0, still: self.still)
            .onAppear { withAnimation(.linear(duration: 0.55)) { self.played = true } }
    }
}

private struct PokeFrame: View, Animatable {
    var time: Double
    /// Only fades: the ring and the pointer stay where they are.
    var still: Bool

    nonisolated var animatableData: Double {
        get { self.time }
        set { self.time = newValue }
    }

    var body: some View {
        let out = 1 - (1 - self.time) * (1 - self.time)
        let arrived = self.still ? 1 : min(self.time / 0.25, 1)
        ZStack {
            Circle()
                .stroke(Glass.both(0xF4478C, 0xFF5C9E).opacity(1 - self.time), lineWidth: 3)
                .frame(width: 44, height: 44)
                .scaleEffect(motionScale(0.25 + 1.25 * out, still: self.still))
            // The tip sits at the top left of the mark: shift it onto the middle.
            PointerMark()
                .frame(width: 20, height: 28)
                .offset(x: 9 + (1 - arrived) * 14, y: 13 + (1 - arrived) * 14)
                .opacity(self.time < 0.7 ? arrived : max(0, (1 - self.time) / 0.3))
        }
        .frame(width: 44, height: 44)
    }
}

private struct Shake: ViewModifier {
    let problem: String?
    @State private var count = 0
    @Environment(\.accessibilityReduceMotion) private var still

    func body(content: Content) -> some View {
        content
            .keyframeAnimator(initialValue: 0.0, trigger: self.count) { view, shift in
                view.offset(x: motionShift(shift, still: self.still))
            } keyframes: { _ in
                KeyframeTrack(\.self) {
                    LinearKeyframe(-9, duration: 0.08)
                    LinearKeyframe(8, duration: 0.09)
                    LinearKeyframe(-5, duration: 0.08)
                    LinearKeyframe(3, duration: 0.08)
                    LinearKeyframe(0, duration: 0.09)
                }
            }
            .onChange(of: self.problem) { _, now in
                if now != nil { self.count += 1 }
            }
            .sensoryFeedback(.error, trigger: self.count)
    }
}

/// The words, the spinner or the tick in the same place.
struct PillFace: View {
    let text: String
    var busy = false
    var done = false
    @Environment(\.accessibilityReduceMotion) private var still

    private var comes: AnyTransition { self.still ? .opacity : .scale.combined(with: .opacity) }
    private var how: Animation { self.still ? .easeOut(duration: 0.2) : .spring(response: 0.3, dampingFraction: 0.6) }

    var body: some View {
        ZStack {
            // Kept for the width, and for screen readers while the spinner shows.
            Text(self.text).opacity(self.busy || self.done ? 0.001 : 1)
            if self.done {
                PocketGlyph("checkmark", 22).font(.headline.weight(.bold)).transition(self.comes).accessibilityHidden(true)
            } else if self.busy {
                ProgressView().tint(Glass.accent).transition(self.comes)
            }
        }
        .animation(self.how, value: self.busy)
        .animation(self.how, value: self.done)
    }
}
