import SwiftUI
import UniformTypeIdentifiers

/// Primary phone conversation: instant local chat & history, plus live computer-task progress,
/// Work Plan Card, and approval cards whenever a task is dispatched to the connected computer.
struct DirectChatPane: View {
    @Bindable var direct: PinkieDirectChat
    let timetable: Timetable
    var member: PinkieMembership?
    var cards: PinkieCards? = nil
    var plan: PinkieWorkPlanStore? = nil
    var computerConnected = false
    var activeTask: DispatchedComputerTask? = nil
    var computerStatus: String? = nil
    var onPlans: (GrowFrom) -> Void = { _ in }
    var onOpenCard: (PinkieCard) -> Void = { _ in }
    var onOpenScreen: () -> Void = {}
    var onStopComputerTask: () -> Void = {}
    let onSchedule: () -> Void
    let onComputers: () -> Void

    @State private var flights = SendFlights()
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var attachNote: String?
    @State private var pickingNotice = false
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
    private var hasPendingCard: Bool {
        guard let cards = self.cards, self.computerConnected else { return false }
        return !cards.commands.isEmpty || !cards.waiting.isEmpty
    }
    private var isEmpty: Bool {
        self.direct.messages.isEmpty
            && self.direct.local.reading == nil
            && !self.busy
            && self.direct.streamingText?.isEmpty != false
            && self.activeTask == nil
    }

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
                if self.computerConnected, let cards = self.cards {
                    let more = cards.commands.count + cards.waiting.count - 1
                    if more > 0 {
                        Text("还有 \(more) 件等你")
                            .font(.caption)
                            .foregroundStyle(Glass.inkSoft)
                            .arrives(still: self.still)
                            .onPage(.chat)
                    }
                    if let command = cards.commands.first {
                        CommandCard(cards: cards, command: command).id(command.id).arrives(still: self.still).onPage(.chat)
                    } else if let card = cards.waiting.first {
                        CardPreview(cards: cards, card: card) { self.onOpenCard(card) }.id(card.id).arrives(still: self.still).onPage(.chat)
                    }
                }
                RibbonDock(
                    folded: self.$folded,
                    touch: self.touch,
                    ongoing: self.busy || self.direct.local.reading != nil || self.activeTask != nil || self.hasPendingCard,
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
        .flightOverlay(self.flights)
        .sheet(isPresented: self.$pickingNotice) {
            if let todos = self.direct.todos {
                NoticeSheet(direct: self.direct, todos: todos, timetable: self.timetable)
                    .presentationDetents([.medium, .large])
            }
        }
        .onChange(of: self.direct.messages.count) {
            self.flights.claim(self.direct.messages.last { $0.role.lowercased() == "user" }?.id)
        }
    }

