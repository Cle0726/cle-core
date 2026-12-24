import SwiftUI

// Pinkie follows the work: thinking beside the wait, the pointer beside what is being written or
// operated, a look at you when it needs a yes, one smile when it is done. Idle, it is not there.

enum Mood: String {
    case think, pointer, ask, done
}

/// Squashes and stretches into each new shape, then breathes (the pointer taps) while it stays.
struct Mascot: View {
    let mood: Mood
    let size: CGFloat
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var breath = false
    @State private var squash = false

    var body: some View {
        ZStack {
            Image("mascot-\(self.mood.rawValue)\(Skin.shared.teal && self.mood == .pointer ? "-teal" : "")").resizable().scaledToFit()
                .id(self.mood)
                .transition(.scale(scale: 0.7).combined(with: .opacity))
        }
        .frame(width: self.size, height: self.size)
        .scaleEffect(x: self.squash ? 1.22 : 1, y: self.squash ? 0.8 : self.breath && self.mood != .pointer ? 0.96 : 1, anchor: .bottom)
        .offset(self.breath && self.mood == .pointer ? CGSize(width: -2, height: -2) : .zero)
        .animation(self.still ? nil : .spring(response: 0.35, dampingFraction: 0.45), value: self.mood)
        .onAppear {
            guard !self.still else { return }
            self.land()
            withAnimation(.easeInOut(duration: self.mood == .pointer ? 0.42 : 0.9).repeatForever(autoreverses: true)) { self.breath = true }
        }
        .onChange(of: self.mood) { if !self.still { self.land() } }
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }

    private func land() {
        self.squash = true
        withAnimation(.spring(response: 0.4, dampingFraction: 0.4)) { self.squash = false }
    }
}

/// A smile for a moment after the work ends, then gone. It floats; nothing moves to make room.
struct DoneMascot: View {
    let working: Bool
    @State private var smiling = false

    var body: some View {
        ZStack {
            if self.smiling { Mascot(mood: .done, size: 40).transition(.scale.combined(with: .opacity)) }
        }
        .animation(.spring(response: 0.35, dampingFraction: 0.6), value: self.smiling)
        .onChange(of: self.working) { old, now in
            self.smiling = old && !now
        }
        .task(id: self.smiling) {
            guard self.smiling else { return }
            try? await Task.sleep(for: .milliseconds(1400))
            self.smiling = false
        }
        .allowsHitTesting(false)
    }
}
