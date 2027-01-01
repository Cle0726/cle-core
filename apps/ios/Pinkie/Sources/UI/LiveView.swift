import SwiftUI

extension PinkieLiveState {
    func showWorkWindow(connected: Bool, hidden: Int64) -> Bool {
        connected && self.available && self.working != nil && self.control == nil && self.since != hidden
    }
}

/// A fast throw must reach the outer lane; a slow drag needs deliberate overtravel past the edge.
func parkSide(x: CGFloat, left: CGFloat, dx: CGFloat, dy: CGFloat, speed: CGFloat) -> Int {
    guard left < 0, abs(dx) > abs(dy) * 1.15 else { return 0 }
    let direction: CGFloat = dx > 0 ? 1 : -1
    let beyond = direction > 0 ? x : left - x
    let flick = beyond > -40 && speed * direction > 900 && abs(dx) > 20
    return beyond >= 24 || flick ? Int(direction) : 0
}

/// Keeps the mini-window sliding smoothly into the left or right screen edge while dragged past it,
/// instead of hitting a hard wall before the finger can tuck it off-screen.
func miniWindowDragX(base: CGFloat, drag: CGFloat, left: CGFloat) -> CGFloat {
    let raw = base + drag
    if raw > 0 { return min(96, raw * 0.65) }
    if raw < left { return max(left - 96, left + (raw - left) * 0.65) }
    return raw
}

/// Small picture of the computer floating over the chat while something is going on there.
struct MiniWindow: View {
    let live: PinkieLive
    let onOpen: () -> Void
    let onClose: () -> Void
    let room: CGSize
    private var left: CGFloat { min(0, 212 - self.room.width) }
    private var bottom: CGFloat { max(0, self.room.height - 204) }
    @State private var moved = CGSize.zero
    @GestureState private var moving = CGSize.zero
    private var held: Bool { self.moving != .zero }
    @State private var arrived = false
    @State private var parked = 0
    @Environment(\.accessibilityReduceMotion) private var still

    private var spring: Animation? { self.still ? nil : .spring(response: 0.39, dampingFraction: 0.85) }

    private func restore() {
        withAnimation(self.spring) { self.parked = 0 }
    }

    private var grip: some View {
        let right = self.parked == 1
        let reach = min(16, max(0, -CGFloat(self.parked) * self.moving.width * 0.5))
        return Button(action: self.restore) {
            PocketGlyph(right ? "chevron.left" : "chevron.right", 18)
                .foregroundStyle(.tint)
                .frame(width: 30 + reach, height: 68)
                .glass(RoundedRectangle(cornerRadius: Glass.Radius.cell, style: .continuous))
                .frame(width: 44, height: 76, alignment: right ? .trailing : .leading)
                .contentShape(.rect)
        }
        .buttonStyle(Jelly())
        .accessibilityLabel("拉回电脑小窗")
        .highPriorityGesture(DragGesture(minimumDistance: 6, coordinateSpace: .global)
            .updating(self.$moving) { value, offset, _ in offset = value.translation }
            .onEnded { value in
                if -CGFloat(self.parked) * value.translation.width > 17 { self.restore() }
            })
        .offset(x: right ? 14 : -14)
    }

    var body: some View {
        ZStack(alignment: self.parked == -1 ? .leading : .trailing) {
            if self.parked == 0 {
                self.picture
                    .transition(self.still ? .opacity : .move(edge: self.moved.width < self.left / 2 ? .leading : .trailing).combined(with: .opacity))
            } else {
                self.grip.transition(.opacity)
            }
        }
        .frame(width: 184, height: 115, alignment: self.parked == -1 ? .leading : .trailing)
        .offset(x: self.parked == -1 ? self.left : self.parked == 1 ? 0 : miniWindowDragX(base: self.moved.width, drag: self.moving.width, left: self.left),
                y: max(0, min(self.bottom, self.moved.height + (self.parked == 0 ? self.moving.height : 0))))
        .sensoryFeedback(.selection, trigger: self.parked)
        .onChange(of: self.room) { old, _ in
            if self.moved.width < min(0, 212 - old.width) / 2 { self.moved.width = self.left }
            self.moved.height = min(self.moved.height, self.bottom)
        }
        .task(id: self.parked == 0 ? (self.live.state.since == 0 ? 1 : 2) : 0) {
            if self.parked == 0 {
                await self.live.followScreen(.small, gap: self.live.state.since == 0 ? .milliseconds(2500) : .zero)
            }
        }
    }

