import SwiftUI

// Keep geometry only, never a screenshot of the sign-in form.
@MainActor
final class LetterFlight {
    var from: CGRect?
}

func titleRatio(from: CGFloat, to: CGFloat) -> CGFloat {
    to > 0 ? min(2.85, max(1, from / to)) : 1
}

struct Landing: ViewModifier {
    let letter: LetterFlight
    @State private var distance = CGSize.zero
    @State private var zoom: CGFloat = 1
    @State private var measured = false
    @Environment(\.accessibilityReduceMotion) private var still

    func body(content: Content) -> some View {
        content
            .scaleEffect(self.zoom)
            .offset(self.distance)
            .background {
                GeometryReader { frame in
                    Color.clear.onAppear {
                        guard !self.measured else { return }
                        self.measured = true
                        guard let start = self.letter.from else { return }
                        self.letter.from = nil
                        let end = frame.frame(in: .global)
                        guard !self.still, end.height > 0 else { return }
                        self.distance = CGSize(width: start.midX - end.midX, height: start.midY - end.midY)
                        self.zoom = titleRatio(from: start.height, to: end.height)
                    }
                }
            }
            .task(id: self.measured) {
                guard self.measured else { return }
                try? await Task.sleep(for: .milliseconds(18))
                guard !Task.isCancelled else { return }
                withAnimation(self.still ? nil : .timingCurve(0.43, 0.02, 0.16, 1, duration: 0.66)) {
                    self.zoom = 1
                    self.distance = .zero
                }
            }
    }
}
