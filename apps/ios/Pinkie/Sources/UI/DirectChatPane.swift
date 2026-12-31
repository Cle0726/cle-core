import SwiftUI

/// Standalone phone conversation that works with zero computer paired or online.
struct DirectChatPane: View {
    @Bindable var direct: PinkieDirectChat
    let timetable: Timetable
    var member: PinkieMembership?
    var onPlans: (GrowFrom) -> Void = { _ in }
    let onSchedule: () -> Void
    let onComputers: () -> Void

    @State private var flights = SendFlights()
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var attachNote: String?
    @State private var touch = RibbonDrag()
    @State private var reading = false
    @State private var folded = false
    @State private var scrolling = false
    @State private var lastStreamScroll = Date.distantPast
    @FocusState private var composing: Bool

    /// Counts messages that went, so each one is felt.
    @State private var sent = 0
    @Environment(\.underBar) private var underBar
    /// How much of the bottom the composer and dock cover.
    @State private var covering: CGFloat = 0

    private static var end: String { "direct-end" }
    private var busy: Bool { self.direct.sending }
    private var isEmpty: Bool { self.direct.messages.isEmpty && !self.busy && self.direct.streamingText?.isEmpty != false }

    private func dismissInput() {
        self.composing = false
        dismissPinkieKeyboard()
    }

