import SwiftUI

func shouldReturnFromRoom(base: CGFloat, predicted: CGFloat, sign: CGFloat, width: CGFloat) -> Bool {
    base + predicted * sign > max(1, width) * 0.45
}

/// A side chat is a page over the main one: it comes in from the right and leaves under the finger.
/// A pull can be caught again while the page is still on its way. `room` is nil on the main chat.
struct RoomPage<Content: View>: View {
    let room: String?
    let onBack: () -> Void
    var bothEdges = false
    var allowPull = true
    @ViewBuilder let content: Content
    @State private var direction: CGFloat = 1
    /// How far the page is off to the right, in points.
    @State private var away: CGFloat = 0
    @State private var width: CGFloat = 1
    /// Where the page stood when the finger caught it.
    @State private var caught: CGFloat?
    @State private var passed = 0
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        // Nothing is drawn under a pulled page: the wallpaper of the home screen is already there.
        ZStack {
            self.content.offset(x: self.away * self.direction)
        }
        .overlay(alignment: .leading) {
            if self.room != nil && self.allowPull { self.edge(1) }
        }
        .overlay(alignment: .trailing) {
            if self.room != nil && self.allowPull && self.bothEdges { self.edge(-1) }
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

    private func edge(_ sign: CGFloat) -> some View {
        Color.clear
            .frame(width: 24)
            .contentShape(.rect)
            .padding(.vertical, 90)
            .gesture(self.pull(sign))
            .accessibilityHidden(true)
    }

    private func pull(_ sign: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 8, coordinateSpace: .global)
            .onChanged { value in
                let base = self.caught ?? self.away
                if self.caught == nil {
                    guard abs(value.translation.width) > abs(value.translation.height) else { return }
                    self.direction = sign
                    self.caught = base
                }
                self.away = min(self.width, max(0, base + value.translation.width * sign))
            }
            .onEnded { value in
                guard let base = self.caught else { return }
                self.caught = nil
                if shouldReturnFromRoom(base: base, predicted: value.predictedEndTranslation.width, sign: sign, width: self.width) {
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
    var statusWord = ""
    var busy = false
    var liveState: String? = nil
    let onBack: () -> Void
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.scenePhase) private var phase
    @State private var began: Date?

    private var heading: some View {
        Text(self.name)
            .songLine(self.name, 18, .bold, relativeTo: .headline)
            .foregroundStyle(Glass.ink)
            .lineLimit(1)
    }

    var body: some View {
        let subtitle = self.liveState?.isEmpty == false ? self.liveState : self.state
        Button(action: self.onBack) {
            VStack(spacing: 1) {
                self.heading.overlay {
                    if let began, !self.still, self.phase == .active {
                        TimelineView(.animation(minimumInterval: 1.0 / 24)) { tick in
                            let elapsed = max(0, tick.date.timeIntervalSince(began))
                            let p = (InkState.firstPhase + elapsed * 1000 / Double(InkCue.think.score.periodMs)).truncatingRemainder(dividingBy: 1)
                            let x = CGFloat(p * 1.72 - 0.36)
                            LinearGradient(colors: [.clear, Glass.gold, .clear],
                                           startPoint: UnitPoint(x: x - 0.3, y: 0.5),
                                           endPoint: UnitPoint(x: x + 0.3, y: 0.5))
                                .mask(self.heading)
                                .accessibilityHidden(true)
                        }
                    }
                }
                .task(id: self.busy) {
                    if self.busy {
                        self.began = .now
                    } else if let began {
                        let remaining = max(0, InkState.firstBeatMs - Int(Date.now.timeIntervalSince(began) * 1000))
                        try? await Task.sleep(for: .milliseconds(remaining))
                        if !Task.isCancelled { self.began = nil }
                    }
                }
                HStack(spacing: 5) {
                    Text(subtitle.map { "‹ 主对话 · \($0)" } ?? "‹ 主对话")
                        .font(.song(12, relativeTo: .caption))
                        .foregroundStyle(self.busy ? Glass.accent : Glass.inkSoft)
                        .lineLimit(1)
                }
            }
            .padding(.horizontal, 12)
            .frame(minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(Jelly(down: 0.96))
        .accessibilityLabel(self.name + self.statusWord)
        .accessibilityHint("返回主对话")
    }
}
