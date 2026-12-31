import SwiftUI

/// The system plate already contains the entire Super Pinkie signature. Keep it still
/// while the sky comes through the paper and one point of light follows the gold thread.
struct InkArrival: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var playing = false
    @State private var finished = false

    var body: some View {
        if !self.finished {
            ZStack {
                Color("LaunchBackground")
                AirMail()
                    .opacity(self.playing ? 1 : 0)
                    .animation(.linear(duration: 0.24), value: self.playing)
                Image("LaunchInitial")
                    .resizable()
                    .scaledToFit()
                    .overlay { ArrivalThread(phase: self.playing ? 1 : 0) }
                    .frame(maxWidth: 288, maxHeight: 288)
            }
            .ignoresSafeArea()
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .transition(.opacity)
            .task(id: self.still) {
                guard !self.still else {
                    self.finished = true
                    return
                }
                withAnimation(.linear(duration: 0.67).delay(0.24)) { self.playing = true }
                try? await Task.sleep(for: .milliseconds(910))
                guard !Task.isCancelled else { return }
                withAnimation(.linear(duration: 0.245)) { self.finished = true }
            }
        }
    }
}

private struct ArrivalThread: View, Animatable {
    var phase: CGFloat
    nonisolated var animatableData: CGFloat {
        get { self.phase }
        set { self.phase = newValue }
    }

    private static let ribbon = Path { path in
        path.move(to: CGPoint(x: 71, y: 173))
        path.addCurve(to: CGPoint(x: 144, y: 172), control1: CGPoint(x: 93, y: 167), control2: CGPoint(x: 124, y: 178))
        path.addCurve(to: CGPoint(x: 144, y: 172), control1: CGPoint(x: 157, y: 165), control2: CGPoint(x: 155, y: 179))
        path.addCurve(to: CGPoint(x: 144, y: 172), control1: CGPoint(x: 133, y: 165), control2: CGPoint(x: 131, y: 179))
        path.addCurve(to: CGPoint(x: 217, y: 171), control1: CGPoint(x: 164, y: 166), control2: CGPoint(x: 195, y: 177))
    }

    private static let star = Path { path in
        path.move(to: CGPoint(x: 0, y: -8))
        path.addQuadCurve(to: CGPoint(x: 5, y: 0), control: CGPoint(x: 0.7, y: -0.8))
        path.addQuadCurve(to: CGPoint(x: 0, y: 8), control: CGPoint(x: 0.7, y: 0.8))
        path.addQuadCurve(to: CGPoint(x: -5, y: 0), control: CGPoint(x: -0.7, y: 0.8))
        path.addQuadCurve(to: CGPoint(x: 0, y: -8), control: CGPoint(x: -0.7, y: -0.8))
    }

    var body: some View {
        Canvas { context, size in
            guard self.phase > 0, self.phase < 1 else { return }
            let trail = Self.ribbon.trimmedPath(from: max(0, self.phase - 0.15), to: self.phase)
            guard let head = trail.currentPoint else { return }
            let unit = min(size.width, size.height) / 288
            context.translateBy(x: size.width / 2 - 144 * unit, y: size.height / 2 - 144 * unit)
            context.scaleBy(x: unit, y: unit)
            context.opacity = min(1, Double(min(self.phase, 1 - self.phase)) * 7)
            context.stroke(trail, with: .color(Color(red: 1, green: 0.8, blue: 0.4)), lineWidth: 1.4)
            context.translateBy(x: head.x, y: head.y)
            let glow = Gradient(colors: [Color(red: 1, green: 0.98, blue: 0.84), .clear])
            context.fill(Path(ellipseIn: CGRect(x: -16, y: -16, width: 32, height: 32)),
                         with: .radialGradient(glow, center: .zero, startRadius: 0, endRadius: 16))
            context.fill(Self.star, with: .color(Color(red: 0.83, green: 0.51, blue: 0.19)))
            context.fill(Path(ellipseIn: CGRect(x: -1.2, y: -1.2, width: 2.4, height: 2.4)), with: .color(.white))
        }
    }
}
