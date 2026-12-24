import SwiftUI

// How the app answers a finger, the same as on Android: everything pressable squashes and springs
// back; actions that send the computer to work also get Pinkie's pointer tapping the spot.

extension View {
    /// Squashes while pressed, then springs a little past its size.
    func squash(_ pressed: Bool, to down: CGFloat = 0.93) -> some View {
        self.scaleEffect(pressed ? down : 1)
            .animation(pressed ? .easeOut(duration: 0.09) : .spring(response: 0.34, dampingFraction: 0.42), value: pressed)
    }

    /// For a commit (send, agree, take over). Put it before `.disabled`, so a greyed button stays quiet.
    /// [on] switches it off without giving the button a new identity.
    func poke(_ on: Bool = true) -> some View { self.modifier(Poke(on: on)) }

    /// A small head shake when something did not go through.
    func shake(_ problem: String?) -> some View { self.modifier(Shake(problem: problem)) }
}

/// A plain button that squashes and ticks under the finger.
struct Jelly: ButtonStyle {
    var down: CGFloat = 0.93

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .squash(configuration.isPressed, to: self.down)
            .sensoryFeedback(.impact(flexibility: .soft, intensity: 0.6), trigger: configuration.isPressed) { _, pressed in pressed }
    }
}

/// A list row lights up while the finger is on it.
struct RowPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.background(configuration.isPressed ? Glass.line : .clear)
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

    var body: some View {
        PokeFrame(time: self.played ? 1 : 0)
            .onAppear { withAnimation(.linear(duration: 0.55)) { self.played = true } }
    }
}

private struct PokeFrame: View, Animatable {
    var time: Double

    nonisolated var animatableData: Double {
        get { self.time }
        set { self.time = newValue }
    }

    var body: some View {
        let out = 1 - (1 - self.time) * (1 - self.time)
        let arrived = min(self.time / 0.25, 1)
        ZStack {
            Circle()
                .stroke(Skin.pick((0xF4478C, 0xFF5C9E), (0x3F9FA2, 0x5CC6C4)).opacity(1 - self.time), lineWidth: 3)
                .frame(width: 44, height: 44)
                .scaleEffect(0.25 + 1.25 * out)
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

    func body(content: Content) -> some View {
        content
            .keyframeAnimator(initialValue: 0.0, trigger: self.count) { view, shift in
                view.offset(x: shift)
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

    var body: some View {
        ZStack {
            // Kept for the width, and for screen readers while the spinner shows.
            Text(self.text).opacity(self.busy || self.done ? 0.001 : 1)
            if self.done {
                Image(systemName: "checkmark").font(.headline.weight(.bold)).transition(.scale.combined(with: .opacity)).accessibilityHidden(true)
            } else if self.busy {
                ProgressView().tint(Glass.accent).transition(.scale.combined(with: .opacity))
            }
        }
        .animation(.spring(response: 0.3, dampingFraction: 0.6), value: self.busy)
        .animation(.spring(response: 0.3, dampingFraction: 0.6), value: self.done)
    }
}
