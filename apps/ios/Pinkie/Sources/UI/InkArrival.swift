import SwiftUI

/// Continue the launch image without owning input or delaying the root view.
struct InkArrival: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.colorScheme) private var scheme
    @State private var written = false
    @State private var finished = false

    var body: some View {
        if !self.finished && !self.still {
            ZStack {
                Color("LaunchBackground")
                Image("LaunchInitial")
                    .scaleEffect(self.written ? 0.8 : 1)
                    .opacity(self.written ? 0 : 1)
                    .animation(.easeOut(duration: 0.165), value: self.written)
                Text("Super Pinkie")
                    .font(.custom("CormorantGaramondLight-MediumItalic", fixedSize: 42))
                    .foregroundStyle(self.scheme == .dark
                        ? Color(red: 0.973, green: 0.851, blue: 0.859)
                        : Color(red: 0.463, green: 0.157, blue: 0.251))
                    .offset(y: self.written ? 0 : 7)
                    .opacity(self.written ? 1 : 0)
                    .animation(.easeOut(duration: 0.22).delay(0.14), value: self.written)
                Path { path in
                    path.move(to: CGPoint(x: 0, y: 5))
                    path.addCurve(to: CGPoint(x: 184, y: 5), control1: CGPoint(x: 37, y: 0), control2: CGPoint(x: 147, y: 10))
                }
                .stroke(Color(red: 0.737, green: 0.529, blue: 0.278), lineWidth: 1)
                .frame(width: 184, height: 10)
                .scaleEffect(x: self.written ? 1 : 0, y: 1)
                .offset(y: 33)
                .animation(.easeOut(duration: 0.27).delay(0.19), value: self.written)
            }
            .ignoresSafeArea()
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .transition(.opacity)
            .task {
                self.written = true
                try? await Task.sleep(for: .milliseconds(525))
                guard !Task.isCancelled else { return }
                withAnimation(.easeOut(duration: 0.295)) { self.finished = true }
            }
        }
    }
}
