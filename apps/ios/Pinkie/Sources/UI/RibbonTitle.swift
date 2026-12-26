import SwiftUI

func ribbonPosition(_ x: CGFloat, width: CGFloat) -> CGFloat {
    min(1, max(0, x / max(1, width)))
}

enum InkState {
    case name, thinking, pointer

    static func choose(pending: Bool, operating: Bool, controlled: Bool) -> Self {
        if controlled { return .name }
        if operating { return .pointer }
        return pending ? .thinking : .name
    }
}

struct RibbonTitle: View {
    let cue: String
    var points: CGFloat = 34
    var working = false
    var state: InkState = .name
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var phase: CGFloat = 0
    @State private var previous: InkState = .name
    @State private var from: InkState = .name
    @State private var resume: CGFloat?
    @GestureState private var finger: CGFloat?

    var body: some View {
        let width = self.points * 3.52
        RibbonInk(
            state: self.finger == nil ? self.state : .name, from: self.from,
            progress: self.finger ?? (self.still || self.working ? 1 : self.phase))
            .frame(width: width, height: self.points * 1.37)
            .contentShape(.rect)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Pinkie")
            .simultaneousGesture(DragGesture(minimumDistance: 8).updating(self.$finger) { value, drag, _ in
                guard abs(value.translation.width) > abs(value.translation.height) else { return }
                drag = ribbonPosition(value.location.x, width: width)
            }.onEnded { value in
                if abs(value.translation.width) > abs(value.translation.height) {
                    self.resume = ribbonPosition(value.location.x, width: width)
                }
            })
            .task(id: "\(self.cue)-\(self.state)-\(self.still)-\(self.finger == nil)") {
                guard self.finger == nil else { return }
                self.from = self.previous
                self.previous = self.state
                let start = self.state == .name ? self.resume ?? 0 : 0
                self.resume = nil
                guard !self.still else { self.phase = 1; return }
                self.phase = start
                try? await Task.sleep(for: .milliseconds(16))
                guard !Task.isCancelled else { return }
                let duration: Double = switch self.state {
                case .name: self.points > 40 ? 1.72 : 1.18
                case .thinking: 2.42
                case .pointer: 0.72
                }
                withAnimation(.linear(duration: duration * Double(1 - start))) { self.phase = 1 }
            }
    }
}

private struct RibbonInk: View, Animatable {
    let state: InkState
    let from: InkState
    var progress: CGFloat
    nonisolated var animatableData: CGFloat {
        get { self.progress }
        set { self.progress = newValue }
    }

    var body: some View {
        if let art = Copperplate.shared {
            let p = self.progress
            let ink = Glass.accent
            Canvas { c, size in
                c.translateBy(x: 0, y: size.height * 0.125)
                c.scaleBy(x: size.width / 1200, y: size.height * 0.75 / 470)
                switch self.state {
                case .name: art.sign(c, progress: p, ink: ink)
                case .thinking:
                    if p < 0.13 {
                        var title = c
                        let k = 1 - p / 0.13
                        title.translateBy(x: (1 - k) * 600, y: (1 - k) * 230)
                        title.scaleBy(x: k, y: k)
                        art.sign(title, progress: 1, ink: ink)
                    }
                    art.picture(c, progress: max(0, (p - 0.07) / 0.93), ink: ink)
                case .pointer:
                    if self.from == .thinking, p < 0.27 { art.picture(c, progress: 1, ink: ink) }
                    if p > 0.12, p < 0.77 {
                        c.opacity = Double(min(1, (p - 0.12) / 0.2, (0.77 - p) / 0.18))
                        art.morph(c, progress: (p - 0.12) / 0.48, ink: ink)
                    }
                }
            }
            .scaleEffect(x: 1, y: 4.0 / 3.0)
            .overlay {
                if self.state == .pointer {
                    Image("pinkie_curl").resizable().scaledToFit().frame(width: 39, height: 39)
                        .opacity(Double(max(0, min(1, (p - 0.58) / 0.17))))
                        .offset(y: 5 * max(0, min(1, (p - 0.64) / 0.36)))
                }
            }
        } else {
            Text("Pinkie").font(.custom("CormorantGaramondLight-MediumItalic", fixedSize: 34)).foregroundStyle(.tint)
        }
    }
}