    private var picture: some View {
        ZStack(alignment: .topTrailing) {
            Button(action: self.onOpen) {
                Picture(frame: self.live.frame)
                    .aspectRatio(1.6, contentMode: .fit)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("电脑小窗口")
            // Never a bare black box: say that the picture is on its way, or what is in its way.
            .overlay(alignment: self.live.frame == nil ? .center : .bottom) {
                if let words = self.live.problem ?? (self.live.frame == nil ? "正在取画面" : nil) {
                    Text(words).font(.footnote).foregroundStyle(.white).lineLimit(1)
                        .padding(.horizontal, 8).padding(.vertical, 4)
                        .background(.black.opacity(0.6), in: .capsule).padding(6)
                        .allowsHitTesting(false)
                }
            }
            Button(action: self.onClose) { PocketGlyph("xmark", 16).font(.caption2.weight(.bold)).foregroundStyle(.white).frame(width: 24, height: 24).background(.black.opacity(0.55), in: .circle).frame(width: 44, height: 44) }
                .buttonStyle(.plain)
                .accessibilityLabel("收起画面")
        }
        .frame(width: 184)
        .background(.black)
        .clipShape(.rect(cornerRadius: Glass.Radius.cell, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Glass.Radius.cell, style: .continuous).strokeBorder(Glass.accent.opacity(self.live.state.working == nil ? 0 : 1), lineWidth: 2).allowsHitTesting(false))
        .shadow(color: .black.opacity(0.25), radius: self.held ? 22 : 14, y: self.held ? 12 : 6)
        // It grows out of the screen button in the top corner, and lifts while held.
        .scaleEffect(motionScale(self.held ? 1.05 : self.arrived ? 1 : 0.4, still: self.still), anchor: self.arrived ? .center : .topTrailing)
        .opacity(self.arrived ? 1 : 0)
        .animation(.spring(response: 0.3, dampingFraction: 0.55), value: self.held)
        .highPriorityGesture(DragGesture(minimumDistance: 8, coordinateSpace: .global)
            .updating(self.$moving) { value, position, _ in position = value.translation }
            .onEnded { value in
                let left = self.left
                let drift = (value.predictedEndTranslation.width - value.translation.width) * 0.36
                let clampedDrift = min(72, max(-72, drift))
                let x = self.moved.width + value.translation.width + clampedDrift
                let edge = parkSide(
                    x: self.moved.width + value.translation.width,
                    left: left,
                    dx: value.translation.width,
                    dy: value.translation.height,
                    speed: value.velocity.width)
                let projectedEdge = edge != 0
                    ? edge
                    : parkSide(
                        x: x,
                        left: left,
                        dx: value.translation.width,
                        dy: value.translation.height,
                        speed: value.velocity.width)
                withAnimation(self.spring) {
                    self.parked = projectedEdge
                    // A quick throw can reach the far edge without crossing the entire phone.
                    self.moved = CGSize(
                        width: (projectedEdge == -1 || (projectedEdge == 0 && x < left / 2)) ? left : 0,
                        height: min(self.bottom, max(0, self.moved.height + value.translation.height)))
                }
            })
        .sensoryFeedback(.impact(weight: .light), trigger: self.held)
        .onAppear { withAnimation(self.still ? .easeOut(duration: 0.2) : .spring(response: 0.45, dampingFraction: 0.65)) { self.arrived = true } }
    }
}

/// Where your finger landed on the computer's screen.
private struct FingerMark: View {
    @State private var gone = false
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        Circle()
            .fill(Color.white.opacity(self.gone ? 0 : 0.55))
            .frame(width: 40, height: 40)
            .scaleEffect(motionScale(self.gone ? 1.3 : 0.3, still: self.still))
            .onAppear { withAnimation(.easeOut(duration: 0.45)) { self.gone = true } }
            .accessibilityHidden(true)
    }
}

