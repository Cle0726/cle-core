import SwiftUI

func ribbonPosition(_ x: CGFloat, width: CGFloat) -> CGFloat {
    min(1, max(0, x / max(1, width)))
}

struct RibbonTitle: View {
    let cue: String
    var points: CGFloat = 34
    var working = false
    var state: InkState = .name
    var scope: String?
    var tool: String?
    @State private var caption: String?
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var shown: InkState = .name
    @State private var layers = [InkStage.Layer(id: 0, state: .name, born: 0)]
    @State private var start = Date.now
    @State private var settled = false
    @GestureState private var finger: CGFloat?

    private var shift: Double { Double(InkStage.holdMs + InkStage.fadeMs) / 1000 }
    private var duration: CGFloat { self.cue == "letter" ? 2880 : (self.points > 40 ? 1720 : 1180) }

    private var candidate: String? { self.scope.map { self.state.caption(scope: $0, tool: self.tool) } }

    var body: some View {
        if self.scope != nil {
            self.letter
                .offset(y: self.caption?.isEmpty == false ? -8.5 : 0)
                .frame(height: 64)
                .overlay(alignment: .bottom) {
                    if let text = self.caption, !text.isEmpty {
                        Text(text)
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(Glass.accent)
                            .lineLimit(1)
                            .minimumScaleFactor(0.75)
                            .frame(width: self.points * 3.52, height: 17)
                            .id(text)
                            .transition(.opacity)
                            .accessibilityHidden(true)
                    }
                }
        } else {
            self.letter
        }
    }

    private var letter: some View {
        let width = self.points * 3.52
        return TimelineView(.animation(minimumInterval: 1.0 / 30, paused: self.still || self.settled || self.finger != nil)) { tick in
            let now = self.clock(tick.date)
            ZStack {
                if let finger = self.finger {
                    InkFrame(state: .name, ms: 0, writingMs: self.duration, finger: finger, working: self.working, still: self.still)
                } else {
                    ForEach(Array(self.layers.enumerated()), id: \.element.id) { index, layer in
                        if !self.still || index == self.layers.count - 1 {
                            InkFrame(
                                state: layer.state,
                                ms: self.still || self.settled ? 3000 : InkStage.time(layer, at: now),
                                writingMs: self.duration, finger: nil, working: self.working, still: self.still)
                                .opacity(self.still || self.settled ? 1 : Double(InkStage.opacity(self.layers, index, at: now)))
                        }
                    }
                }
            }
        }
        .frame(width: width, height: self.points * 1.37)
        .contentShape(.rect)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(self.caption.map { $0.isEmpty ? "Pinkie" : "Pinkie · \($0)" } ?? "Pinkie")
        .simultaneousGesture(DragGesture(minimumDistance: 8).updating(self.$finger) { value, drag, _ in
            guard abs(value.translation.width) > abs(value.translation.height) else { return }
            drag = ribbonPosition(value.location.x, width: width)
        }.onEnded { value in
            if abs(value.translation.width) > abs(value.translation.height) {
                // The pen goes on from where the finger left it, then on to what is happening now.
                let from = ribbonPosition(value.location.x, width: width)
                let id = (self.layers.last?.id ?? 0) + 1
                self.layers = [InkStage.Layer(id: id, state: .name, born: self.clock(.now) - from * self.duration)]
                self.settled = false
                let next = self.shown
                Task { @MainActor in
                    self.layers = InkStage.arrive(self.layers, next, at: self.clock(.now))
                }
            }
        })
        .onChange(of: self.cue) {
            self.shown = .name
            self.start = .now
            self.layers = [InkStage.Layer(id: (self.layers.last?.id ?? 0) + 1, state: .name, born: 0)]
            self.settled = false
        }
        // Once only the written name is left there is nothing to move: stop the clock.
        .task(id: self.layers.last?.id) {
            guard self.layers.last?.state == .name else { return }
            try? await Task.sleep(for: .milliseconds(Int(self.duration + InkStage.holdMs + InkStage.fadeMs)))
            guard !Task.isCancelled else { return }
            self.layers = Array(self.layers.suffix(1))
            self.settled = true
        }
        .task(id: "\(self.cue):\(self.state.rawValue):\(self.candidate ?? "")") {
            let textOnly = self.state == self.shown && self.candidate != self.caption
            let delay = textOnly ? 480 : self.state.delayMs(from: self.shown)
            if delay > 0 { try? await Task.sleep(for: .milliseconds(delay)) }
            guard !Task.isCancelled else { return }
            self.present(self.state)
        }
        .task(id: "\(self.cue):\(self.state.busy)") {
            guard self.state.busy else { return }
            try? await Task.sleep(for: .milliseconds(300))
            guard !Task.isCancelled, !self.shown.busy else { return }
            self.present(.thinking)
        }
    }

    private func present(_ state: InkState) {
        // Picture, words and the lift of the drawing move on one clock.
        withAnimation(self.still ? nil : .easeInOut(duration: self.shift)) {
            self.shown = state
            self.caption = self.scope.map { state.caption(scope: $0, tool: self.tool) }
        }
        let next = InkStage.arrive(self.layers, state, at: self.clock(.now))
        if next != self.layers {
            self.layers = next
            self.settled = false
        }
    }

    private func clock(_ date: Date) -> CGFloat {
        max(0, CGFloat(date.timeIntervalSince(self.start)) * 1000)
    }
}

private struct InkFrame: View {
    let state: InkState
    let ms: CGFloat
    let writingMs: CGFloat
    let finger: CGFloat?
    let working: Bool
    let still: Bool

    var body: some View {
        if let art = Copperplate.shared {
            let ms = self.ms
            let ink = Glass.accent
            Canvas { ctx, size in
                ctx.translateBy(x: 0, y: size.height * 0.125)
                ctx.scaleBy(x: size.width / 120, y: size.height * 0.75 / 47)
                var script = ctx
                script.scaleBy(x: 0.1, y: 0.1)
                if self.state == .name {
                    let p = self.finger ?? (self.working ? 1 : min(1, ms / self.writingMs))
                    art.sign(script, progress: p, ink: ink)
                } else if self.state == .thinking {
                    art.picture(script, progress: min(1, ms / 2250), ink: ink)
                }
                art.flourish(ctx, state: self.state, ms: ms, ink: ink, still: self.still)
            }
            .scaleEffect(x: 1, y: 4.0 / 3.0)
            .overlay {
                if self.state == .pointer {
                    let pulse = pow(max(0.0, cos(Double(ms) / 2600 * 2 * Double.pi)), 12.0)
                    let scale = (0.86 + 0.14 * min(1, Double(ms) / 370)) * (1 - 0.035 * pulse)
                    Image("pinkie_curl").resizable().scaledToFit().frame(width: 37, height: 37)
                        .scaleEffect(self.still ? 1 : CGFloat(scale))
                }
            }
        } else {
            Text("Pinkie").font(.custom("CormorantGaramondLight-MediumItalic", fixedSize: 34)).foregroundStyle(.tint)
        }
    }
}