    private var emptyStage: some View {
        ScrollView {
            VStack(spacing: 14) {
                Text(self.computerConnected ? "直接和碧琪聊，需要电脑时会自动派给电脑做" : "直接在这里和碧琪聊天，无需等待连接电脑")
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
                    self.chip(self.computerConnected ? "看电脑屏幕" : "连接电脑", action: self.computerConnected ? self.onOpenScreen : self.onComputers)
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

    private var activeDirectPlan: PinkieWorkPlan? {
        if let task = self.activeTask { return self.plan?.directPlan(taskKey: task.id.uuidString) }
        guard let last = self.direct.messages.last, last.fromComputer == true else { return nil }
        return self.plan?.directPlan(taskKey: last.runKey, settledAt: last.timestampMs)
    }

    private func directPlanSlot(messages: [DirectChatMessage], activePlan: PinkieWorkPlan?) -> Int? {
        guard activePlan != nil else { return nil }
        let hasLiveTail = self.activeTask != nil || self.direct.local.reading != nil
            || self.direct.sending || self.direct.streamingText?.isEmpty == false
        if hasLiveTail { return messages.count }
        if messages.last?.fromComputer == true { return messages.count - 1 }
        return messages.count
    }

    @ViewBuilder
    private var directThreadRows: some View {
        let messages = self.direct.messages
        let activePlan = self.activeDirectPlan
        let planSlot = self.directPlanSlot(messages: messages, activePlan: activePlan)
        LazyVStack(spacing: 10) {
            ForEach(Array(messages.enumerated()), id: \.element.id) { index, message in
                if planSlot == index, let activePlan {
                    MobilePlanCard(plan: activePlan, running: self.activeTask != nil)
                }
                self.row(message)
            }
            if planSlot == messages.count, let activePlan {
                MobilePlanCard(plan: activePlan, running: self.activeTask != nil, controls: self.taskControls)
            }
            if let live = self.direct.streamingText, !live.isEmpty {
                Said(text: live, done: false)
            } else if self.direct.sending {
                ReplyPaper {
                    HStack(spacing: 8) {
                        ProgressView().controlSize(.mini).tint(Glass.accent)
                        Text("正在落笔构思…").foregroundStyle(Glass.inkSoft)
                    }
                }
                .bubbleRow(mine: false)
            }
            if activePlan == nil, let task = self.activeTask {
                self.computerTaskCard(task)
            }
            if self.direct.local.reading != nil {
                HStack(spacing: 10) {
                    ProgressView().controlSize(.mini).tint(Glass.rose)
                    Text("正在阅读").font(.song(16, .semibold)).foregroundStyle(Glass.ink)
                    Spacer()
                    Button("停止") { self.direct.local.cancel() }.buttonStyle(.plain).foregroundStyle(Glass.inkSoft)
                }.frame(minHeight: 48).padding(.horizontal, 16).letterPaper()
            }
        }
        .padding(.horizontal, 14)
        .padding(.top, 12)
        .padding(.bottom, 22)
        Color.clear.frame(height: 1).id(Self.end)
    }

    private var directScrollCanvas: some View {
        ScrollView {
            self.directThreadRows
        }
        .defaultScrollAnchor(.bottom)
        .fadeEdges(clear: self.underBar > 0 ? max(0, self.underBar - 4) : 0, covering: self.covering)
        .contentMargins(.top, self.underBar, for: .scrollContent)
        .scrollDismissesKeyboard(.interactively)
        .scrollBounceBehavior(.always)
        .simultaneousGesture(TapGesture().onEnded {
            if self.composing { self.dismissInput() }
        })
    }

    private func directScrollFollow(_ page: ScrollViewProxy) -> some View {
        self.directScrollCanvas
            .onChange(of: self.composing) { _, up in
                guard up, !self.reading else { return }
                Task { @MainActor in
                    try? await Task.sleep(for: .milliseconds(90))
                    if !self.reading { page.scrollTo(Self.end, anchor: .bottom) }
                }
            }
            .onChange(of: self.covering) {
                if !self.reading && !self.scrolling {
                    page.scrollTo(Self.end, anchor: .bottom)
                }
            }
            .onChange(of: self.direct.messages.count) {
                if !self.reading && !self.scrolling {
                    self.lastStreamScroll = Date()
                    page.scrollTo(Self.end, anchor: .bottom)
                }
            }
            .onChange(of: self.direct.local.reading) {
                if !self.reading && !self.scrolling {
                    page.scrollTo(Self.end, anchor: .bottom)
                }
            }
            .onChange(of: self.activeTask?.id) {
                if !self.reading && !self.scrolling {
                    page.scrollTo(Self.end, anchor: .bottom)
                }
            }
    }

    private func directScrollTrack(_ page: ScrollViewProxy) -> some View {
        self.directScrollFollow(page)
            .onChange(of: self.plan?.plan) {
                if !self.reading && !self.scrolling {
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

    private var thread: some View {
        ScrollViewReader { page in
            self.directScrollTrack(page)
        }
    }

    private var taskControls: PlanTaskControls? {
        guard let task = self.activeTask else { return nil }
        return PlanTaskControls(
            startedAt: task.startedAt,
            status: self.computerStatus,
            onOpenScreen: self.onOpenScreen,
            onStop: self.onStopComputerTask
        )
    }

    private func computerTaskCard(_ task: DispatchedComputerTask) -> some View {
        ReplyPaper {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.mini).tint(Glass.rose)
                    Text(task.title)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Glass.ink)
                        .lineLimit(1)
                }
                self.taskControls
            }
        }
        .bubbleRow(mine: false)
    }

    @ViewBuilder
    private func row(_ message: DirectChatMessage) -> some View {
        let mine = message.role.lowercased() == "user"
        if mine {
            MyWords(text: message.text)
                .flightTarget(self.flights, row: message.id)
                .bubbleRow(mine: true)
        } else if let paper = message.computerPaper {
            ComputerPaperRow(paper: paper) { change in
                self.direct.sendRevision(PaperEntry(id: message.id, paper: paper), request: change)
            }
        } else {
            Said(text: message.text, done: true, fromComputer: message.fromComputer == true)
        }
    }

    private var composer: some View {
        let trimmed = self.direct.draft.trimmingCharacters(in: .whitespacesAndNewlines)
        let stopping = self.busy
        return HStack(alignment: .bottom, spacing: 4) {
            Button {
                self.dismissInput()
                if self.direct.todos == nil {
                    self.attachNote = "请先登录碧琪。"
                } else {
                    self.pickingNotice = true
                }
            } label: {
                PocketGlyph("plus", 22).font(.system(size: 19, weight: .medium)).frame(width: 46, height: 46)
            }
            .foregroundStyle(Glass.ink)
            .accessibilityLabel("添加文件和常用工具")
            TextField(self.activeTask == nil ? "和碧琪聊聊…" : "电脑在处理，可以继续聊…", text: self.$direct.draft, axis: .vertical)
                .focused(self.$composing)
                .lineLimit(1...6)
                .padding(.vertical, 12)
                .onGeometryChange(for: CGRect.self) { $0.frame(in: .global).integral } action: { self.flights.field = $0 }
                .onChange(of: self.direct.draft) {
                    if self.attachNote != nil { self.attachNote = nil }
                }
            if self.composing {
                Button { self.dismissInput() } label: {
                    Image(systemName: "keyboard.chevron.compact.down")
                        .font(.system(size: 16, weight: .medium))
                        .foregroundStyle(Glass.inkSoft)
                        .frame(width: 36, height: 46)
                        .contentShape(.rect)
                }
                .buttonStyle(Jelly(down: 0.88))
                .accessibilityLabel("收起键盘")
                .transition(.opacity)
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

private struct PaperCopy: FileDocument {
    static var readableContentTypes: [UTType] { [.plainText] }
    let bytes: Data

    init(_ paper: ComputerPaper) { self.bytes = Data(paper.content.utf8) }
    init(configuration: ReadConfiguration) throws {
        guard let bytes = configuration.file.regularFileContents else { throw CocoaError(.fileReadCorruptFile) }
        self.bytes = bytes
    }
    func fileWrapper(configuration _: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: self.bytes)
    }
}

struct ComputerPaperRow: View {
    let paper: ComputerPaper
    var embedded = false
    let onRevise: (String) -> String?
    @State private var editing = false
    @State private var change = ""
    @State private var expanded = false
    @State private var saving = false
    @State private var note = ""
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        if self.embedded {
            self.contents
        } else {
            self.contents.letterPaper()
        }
    }

    private var contents: some View {
        VStack(alignment: .leading, spacing: 6) {
            if !self.embedded { self.header }
            if self.expanded || self.embedded {
                Text(verbatim: self.paper.content.trimmingCharacters(in: .newlines))
                    .font(.song(16, .regular)).lineSpacing(6).foregroundStyle(Glass.ink).textSelection(.enabled)
                self.actions
                if !self.note.isEmpty { Text(self.note).font(.footnote).foregroundStyle(Glass.inkSoft) }
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 8)
        .fileExporter(isPresented: self.$saving, document: PaperCopy(self.paper), contentType: .plainText, defaultFilename: self.paper.name + ".txt") { result in
            switch result {
            case .success: self.note = "已保存"
            case .failure: self.note = "保存失败，请重试"
            }
        }
    }

    private var header: some View {
        Button {
            withAnimation(self.still ? nil : .easeOut(duration: 0.2)) { self.expanded.toggle() }
        } label: {
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text(self.paper.name).font(.song(17, .semibold)).foregroundStyle(Glass.ink)
                    Spacer()
                    Text("TXT").font(.caption2)
                    Image(systemName: self.expanded ? "chevron.up" : "chevron.down").font(.caption)
                }.frame(minHeight: 44)
                if !self.expanded {
                    Text(verbatim: self.paper.content).font(.song(16, .regular)).lineLimit(2)
                        .multilineTextAlignment(.leading).padding(.bottom, 8)
                }
            }.foregroundStyle(Glass.inkSoft).contentShape(.rect)
        }.buttonStyle(.plain).accessibilityHint(self.expanded ? "收起正文" : "展开正文")
    }

    @ViewBuilder private var actions: some View {
        if self.editing {
            TextField("想怎么改？", text: self.$change)
                .padding(12).background(Glass.cell, in: .capsule)
                .onChange(of: self.change) { self.note = "" }
            Text("正文和要求 · 电脑与在线模型").font(.footnote).foregroundStyle(Glass.inkSoft)
            HStack {
                Button("取消") { self.editing = false; self.note = "" }.foregroundStyle(Glass.inkSoft)
                Spacer()
                Button("发送给电脑") {
                    if let problem = self.onRevise(self.change) {
                        self.note = problem
                    } else {
                        self.editing = false
                        self.change = ""
                    }
                }.disabled(self.change.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }.frame(minHeight: 44).buttonStyle(.plain).foregroundStyle(Glass.primary)
        } else {
            HStack {
                Button("改一版") { self.editing = true; self.note = "" }
                Spacer()
                Button("保存副本") { self.note = ""; self.saving = true }
            }.frame(minHeight: 44).buttonStyle(.plain).foregroundStyle(Glass.primary)
        }
    }
}