private struct Picture: View {
    let frame: PinkieFrame?

    var body: some View {
        if let frame, let image = UIImage(data: frame.jpeg) { Image(uiImage: image).resizable().scaledToFit() } else { Color.black }
    }
}

/// The computer's screen, full size: look, take over, hand back.
struct LiveView: View {
    @State private var keyboard = false
    @State private var focus = false
    /// Zoomed close in, the picture is asked for again, sharper.
    @State private var zoomed = false
    @State private var compact = false
    @State private var initialOrientation: UIInterfaceOrientationMask?
    @Environment(\.verticalSizeClass) private var verticalSize

    private var windowScene: UIWindowScene? {
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first { $0.activationState == .foregroundActive && $0.keyWindow != nil }
    }

    private func rotate(_ wide: Bool) {
        guard let scene = self.windowScene else { return }
        if self.initialOrientation == nil { self.initialOrientation = wide ? .landscape : .portrait }
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: wide ? .portrait : .landscape)) { _ in
            Task { @MainActor in self.failure = "系统未切换方向，请旋转手机或关闭方向锁定。" }
        }
    }

    private func chip(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(.subheadline.weight(.medium)).frame(minWidth: 48, minHeight: 44).glass(.capsule)
        }.buttonStyle(Jelly())
    }
    let live: PinkieLive
    var takeOnOpen = false
    let onClose: () -> Void
    @State private var doing = Doing()
    @State private var failure: String?
    // Taps and scrolls go out one after another, in the order they were made.
    @State private var inputs = AsyncStream.makeStream(of: PinkieInput.self)

    var body: some View {
        let mine = self.live.state.mine
        let wide = self.verticalSize == .compact
        ZStack {
            Color.black.ignoresSafeArea()
            ScreenPane(live: self.live, mine: mine && self.live.frame?.desktop == true, onZoom: { self.zoomed = PinkiePictureQuality.closeUp(self.zoomed, zoom: $0) }) { self.inputs.continuation.yield($0) }
                .id([wide, self.focus])
                .padding(.horizontal, wide ? 58 : 0)
            VStack(spacing: 8) {
                HStack(alignment: .top, spacing: 6) {
                    let layout = wide ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 6))
                    layout {
                        RoundButton(icon: "chevron.left", label: "返回", action: self.onClose)
                        if self.compact {
                            self.chip("更多") { self.compact = false }
                        } else {
                            self.chip(wide ? "竖屏" : "横屏") { self.rotate(wide) }
                            if self.live.state.control == nil, self.focus || self.live.state.working != nil {
                                self.chip(self.focus ? "整屏" : "聚焦") { self.focus.toggle() }
                            }
                        }
                    }
                    Spacer(minLength: 0)
                    if !wide { Text(self.live.state.label).font(.caption).lineLimit(1).frame(minHeight: 44) }
                    Spacer(minLength: 0)
                    layout {
                        self.chip(self.doing.busy ? "…" : mine ? "交还" : "接管") {
                            self.doing.run { if mine { try await self.live.handBack() } else { try await self.live.takeOver() } }
                        }
                        .poke().disabled(self.doing.busy || !(mine || self.live.state.available))
                        if mine { self.chip(self.keyboard ? "收起" : "键盘") { self.keyboard.toggle() } }
                    }
                }
                Spacer(minLength: 0)
            }.padding(wide ? 4 : 10)
            VStack(spacing: 8) {
                Spacer(minLength: 0)
                if let words = self.doing.problem ?? self.failure ?? self.live.problem ?? (self.live.state.available ? nil : "这台电脑没有开放画面。") {
                    Text(words).font(.subheadline).padding(12).glass(.capsule)
                }
                if mine && self.keyboard { KeyPanel { self.inputs.continuation.yield($0) } }
            }.padding(.horizontal, wide ? 60 : 12).padding(.bottom, 6)
        }
        .onChange(of: mine) { self.keyboard = false; self.compact = false }
        .onChange(of: self.live.state.control != nil) { self.focus = false }
        .onChange(of: wide) { self.keyboard = false; self.compact = false }
        .task(id: [self.compact, wide, mine, self.keyboard, self.focus]) {
            if !self.compact && !self.keyboard {
                try? await Task.sleep(for: .milliseconds(6500))
                if !Task.isCancelled { withAnimation(.easeOut(duration: 0.2)) { self.compact = true } }
            }
        }
        .onDisappear {
            if let mask = self.initialOrientation { self.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: mask)) }
        }
        .environment(\.colorScheme, .dark)
        .foregroundStyle(Glass.ink)
        .statusBarHidden()
        .sensoryFeedback(.success, trigger: mine) { _, taken in taken }
        .task {
            if self.takeOnOpen, !self.live.state.mine, self.live.state.available {
                self.doing.run { try await self.live.takeOver() }
            }
        }
        .task(id: [self.focus, self.zoomed]) { await self.live.followScreen(.full, focus: self.focus, zoomed: self.zoomed) }
        .task {
            for await input in self.inputs.stream {
                do {
                    try await self.live.send(input)
                    self.failure = nil
                } catch { self.failure = (error as? PinkieProblem)?.text ?? "电脑没有连上，请稍后再试。" }
            }
        }
    }
}

