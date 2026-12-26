import SwiftUI

/// Small enough to sit beside a single line. Appears once; never runs a permanent animation.
struct HandoffMark: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var landed = false

    var body: some View {
        Image("pinkie_curl")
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
