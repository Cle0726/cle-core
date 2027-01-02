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
    @State private var firstBeat = Date.distantPast
    @State private var shownTool: String?
    @State private var resume: CGFloat = 0
    @GestureState private var finger: CGFloat?

    private var frame: InkState { self.finger == nil ? self.shown : .name }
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
                            .frame(maxWidth: self.points * 5, maxHeight: 17)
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
        let width = self.points * (self.scope == nil ? 3.52 : 5)
        return ZStack {
            if self.scope != nil {
                LivingSignature(
                    cue: InkCue.choose(self.shown, tool: self.shownTool),
                    finger: self.finger, still: self.still)
            } else {
                InkFrame(
                    state: self.frame, writingMs: self.duration, finger: self.finger,
                    resume: self.resume, working: self.working, still: self.still)
                    .id("\(self.cue):\(self.frame.rawValue):\(self.finger == nil)")
                    .transition(.opacity.combined(with: .scale(scale: 0.96)))
            }
        }
        .frame(width: width, height: self.points * 1.37)
        .contentShape(.rect)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(self.caption.map { $0.isEmpty ? "Super Pinkie" : "Super Pinkie · \($0)" } ?? "Pinkie")
        .simultaneousGesture(DragGesture(minimumDistance: 8).updating(self.$finger) { value, drag, _ in
            guard abs(value.translation.width) > abs(value.translation.height) else { return }
            drag = ribbonPosition(value.location.x, width: width)
        }.onEnded { value in
            if abs(value.translation.width) > abs(value.translation.height) {
                self.resume = ribbonPosition(value.location.x, width: width)
            }
        })
        .task(id: "\(self.cue):\(self.state.rawValue):\(self.candidate ?? "")") {
            let textOnly = self.state == self.shown && self.candidate != self.caption
            let stable = textOnly ? 480 : self.state.delayMs(from: self.shown)
            let beat = self.state.firstBeatDelay(from: self.shown, elapsedMs: Int(Date.now.timeIntervalSince(self.firstBeat) * 1000))
            let delay = self.still ? 0 : max(stable, beat)
            if delay > 0 { try? await Task.sleep(for: .milliseconds(delay)) }
            guard !Task.isCancelled else { return }
            self.resume = 0
            self.present(self.state)
        }
    }

    private func present(_ state: InkState) {
        let first = state.busy && !self.shown.busy
        if first { self.firstBeat = .now }
        withAnimation(self.still || first ? nil : .easeInOut(duration: 0.255)) {
            self.shown = state
            self.shownTool = self.tool
            self.caption = self.scope.map { state.caption(scope: $0, tool: self.tool) }
        }
    }
}

private struct InkFrame: View {
    let state: InkState
    let writingMs: CGFloat
    let finger: CGFloat?
    let resume: CGFloat
    let working: Bool
    let still: Bool
    @State private var start = Date.now
    @State private var written = false

    var body: some View {
        if let art = Copperplate.shared {
            TimelineView(.animation(minimumInterval: 1.0 / 30, paused: self.still || self.written || self.finger != nil)) { tick in
                let time = max(0, CGFloat(tick.date.timeIntervalSince(self.start)) * 1000)
                let ms: CGFloat = self.still || self.written ? 3000 : time
                let ink = Glass.accent
                Canvas { ctx, size in
                    ctx.translateBy(x: 0, y: size.height * 0.125)
                    ctx.scaleBy(x: size.width / 120, y: size.height * 0.75 / 47)
                    var script = ctx
                    script.scaleBy(x: 0.1, y: 0.1)
                    if self.state == .name {
                        let p = self.finger ?? (self.working ? 1 : min(1, self.resume + ms / self.writingMs))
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
            }
            .task {
                guard self.state == .name, self.finger == nil else { return }
                try? await Task.sleep(for: .milliseconds(Int(self.writingMs)))
                if !Task.isCancelled { self.written = true }
            }
        } else {
            Text("Pinkie").font(.custom("CormorantGaramondLight-MediumItalic", fixedSize: 34)).foregroundStyle(.tint)
        }
    }
}