private struct ScreenPane: View {
    let live: PinkieLive
    let mine: Bool
    let onZoom: (CGFloat) -> Void
    let onInput: (PinkieInput) -> Void
    @State private var zoom: CGFloat = 1
    @State private var pan = CGSize.zero
    @State private var pinchFrom: CGFloat?
    @State private var dragged = CGSize.zero
    @State private var finger = CGPoint.zero
    @State private var touches = 0

    var body: some View {
        GeometryReader { space in
            let mapper = ScreenMapper(view: space.size, picture: CGSize(width: self.live.frame?.width ?? 0, height: self.live.frame?.height ?? 0), zoom: self.zoom, pan: self.pan)
            Picture(frame: self.live.frame)
                .frame(width: space.size.width, height: space.size.height)
                .scaleEffect(self.zoom)
                .offset(self.pan)
                .overlay { self.edge(space.size) }
                .contentShape(.rect)
                .gesture(self.taps(mapper))
                .simultaneousGesture(self.drag(mapper))
                .simultaneousGesture(self.pinch(mapper))
                .overlay(alignment: .topLeading) {
                    if self.touches > 0 { FingerMark().id(self.touches).position(self.finger).allowsHitTesting(false) }
                }
        }
        .clipped()
        // A new pane (turned phone, other window) starts unzoomed and says so.
        .onChange(of: self.zoom, initial: true) { self.onZoom(self.zoom) }
        .overlay { if self.live.frame == nil, self.live.state.available { ProgressView().controlSize(.large).tint(.white) } }
        .accessibilityElement()
        .accessibilityLabel("电脑画面")
        .accessibilityValue(self.live.frame == nil ? "还没有画面" : "有画面")
    }