    var body: some View {
        Group {
            if self.isEmpty {
                self.emptyStage
            } else {
                self.thread
            }
        }
        .onPage(.chat)
        .sensoryFeedback(.impact(weight: .medium), trigger: self.sent)
        .sensoryFeedback(trigger: self.direct.lastEnding) { _, ending in
            switch ending?.state {
            case "final": .success
            case "error": .error
            default: nil
            }
        }
        .onChange(of: self.busy, initial: true) {
            self.folded = self.busy || self.reading || self.composing
        }
        .onChange(of: self.composing) {
            self.folded = self.busy || self.composing || self.reading
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 10) {
                if let shown = self.attachNote ?? self.direct.error, !shown.isEmpty {
                    HStack {
                        Problem(text: shown)
                        if self.attachNote == nil && self.direct.canRetry {
                            Button {
                                self.direct.retry(timetable: self.timetable)
                            } label: {
                                Text("重试").font(.song(15, .semibold)).frame(minWidth: 44, minHeight: 44)
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 6)
                    .glass(.capsule)
                    .arrives(still: self.still)
                    .onPage(.chat)
                }
                if let member = self.member {
                    UsageNotice(member: member, action: self.onPlans)
                        .arrives(still: self.still)
                        .onPage(.chat)
                }
                RibbonDock(
                    folded: self.$folded,
                    touch: self.touch,
                    ongoing: self.busy,
                    keyboardUp: self.composing,
                    onSchedule: self.onSchedule) {
                    self.composer
                }
            }
            .padding(.horizontal, 14)
            .padding(.bottom, 8)
            .animation(
                self.still ? Motion.fade : Motion.travel,
                value: "\(self.attachNote ?? self.direct.error ?? "")|\((self.member?.usedPercent ?? 0) >= 80)")
            .onGeometryChange(for: CGFloat.self) { $0.size.height.rounded() } action: { next in
                if !self.scrolling, abs(self.covering - next) >= 2 { self.covering = next }
            }
        }
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button { self.dismissInput() } label: {
                    Label("收起键盘", systemImage: "keyboard.chevron.compact.down")
                        .labelStyle(.titleAndIcon)
                        .font(.subheadline.weight(.medium))
                }
            }
        }
        .flightOverlay(self.flights)
        .onChange(of: self.direct.messages.count) {
            self.flights.claim(self.direct.messages.last { $0.role.lowercased() == "user" }?.id)
        }
    }

    private var emptyStage: some View {
        ScrollView {
            VStack(spacing: 14) {
                Text("不用连电脑，现在就能直接和碧琪聊天")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Glass.ink)
                    .multilineTextAlignment(.center)
                HStack(spacing: 8) {
                    if self.timetable.courses.isEmpty {
                        self.chip("导入课表", action: self.onSchedule)
                    } else {
                        self.chip("今天有什么课？") { self.send("今天和明天有什么课？") }
                    }
                    self.chip("理一下今天待办") { self.send("帮我理一下今天的待办计划吧") }
                    self.chip("连接电脑", action: self.onComputers)
                }
            }
            .padding(.horizontal, 24)
            .frame(maxWidth: .infinity)
            .containerRelativeFrame(.vertical)
        }
        .scrollDismissesKeyboard(.interactively)
        .scrollBounceBehavior(.always)
        .contentShape(.rect)
        .onTapGesture {
            if self.composing { self.dismissInput() }
        }
    }

    private func chip(_ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .font(.footnote.weight(.medium))
                .foregroundStyle(Glass.ink)
                .padding(.horizontal, 13)
                .padding(.vertical, 9)
                .glass(.capsule)
        }
        .buttonStyle(Jelly())
    }

    private var thread: some View {
        ScrollViewReader { page in
            ScrollView {
                LazyVStack(spacing: 10) {
                    ForEach(self.direct.messages) { message in
                        self.row(message)
                    }
                    if let live = self.direct.streamingText, !live.isEmpty {
                        Said(text: live, done: false)
                    } else if self.direct.sending {
                        ReplyPaper {
                            HStack(spacing: 8) {
                                Circle().fill(Glass.good).frame(width: 7, height: 7)
                                Text("正在落笔构思…").foregroundStyle(Glass.inkSoft)
                            }
                        }
                        .bubbleRow(mine: false)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                Color.clear.frame(height: 1).id(Self.end)
            }
            .defaultScrollAnchor(.bottom)
            .fadeEdges(clear: self.underBar > 0 ? 4 : 0, covering: self.covering)
            .contentMargins(.top, self.underBar, for: .scrollContent)
            .scrollDismissesKeyboard(.interactively)
            .scrollBounceBehavior(.always)
            .simultaneousGesture(TapGesture().onEnded {
                if self.composing { self.dismissInput() }
            })
            .onChange(of: self.direct.messages.count) {
                if !self.reading && !self.scrolling {
                    self.lastStreamScroll = Date()
                    page.scrollTo(Self.end, anchor: .bottom)
                }
            }
            .onChange(of: self.direct.streamingText?.count) {
                guard !self.reading, !self.scrolling else { return }
                let now = Date()
                if now.timeIntervalSince(self.lastStreamScroll) >= 0.12 {
                    self.lastStreamScroll = now
                    page.scrollTo(Self.end, anchor: .bottom)
                }
            }
            .onScrollPhaseChange { _, phase in
                let nextScrolling = phase == .interacting || phase == .decelerating
                if self.scrolling != nextScrolling { self.scrolling = nextScrolling }
                if !nextScrolling, self.touch.fraction != nil {
                    self.touch.fraction = nil
                }
            }
            .onScrollGeometryChange(for: RibbonZone.self) {
                RibbonZone(distance: min(116, max(0, $0.contentSize.height - $0.visibleRect.maxY)))
            } action: { _, zone in
                // Only switch at discrete zone boundaries so scrolling never resizes the bottom safeAreaInset per pixel.
                if zone == .end || (self.scrolling && zone == .far) {
                    let nextReading = zone == .far
                    if self.reading != nextReading { self.reading = nextReading }
                    let nextFolded = self.busy || nextReading || self.composing
                    if self.folded != nextFolded { self.folded = nextFolded }
                }
            }
        }
    }

    @ViewBuilder
    private func row(_ message: DirectChatMessage) -> some View {
        let mine = message.role.lowercased() == "user"
        if mine {
            MyWords(text: message.text)
                .flightTarget(self.flights, row: message.id)
                .bubbleRow(mine: true)
        } else {
            Said(text: message.text, done: true)
        }
    }

    private var composer: some View {
        let trimmed = self.direct.draft.trimmingCharacters(in: .whitespacesAndNewlines)
        let stopping = self.busy
        return HStack(alignment: .bottom, spacing: 4) {
            Button {
                self.attachNote = "发图片或操作电脑文件需先点右上角连接电脑。"
            } label: {
                PocketGlyph("plus", 22).font(.system(size: 19, weight: .medium)).frame(width: 46, height: 46)
            }
            .foregroundStyle(Glass.ink)
            .accessibilityLabel("加图片或文件")
            TextField("和碧琪聊聊…", text: self.$direct.draft, axis: .vertical)
                .focused(self.$composing)
                .lineLimit(1...6)
                .padding(.vertical, 12)
                .onGeometryChange(for: CGRect.self) { $0.frame(in: .global).integral } action: { self.flights.field = $0 }
                .onChange(of: self.direct.draft) {
                    if self.attachNote != nil { self.attachNote = nil }
                }
            SendButton(stopping: stopping, ready: !self.busy && !trimmed.isEmpty) {
                if stopping {
                    self.direct.stop()
                } else {
                    if !self.still { self.flights.launch(self.direct.draft) }
                    self.send(self.direct.draft)
                }
            }
        }
        .padding(5)
        .glass(.rect(cornerRadius: Glass.Radius.card, style: .continuous))
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global).integral } action: { self.flights.shell = $0 }
    }

    private func send(_ text: String) {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        if self.direct.send(clean, timetable: self.timetable) {
            self.sent += 1
            self.direct.draft = ""
            self.attachNote = nil
        } else {
            self.flights.cancel()
        }
    }
}
