import SwiftUI

/// Small picture of the computer floating over the chat while something is going on there.
struct MiniWindow: View {
    let live: PinkieLive
    let onOpen: () -> Void
    let onClose: () -> Void
    @State private var moved = CGSize.zero
    @GestureState private var moving = CGSize.zero

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Button(action: self.onOpen) {
                Picture(frame: self.live.frame)
                    .aspectRatio(self.shape, contentMode: .fit)
                    .overlay(alignment: .bottomLeading) { Text(self.live.state.label).font(.caption2).foregroundStyle(.white).padding(.horizontal, 9).padding(.vertical, 4).background(.black.opacity(0.55), in: .capsule).padding(7) }
            }
            .buttonStyle(.plain)
            .accessibilityLabel("电脑小窗口")
            Button(action: self.onClose) { Image(systemName: "xmark").font(.caption2.weight(.bold)).foregroundStyle(.white).frame(width: 24, height: 24).background(.black.opacity(0.55), in: .circle).frame(width: 38, height: 38) }
                .buttonStyle(.plain)
                .accessibilityLabel("收起画面")
        }
        .frame(width: 184)
        .background(.black)
        .clipShape(.rect(cornerRadius: Glass.Radius.cell, style: .continuous))
        .shadow(color: .black.opacity(0.25), radius: 14, y: 6)
        .offset(x: self.moved.width + self.moving.width, y: self.moved.height + self.moving.height)
        .simultaneousGesture(DragGesture(minimumDistance: 8)
            .updating(self.$moving) { value, state, _ in state = value.translation }
            .onEnded {
                self.moved.width += $0.translation.width
                self.moved.height += $0.translation.height
            })
        .task { await self.live.followScreen(.small) }
    }

    private var shape: CGFloat {
        guard let frame = self.live.frame, frame.width > 0, frame.height > 0 else { return 1.6 }
        return CGFloat(frame.width) / CGFloat(frame.height)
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
    let live: PinkieLive
    let onClose: () -> Void
    @State private var doing = Doing()
    @State private var failure: String?
    // Taps and scrolls go out one after another, in the order they were made.
    @State private var inputs = AsyncStream.makeStream(of: PinkieInput.self)

    var body: some View {
        let mine = self.live.state.mine
        ZStack {
            Color.black.ignoresSafeArea()
            ScreenPane(live: self.live, mine: mine) { self.inputs.continuation.yield($0) }.ignoresSafeArea()
        }
        .safeAreaInset(edge: .top) {
            HStack {
                RoundButton(icon: "chevron.left", label: "返回", action: self.onClose)
                Spacer()
                Text(self.live.state.label).font(.subheadline.weight(.semibold)).padding(.horizontal, 18).padding(.vertical, 12).glass(.capsule)
                Spacer()
                Button(mine ? "交还" : "接管") { self.doing.run { if mine { try await self.live.handBack() } else { try await self.live.takeOver() } } }
                    .buttonStyle(MainPill())
                    .disabled(self.doing.busy || !(mine || self.live.state.available))
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 6)
        }
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 10) {
                if let words = self.doing.problem ?? self.failure ?? self.live.problem ?? (self.live.state.available ? nil : "这台电脑没有开放画面。") {
                    Text(words).font(.subheadline).padding(.horizontal, 18).padding(.vertical, 10).glass(.capsule)
                }
                if mine { KeyPanel { self.inputs.continuation.yield($0) } }
            }
            .padding(.horizontal, 14)
            .padding(.bottom, 8)
        }
        .environment(\.colorScheme, .dark)
        .foregroundStyle(Glass.ink)
        .statusBarHidden()
        .task { await self.live.followScreen(.full) }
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
    let onInput: (PinkieInput) -> Void
    @State private var zoom: CGFloat = 1
    @State private var pan = CGSize.zero
    @State private var pinchFrom: CGFloat?
    @State private var dragged = CGSize.zero

    var body: some View {
        GeometryReader { space in
            let mapper = ScreenMapper(view: space.size, picture: CGSize(width: self.live.frame?.width ?? 0, height: self.live.frame?.height ?? 0), zoom: self.zoom, pan: self.pan)
            Picture(frame: self.live.frame)
                .frame(width: space.size.width, height: space.size.height)
                .scaleEffect(self.zoom)
                .offset(self.pan)
                .contentShape(.rect)
                .gesture(self.taps(mapper))
                .simultaneousGesture(self.drag(mapper))
                .simultaneousGesture(self.pinch(mapper))
        }
        .clipped()
        .overlay { if self.live.frame == nil, self.live.state.available { ProgressView().controlSize(.large).tint(.white) } }
        .accessibilityElement()
        .accessibilityLabel("电脑画面")
        .accessibilityValue(self.live.frame == nil ? "还没有画面" : "有画面")
    }

    private func taps(_ mapper: ScreenMapper) -> some Gesture {
        let double = SpatialTapGesture(count: 2).onEnded { tap in
            if self.mine {
                if let at = mapper.point(tap.location) { self.onInput(.click(at, double: true)) }
            } else {
                withAnimation(.snappy) {
                    self.zoom = self.zoom > 1.02 ? 1 : 2
                    self.pan = .zero
                }
            }
        }
        let single = SpatialTapGesture().onEnded { tap in
            if self.mine, let at = mapper.point(tap.location) { self.onInput(.click(at)) }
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

private struct KeyPanel: View {
    let onInput: (PinkieInput) -> Void
    @State private var text = ""
    private static let keys = [("回车", "enter"), ("退格", "backspace"), ("Esc", "esc"), ("Tab", "tab"), ("复制", "ctrl+c"), ("粘贴", "ctrl+v"), ("撤销", "ctrl+z"), ("全选", "ctrl+a"), ("切换窗口", "alt+tab"), ("↑", "up"), ("↓", "down"), ("←", "left"), ("→", "right")]

    var body: some View {
        VStack(spacing: 8) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(Self.keys, id: \.1) { label, combo in
                        Button(label) { self.onInput(.keys(combo)) }.buttonStyle(.plain).font(.subheadline.weight(.medium)).padding(.horizontal, 16).frame(minHeight: 44).background(Glass.cell, in: .capsule)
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