    /// A frame around the picture: white while your finger drives it, pink while Pinkie does.
    @ViewBuilder private func edge(_ view: CGSize) -> some View {
        if let frame = self.live.frame, frame.width > 0, frame.height > 0, self.zoom <= 1.02, self.mine || self.live.state.working != nil {
            let fit = min(view.width / CGFloat(frame.width), view.height / CGFloat(frame.height))
            let steady = self.mine
            Rectangle()
                .strokeBorder(self.mine ? Color.white : Glass.accent, lineWidth: 3)
                .frame(width: CGFloat(frame.width) * fit, height: CGFloat(frame.height) * fit)
                .phaseAnimator([1.0, 0.35]) { content, alpha in content.opacity(steady ? 1 : alpha) } animation: { _ in .easeInOut(duration: 0.8) }
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }

    private func touch(_ at: CGPoint) {
        self.finger = at
        self.touches += 1
    }

    private func taps(_ mapper: ScreenMapper) -> some Gesture {
        let double = SpatialTapGesture(count: 2).onEnded { tap in
            if self.mine {
                self.touch(tap.location)
                if let at = mapper.point(tap.location) { self.onInput(.click(at, double: true)) }
            } else {
                withAnimation(UIAccessibility.isReduceMotionEnabled ? nil : .snappy) {
                    self.zoom = self.zoom > 1.02 ? 1 : 2
                    self.pan = .zero
                }
            }
        }
        let single = SpatialTapGesture().onEnded { tap in
            if self.mine, let at = mapper.point(tap.location) {
                self.touch(tap.location)
                self.onInput(.click(at))
            }
        }
        let hold = LongPressGesture(minimumDuration: 0.5).sequenced(before: DragGesture(minimumDistance: 0)).onEnded { value in
            if self.mine, case let .second(true, touch?) = value, hypot(touch.translation.width, touch.translation.height) < 12, let at = mapper.point(touch.startLocation) { self.onInput(.click(at, button: "right")) }
        }
        return hold.exclusively(before: double.exclusively(before: single))
    }

    private func drag(_ mapper: ScreenMapper) -> some Gesture {
        DragGesture(minimumDistance: 10)
            .onChanged { value in
                guard self.pinchFrom == nil else { return }
                let by = CGSize(width: value.translation.width - self.dragged.width, height: value.translation.height - self.dragged.height)
                if self.zoom > 1.02 || !self.mine {
                    self.dragged = value.translation
                    self.move(mapper, by: by)
                } else if hypot(by.width, by.height) >= 30 {
                    // Taken over and not zoomed: a swipe scrolls what is under the finger.
                    self.dragged = value.translation
                    if let at = mapper.point(value.location), let input = PinkieInput.scroll(at, dx: by.width, dy: by.height) { self.onInput(input) }
                }
            }
            .onEnded { _ in self.dragged = .zero }
    }

    private func pinch(_ mapper: ScreenMapper) -> some Gesture {
        MagnifyGesture()
            .onChanged { value in
                let from = self.pinchFrom ?? self.zoom
                self.pinchFrom = from
                self.zoom = min(5, max(1, from * value.magnification))
                self.move(mapper, by: .zero)
            }
            .onEnded { _ in self.pinchFrom = nil }
    }

    private func move(_ mapper: ScreenMapper, by: CGSize) {
        var next = mapper
        next.zoom = self.zoom
        next.pan = CGSize(width: self.pan.width + by.width, height: self.pan.height + by.height)
        self.pan = next.clampedPan
    }
}

struct KeyPanel: View {
    let onInput: (PinkieInput) -> Void
    @State private var text = ""
    nonisolated static let keys = [
        ("保存", "ctrl+s"),
        ("撤销", "ctrl+z"),
        ("复制", "ctrl+c"),
        ("粘贴", "ctrl+v"),
        ("全选", "ctrl+a"),
        ("剪切", "ctrl+x"),
        ("重做", "ctrl+shift+z"),
        ("查找", "ctrl+f"),
        ("切换窗口", "alt+tab"),
        ("回车", "enter"),
        ("退格", "backspace"),
        ("Esc", "esc"),
        ("Tab", "tab"),
        ("上一项", "shift+tab"),
        ("地址栏", "ctrl+l"),
        ("新标签", "ctrl+t"),
        ("刷新", "ctrl+r"),
        ("另存为", "ctrl+shift+s"),
        ("↑", "up"),
        ("↓", "down"),
        ("←", "left"),
        ("→", "right"),
        ("上翻页", "pageup"),
        ("下翻页", "pagedown"),
        ("行首", "home"),
        ("行尾", "end"),
    ]

    var body: some View {
        VStack(spacing: 8) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(Self.keys, id: \.1) { label, combo in
                        Button { self.onInput(.keys(combo)) } label: { Text(label).font(.subheadline.weight(.medium)).padding(.horizontal, 16).frame(minHeight: 44).background(Glass.cell, in: .capsule) }
                            .buttonStyle(Jelly(down: 0.86))
                    }
                }
            }
            HStack(spacing: 8) {
                Field(label: "在电脑上打字", text: self.$text).textInputAutocapitalization(.never).autocorrectionDisabled()
                RoundButton(icon: "paperplane.fill", label: "打到电脑上") {
                    self.onInput(.text(self.text))
                    self.text = ""
                }
                .disabled(self.text.isEmpty)
            }
        }
        .padding(10)
        .glass(.rect(cornerRadius: Glass.Radius.card, style: .continuous))
    }
}
