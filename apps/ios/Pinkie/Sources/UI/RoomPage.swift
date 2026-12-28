import SwiftUI

/// A side chat is a page over the main one: it comes in from the right and leaves under the finger.
/// A pull can be caught again while the page is still on its way. `room` is nil on the main chat.
struct RoomPage<Content: View>: View {
    let room: String?
    let onBack: () -> Void
    @ViewBuilder let content: Content
    /// How far the page is off to the right, in points.
    @State private var away: CGFloat = 0
    @State private var width: CGFloat = 1
    /// Where the page stood when the finger caught it.
    @State private var caught: CGFloat?
    @State private var passed = 0
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        ZStack {
            // Under a pulled page: the main chat is where it goes back to.
            Text("主对话")
                .font(.headline)
                .foregroundStyle(Glass.inkSoft)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .opacity(self.away > 0 ? 1 : 0)
                .accessibilityHidden(true)
            self.content.offset(x: self.away)
        }
        .overlay(alignment: .leading) {
            if self.room != nil {
                Color.clear
                    .frame(width: 28)
                    .contentShape(.rect)
                    .padding(.vertical, 90)
                    .gesture(self.pull)
                    .accessibilityHidden(true)
            }
        }
        .onGeometryChange(for: CGFloat.self) { max($0.size.width, 1) } action: { self.width = $0 }
        .sensoryFeedback(.impact(weight: .light), trigger: self.passed)
        .onChange(of: self.room) { _, room in
            guard !self.still else {
                self.away = 0
                return
            }
            // In from the right; the way back to the main chat comes from a little to the left.
            var instant = Transaction()
            instant.disablesAnimations = true
            withTransaction(instant) { self.away = room == nil ? -self.width * 0.24 : self.width }
            Task { @MainActor in
                withAnimation(Motion.travel) { self.away = 0 }
            }
        }
    }

    private var pull: some Gesture {
        DragGesture(minimumDistance: 8, coordinateSpace: .global)
            .onChanged { value in
                let base = self.caught ?? self.away
                if self.caught == nil { self.caught = base }
                self.away = min(self.width, max(0, base + value.translation.width))
            }
            .onEnded { value in
                let base = self.caught ?? 0
                self.caught = nil
                if base + value.predictedEndTranslation.width > self.width * 0.45 {
                    self.passed += 1
                    if self.still {
                        self.onBack()
                    } else {
                        withAnimation(Motion.travel, completionCriteria: .logicallyComplete) { self.away = self.width } completion: {
                            // Caught again before it was gone: it stays.
                            if self.caught == nil, self.away >= self.width { self.onBack() }
                        }
                    }
                } else {
                    withAnimation(self.still ? nil : Motion.travel) { self.away = 0 }
                }
            }
    }
}

/// A side chat's name where Pinkie's signature usually is, with the way back to the main chat.
struct RoomTitle: View {
    let name: String
    let state: String?
    let onBack: () -> Void

    var body: some View {
        Button(action: self.onBack) {
            VStack(spacing: 1) {
                Text(self.name).font(.headline).foregroundStyle(Glass.ink).lineLimit(1)
                Text(self.state.map { "‹ 主对话 · \($0)" } ?? "‹ 主对话").font(.caption).foregroundStyle(Glass.inkSoft).lineLimit(1)
            }
            .padding(.horizontal, 12)
            .frame(minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(Jelly(down: 0.96))
        .accessibilityLabel(self.name)
        .accessibilityHint("返回主对话")
    }
}
