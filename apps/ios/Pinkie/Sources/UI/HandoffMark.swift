import SwiftUI

/// Small enough to sit beside a single line. Appears once; never runs a permanent animation.
struct HandoffMark: View {
    let pointer: Bool
    var done = false
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var landed = false

    var body: some View {
        Image(self.pointer ? "pinkie_curl" : (self.done ? "pinkie_wink" : "pinkie_peek"))
            .resizable()
            .scaledToFit()
        .shadow(color: Glass.shadow, radius: 4, y: 2)
        .rotation3DEffect(.degrees(self.landed || self.still ? 0 : -35), axis: (x: 0, y: 1, z: 0))
        .scaleEffect(self.landed || self.still ? 1 : 0.65)
        .onAppear { withAnimation(self.still ? nil : .spring(response: 0.35, dampingFraction: 0.72)) { self.landed = true } }
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}
