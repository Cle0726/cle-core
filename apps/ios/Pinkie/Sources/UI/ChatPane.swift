import OpenClawChatUI
import OpenClawProtocol
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// Nothing said yet and nothing going on.
@MainActor
func isBlank(_ chat: OpenClawChatViewModel) -> Bool {
    !chat.isLoading && chat.pendingRunCount == 0 && chat.streamingAssistantText?.isEmpty != false && shown(chat).isEmpty
}

@MainActor
private func shown(_ chat: OpenClawChatViewModel) -> [OpenClawChatMessage] {
    visibleChatMessages(chat.messages)
}

/// Filters internal/empty records and collapses adjacent exact-duplicate assistant replies within the same turn.
func visibleChatMessages(_ messages: [OpenClawChatMessage]) -> [OpenClawChatMessage] {
    let filtered = messages.filter { ["user", "assistant"].contains($0.role.lowercased()) && !isInternal($0) && (!words($0).isEmpty || !pictures($0).isEmpty || !sentFiles($0).isEmpty) }
    var collapsed: [OpenClawChatMessage] = []
    collapsed.reserveCapacity(filtered.count)
    for message in filtered {
        if message.role.lowercased() == "assistant",
           let previous = collapsed.last,
           previous.role.lowercased() == "assistant",
           pictures(message).isEmpty, pictures(previous).isEmpty,
           sentFiles(message).isEmpty, sentFiles(previous).isEmpty
        {
            let currentText = words(message)
            if !currentText.isEmpty, currentText == words(previous) {
                continue
            }
        }
        collapsed.append(message)
    }
    return collapsed
}

/// Places the mobile work plan card right before live progress while running, or right before the final reply once done.
func planInsertionIndex(rows: [OpenClawChatMessage], hasPlan: Bool, hasLiveTail: Bool) -> Int? {
    guard hasPlan else { return nil }
    if hasLiveTail { return rows.count }
    if let last = rows.last, last.role.lowercased() == "assistant" {
        return rows.count - 1
    }
    return rows.count
}

/// The conversation fills the page; bar and composer float over it. A blank chat links back to sessions.
struct ChatPane: View {
    @Bindable var chat: OpenClawChatViewModel
    let cards: PinkieCards
    let memory: PinkieMemory
    var plan: PinkieWorkPlanStore? = nil
    var connected = true
    var member: PinkieMembership?
    var onPlans: (GrowFrom) -> Void = { _ in }
    let onOpen: (PinkieCard) -> Void
    let onChats: () -> Void
    let onSchedule: () -> Void
    var operating = false
    var controlLabel: String? = nil
    private var busy: Bool { self.operating || self.chat.pendingRunCount > 0 }
    @State private var touch = RibbonDrag()
    @State private var flights = SendFlights()
    @State private var reading = false
    @Environment(\.roomKeeping) private var keeping
    @Environment(\.roomLinks) private var links
    /// A side chat starts empty: it says its name and offers a first line.
    private var side: PinkieRoom? { self.links?.rooms.first { $0.key == self.chat.sessionKey } }
    /// The line to come back to once this conversation has loaded.
    @State private var returning: Double?
    @State private var folded = false
    @State private var scrolling = false
    @State private var lastStreamScroll = Date.distantPast
    @State private var runStartedAt: Date?
    @FocusState private var composing: Bool

    @Environment(\.accessibilityReduceMotion) private var still
    @State private var previous: UUID?
    @Environment(\.underBar) private var underBar
    /// How much of the bottom the composer and dock cover.
    @State private var covering: CGFloat = 0
    @State private var delivered: UUID?
    @State private var activeSession: String?
    /// Which picked file is not in the message, and why. Goes with the next change to the composer.
    @State private var refusal: String? = nil

    private static var end: String { "end" }
    private var rows: [OpenClawChatMessage] { shown(self.chat) }
    /// A new line comes up from below.
    private var rise: AnyTransition { self.still ? .opacity : .move(edge: .bottom).combined(with: .opacity) }

    private func dismissInput() {
        self.composing = false
        dismissPinkieKeyboard()
    }

    /// A fresh side chat. Its first line is not offered over something already typed.
    private func opening(_ room: PinkieRoom) -> some View {
        let clear = self.chat.input.isEmpty && self.chat.attachments.isEmpty
        let send: (String) -> Void = { words in
            self.chat.input = words
            self.refusal = sendDraft(self.chat)
        }
        return ScrollView {
            RoomEmpty(room: room, onOpener: clear ? send : nil)
        }
        .contentMargins(.top, self.underBar, for: .scrollContent)
        .scrollDismissesKeyboard(.interactively)
        .scrollBounceBehavior(.always)
        .contentShape(.rect)
        .simultaneousGesture(TapGesture().onEnded {
            if self.composing { self.dismissInput() }
        })
    }

    var body: some View {
        Group {
            if isBlank(self.chat) {
                if let room = self.side {
                    self.opening(room)
                } else {
                    ScrollView {
                        Button(action: self.onChats) {
                            Label("查看历史会话", image: "Pocket-bubble.left.and.bubble.right")
                                .font(.subheadline).padding(.horizontal, 18).frame(height: 46).glass(.capsule)
                        }
                        .buttonStyle(Jelly())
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
            } else {
                self.thread
            }
        }
        .onChange(of: self.chat.sessionKey) {
            self.reading = false
            self.touch.fraction = nil
            self.scrolling = false
            self.folded = self.busy || self.composing
        }
        .onChange(of: self.busy, initial: true) {
            self.folded = self.busy || self.reading || self.composing
        }
        .onChange(of: self.composing) { self.folded = self.busy || self.composing || self.reading }
        .onPage(.chat)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 10) {
                // Lines that come and go sit above the card, so its buttons stay where they are.
                let more = self.cards.commands.count + self.cards.waiting.count - 1
                if more > 0 { Text("还有 \(more) 件等你").font(.caption).foregroundStyle(Glass.inkSoft).arrives(still: self.still).onPage(.chat) }
                SendProblem(chat: self.chat, refusal: self.refusal).onPage(.chat)
                if let member = self.member { UsageNotice(member: member, action: self.onPlans).arrives(still: self.still).onPage(.chat) }
                if let command = self.cards.commands.first {
                    CommandCard(cards: self.cards, command: command).id(command.id).arrives(still: self.still).onPage(.chat)
                } else if let card = self.cards.waiting.first {
                    CardPreview(cards: self.cards, card: card) { self.onOpen(card) }.id(card.id).arrives(still: self.still).onPage(.chat)
                }
                RibbonDock(folded: self.$folded, touch: self.touch, ongoing: self.chat.pendingRunCount > 0 || !self.cards.waiting.isEmpty || !self.cards.commands.isEmpty, keyboardUp: self.composing, onSchedule: self.onSchedule) {
                    Composer(chat: self.chat, memory: self.memory, flights: self.flights, refusal: self.$refusal, composing: self.$composing)
                }
            }
            .padding(.horizontal, 14)
            .padding(.bottom, 8)
            // Whatever comes or goes here moves its neighbours instead of jumping them.
            .animation(self.still ? Motion.fade : Motion.travel, value: self.standing)
            .onGeometryChange(for: CGFloat.self) { $0.size.height.rounded() } action: { next in
                if !self.scrolling, abs(self.covering - next) >= 2 { self.covering = next }
            }
        }
        .task(id: "\(self.connected):\(self.chat.sessionKey)") {
            self.plan?.select(sessionKey: self.chat.sessionKey)
            guard self.connected else { return }
            await self.plan?.refresh(sessionKey: self.chat.sessionKey)
        }
        .onChange(of: self.chat.pendingToolCalls) { oldCalls, newCalls in
            self.plan?.applyLiveToolCalls(newCalls, sessionKey: self.chat.sessionKey)
            let hadPlanTool = oldCalls.contains { $0.name == "plan_update" }
            let hasPlanTool = newCalls.contains { $0.name == "plan_update" }
            if hadPlanTool && !hasPlanTool, self.connected {
                let key = self.chat.sessionKey
                Task { await self.plan?.refresh(sessionKey: key) }
            }
        }
        .onChange(of: self.chat.pendingRunCount, initial: true) { _, count in
            if count > 0 {
                if self.runStartedAt == nil { self.runStartedAt = Date() }
            } else {
                self.runStartedAt = nil
                if self.connected {
                    let key = self.chat.sessionKey
                    Task { await self.plan?.refresh(sessionKey: key) }
                }
            }
        }
        .flightOverlay(self.flights)
        // Outside the thread: the first message of a new conversation brings the thread with it.
        .onChange(of: self.rows.count(where: { $0.role.lowercased() == "user" })) {
            self.flights.claim(self.rows.last { $0.role.lowercased() == "user" }?.id.uuidString)
        }
    }

    /// What stands above the composer right now.
    private var standing: String {
        [
            self.cards.commands.first.map { "\($0.id)" } ?? "",
            self.cards.waiting.first.map { "\($0.id)" } ?? "",
            "\(self.cards.commands.count + self.cards.waiting.count)",
            "\((self.member?.usedPercent ?? 0) >= 80)",
            self.refusal ?? "",
            self.chat.errorText ?? "",
        ].joined(separator: "|")
    }

    private var thread: some View {
        ScrollViewReader { page in self.lines(page) }
    }

    private var readingStatus: String {
        guard let name = self.chat.pendingToolCalls.last?.name else { return "正在回复" }
        return handoffLabel(name, self.controlLabel) ?? toolLabel(name)
    }

    @ViewBuilder
    private var threadRows: some View {
        let currentRows = self.rows
        let streaming = liveReply(self.chat.streamingAssistantText, after: currentRows)
        let status = activeWorkLabel(
            pendingRunCount: self.chat.pendingRunCount,
            pendingTools: self.chat.pendingToolCalls,
            streamingText: self.chat.streamingAssistantText,
            controlLabel: self.controlLabel)
        let activePlan = self.plan?.plan.flatMap { $0.items.isEmpty ? nil : $0 }
        let planSlot = planInsertionIndex(
            rows: currentRows,
            hasPlan: activePlan != nil,
            hasLiveTail: streaming != nil || status != nil || self.chat.pendingRunCount > 0)
        LazyVStack(spacing: 10) {
            // Pinkie's finished reply replaces the text that was streaming, so it does not rise twice.
            ForEach(Array(currentRows.enumerated()), id: \.element.id) { index, message in
                if planSlot == index, let activePlan {
                    MobilePlanCard(plan: activePlan, running: self.chat.pendingRunCount > 0)
                        .transition(self.rise)
                }
                MessageRow(message: message, flights: self.flights)
                    .id(message.id)
                    // A message that flew in is already in place.
                    .transition(message.role.lowercased() == "user" && !self.flights.flying ? self.rise : .identity)
            }
            if planSlot == currentRows.count, let activePlan {
                MobilePlanCard(plan: activePlan, running: self.chat.pendingRunCount > 0)
                    .transition(self.rise)
            }
            if let text = streaming {
                RoomReply(text: text) { Said(text: $0, done: false) }.transition(self.rise)
            }
            if let status {
                LiveWorkPill(
                    status: status,
                    startedAt: self.runStartedAt,
                    activeTool: !self.chat.pendingToolCalls.isEmpty
                )
                .bubbleRow(mine: false)
                .transition(self.still ? .opacity : .scale(scale: 0.88, anchor: UnitPoint(x: 0.15, y: 0)).combined(with: .opacity))
            }
        }
        .scrollTargetLayout()
        .padding(.horizontal, 14)
        .padding(.top, 12)
        .padding(.bottom, 22)
        Color.clear.frame(height: 1).id(Self.end)
    }

    private func scrollCanvas(_ page: ScrollViewProxy) -> some View {
        ScrollView {
            self.threadRows
        }
        .task(id: self.chat.pendingRunCount > 0) {
            let assistant = self.rows.last { $0.role == "assistant" }?.id
            if self.chat.pendingRunCount > 0 {
                self.previous = assistant
                self.activeSession = self.chat.sessionKey
            } else if self.activeSession == self.chat.sessionKey {
                self.activeSession = nil
                guard let assistant, assistant != self.previous, self.chat.errorText == nil, !self.chat.isLoading else { return }
                self.delivered = assistant
            }
        }
        .sensoryFeedback(.success, trigger: self.delivered)
        // Where each conversation was left while reading further up, so it opens there again.
        .onScrollTargetVisibilityChange(idType: UUID.self, threshold: 0.1) { visible in
            guard self.returning == nil, !self.chat.isLoading else { return }
            if !self.reading {
                if self.keeping?.places[self.chat.sessionKey] != nil {
                    self.keeping?.places[self.chat.sessionKey] = nil
                }
                return
            }
            let top = self.rows.first { visible.contains($0.id) }?.timestamp
            if self.keeping?.places[self.chat.sessionKey] != top {
                self.keeping?.places[self.chat.sessionKey] = top
            }
        }
        .onChange(of: self.chat.sessionKey) { self.returning = self.keeping?.places[self.chat.sessionKey] }
        .task(id: self.returning != nil && !self.rows.isEmpty) {
            guard let place = self.returning, !self.rows.isEmpty else { return }
            // The new lines are laid out first.
            try? await Task.sleep(for: .milliseconds(80))
            if let line = self.rows.first(where: { $0.timestamp == place }) {
                self.reading = true
                page.scrollTo(line.id, anchor: .top)
            }
            self.returning = nil
        }
    }

    private func scrollTriggers(_ page: ScrollViewProxy, toLatest: @escaping () -> Void) -> some View {
        self.scrollCanvas(page)
            // What was just said is always brought up; the rest only while the newest line is in sight.
            .onChange(of: self.rows.count(where: { $0.role.lowercased() == "user" })) { toLatest() }
            .onChange(of: self.rows.count) {
                if !self.reading && !self.scrolling {
                    self.lastStreamScroll = Date()
                    page.scrollTo(Self.end, anchor: .bottom)
                }
            }
            .onChange(of: self.chat.pendingRunCount) {
                if !self.reading && !self.scrolling {
                    self.lastStreamScroll = Date()
                    page.scrollTo(Self.end, anchor: .bottom)
                }
            }
            .onChange(of: self.composing) { _, up in
                guard up, !self.reading else { return }
                Task { @MainActor in
                    try? await Task.sleep(for: .milliseconds(90))
                    if !self.reading { page.scrollTo(Self.end, anchor: .bottom) }
                }
            }
    }

    private func scrollLiveFollow(_ page: ScrollViewProxy, toLatest: @escaping () -> Void) -> some View {
        self.scrollTriggers(page, toLatest: toLatest)
            .onChange(of: self.covering) {
                if !self.reading && !self.scrolling {
                    page.scrollTo(Self.end, anchor: .bottom)
                }
            }
            .onChange(of: self.chat.pendingToolCalls.count) {
                if !self.reading && !self.scrolling {
                    self.lastStreamScroll = Date()
                    page.scrollTo(Self.end, anchor: .bottom)
                }
            }
            .onChange(of: self.plan?.plan) {
                if !self.reading && !self.scrolling {
                    self.lastStreamScroll = Date()
                    page.scrollTo(Self.end, anchor: .bottom)
                }
            }
            .onChange(of: self.chat.streamingAssistantText) {
                guard !self.reading, !self.scrolling else { return }
                let now = Date()
                if now.timeIntervalSince(self.lastStreamScroll) >= 0.12 {
                    self.lastStreamScroll = now
                    page.scrollTo(Self.end, anchor: .bottom)
                }
            }
    }

    private func scrollTracking(_ page: ScrollViewProxy, toLatest: @escaping () -> Void) -> some View {
        self.scrollLiveFollow(page, toLatest: toLatest)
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
            .overlay(alignment: .bottom) {
                self.backToLatestOverlay(toLatest: toLatest)
            }
    }

    private func backToLatestOverlay(toLatest: @escaping () -> Void) -> some View {
        // Only the button animates. An animation around the scroll itself froze the app halfway:
        // the lazy rows change height as they come in, and the moving target never settled.
        ZStack {
            if self.reading {
                Button(action: toLatest) {
                    HStack(spacing: 7) {
                        if self.chat.pendingRunCount > 0 {
                            Circle().fill(Glass.good).frame(width: 7, height: 7)
                            Text(self.readingStatus)
                        }
                        Text("回到最新")
                        PocketGlyph("arrow.down", 17)
                    }.font(.footnote.weight(.medium)).foregroundStyle(Glass.ink)
                        .padding(.horizontal, 14).frame(height: 44).glass(.capsule)
                }
                .buttonStyle(Jelly())
                .padding(.bottom, 10)
                .transition(self.still ? .opacity : .scale.combined(with: .opacity))
            }
        }
        .animation(self.still ? .easeOut(duration: 0.2) : .spring(response: 0.3, dampingFraction: 0.75), value: self.reading)
    }

    private func lines(_ page: ScrollViewProxy) -> some View {
        let toLatest = {
            self.reading = false
            self.touch.fraction = nil
            self.folded = self.busy || self.composing
            page.scrollTo(Self.end, anchor: .bottom)
        }
        return self.scrollTracking(page, toLatest: toLatest)
            .defaultScrollAnchor(.bottom)
            .fadeEdges(clear: self.underBar > 0 ? max(0, self.underBar - 4) : 0, covering: self.covering)
            .contentMargins(.top, self.underBar, for: .scrollContent)
            .scrollDismissesKeyboard(.interactively)
            .scrollBounceBehavior(.always)
            .simultaneousGesture(TapGesture().onEnded {
                if self.composing { self.dismissInput() }
            })
            .overlay {
                if self.rows.isEmpty, self.chat.pendingRunCount == 0, self.chat.isLoading {
                    HistoryStage().transition(.opacity).allowsHitTesting(false)
                }
            }
    }
}

private struct HistoryStage: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var glow = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                ProgressView().controlSize(.small)
                Text("正在读取对话…").font(.subheadline.weight(.medium))
            }
            VStack(alignment: .leading, spacing: 9) {
                Capsule().fill(Glass.picked).frame(width: 132, height: 24).frame(maxWidth: .infinity, alignment: .trailing)
                Capsule().fill(Glass.fill).frame(height: 12).padding(.trailing, 34)
                Capsule().fill(Glass.fill).frame(height: 12).padding(.trailing, 96)
            }
            .opacity(self.glow || self.still ? 0.96 : 0.48)
            .accessibilityHidden(true)
        }
        .padding(18)
        .glass(.rect(cornerRadius: Glass.Radius.card))
        .padding(.horizontal, 20)
        .onAppear {
            if !self.still { withAnimation(.easeInOut(duration: 0.95).repeatForever()) { self.glow = true } }
        }
    }
}

/// What the computer tells itself in the user's name, as listed in super-pinkie's session-titles.mjs.
private let internalStarts = [
    "[pinkie-",
    "[System]",
    "【自动续接保护】",
    "【压缩续工恢复】",
    "【全局交付真实性门禁】",
    "【档位控制器】",
    "Your previous turn was interrupted by a gateway restart",
    "A background task completed.",
    "Continue the OpenClaw runtime event",
    "Before accepting the previous final answer, apply this revision request",
    "[Internal task completion event]",
    "Pre-compaction memory flush",
    "Read HEARTBEAT.md if it exists",
    "<<<BEGIN_OPENCLAW_INTERNAL_CONTEXT>>>",
    "\u{2063}",
]

func isInternal(_ text: String) -> Bool {
    let said = text.drop { $0.isWhitespace }.replacing(/^\[\w{3} \d{4}-[^\]]{6,34}\]\s*/, with: "")
    return internalStarts.contains { said.hasPrefix($0) }
}

func isInternal(_ message: OpenClawChatMessage) -> Bool {
    message.role.lowercased() == "user" && message.content.contains { ($0.type ?? "text") == "text" && isInternal($0.text ?? "") }
}

func words(_ message: OpenClawChatMessage) -> String {
    let text = message.content.filter { ($0.type ?? "text") == "text" }.compactMap(\.text).joined(separator: "\n")
    return PinkieChatText.clean(text)
}

private func pictures(_ message: OpenClawChatMessage) -> [Data] {
    message.content.filter { $0.type == "image" }.compactMap { ($0.content?.value as? String).flatMap { Data(base64Encoded: $0) } }
}

/// The reply still being written, or nil. The computer saves a turn's sentences one by one, before the
/// run ends, while the live text keeps adding them up: none of them may show twice.
func liveReply(_ streaming: String?, after messages: [OpenClawChatMessage]) -> String? {
    guard let streaming, !streaming.isEmpty else { return nil }
    let turn = messages.reversed().prefix { $0.role.lowercased() != "user" }.reversed()
    let saved = turn.filter { $0.role.lowercased() == "assistant" }.map { words($0) }
    let live = PinkieChatText.clean(streaming)
    let rest = withoutSavedNarration(live, saved: saved)
    if rest == live { return streaming }
    return rest.isEmpty ? nil : rest
}

/// What is left of live text once the sentences already saved are taken out. The live copy can hold one
/// sentence, every sentence so far, or the part of the newest one that has arrived, so any run of saved
/// sentences may be the match. Spaces and line breaks are ignored: the two copies join sentences
/// differently. The same as `withoutSavedNarration` in the web chat.
func withoutSavedNarration(_ text: String, saved: [String]) -> String {
    func dense(_ value: String) -> [Unicode.Scalar] { Array(value.unicodeScalars).filter { !$0.properties.isWhitespace } }
    let live = dense(text)
    let lines = saved.map { dense($0) }.filter { !$0.isEmpty }
    guard !live.isEmpty, !lines.isEmpty else { return text }
    for first in lines.indices {
        var run: [Unicode.Scalar] = []
        for last in first..<lines.count {
            run += lines[last]
            let newest = last == lines.count - 1
            if run == live || ((first == 0 || newest) && run.starts(with: live)) { return "" }
            if !live.starts(with: run) { break }
            if newest {
                // New words follow: skip exactly the saved characters, spaces aside.
                var left = run.count
                var cut = text.unicodeScalars.startIndex
                while left > 0, cut < text.unicodeScalars.endIndex {
                    if !text.unicodeScalars[cut].properties.isWhitespace { left -= 1 }
                    text.unicodeScalars.formIndex(after: &cut)
                }
                let tail = text.unicodeScalars[cut...].drop { $0.properties.isWhitespace }
                return String(String.UnicodeScalarView(tail))
            }
        }
    }
    return text
}

/// Messages the computer itself wrote into the chat, e.g. "a watched window changed".
func automaticNote(_ text: String) -> String? {
    // The answer to a question, sent in the computer's own wording: show only what was chosen.
    if let answer = text.firstMatch(of: /^(?:\[[^\]]{6,40}\]\s*)?【回答(?:碧琪的)?提问】[^\n]*\n([\s\S]+)/) {
        return String(answer.1.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "我的选择：", with: "你选了：")
            .replacingOccurrences(of: "我的想法：", with: "你回答：")
            .replacingOccurrences(of: "\n", with: "，")
            .prefix(80))
    }
    guard let found = text.firstMatch(of: /^(?:\[[^\]]{6,40}\]\s*)?【(盯着|确认卡|卡片回复|接着做|每日早报|每日晚报)】([^\n]*)/) else { return nil }
    if found.1 == "接着做" { return "重启后接着做" }
    if found.1 == "每日早报" || found.1 == "每日晚报" { return String(found.1) }
    return String(found.2.prefix { $0 != "。" }.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "用户", with: "你").prefix(40))
}

func toolLabel(_ name: String?) -> String {
    switch name {
    case nil: "正在想"
    case "computer", "computer_flow": "正在操作电脑"
    case "app_browser", "browser", "web_fetch": "正在看网页"
    case "pinkie_search", "web_search": "正在搜索"
    case "exec", "process", "bash": "正在运行命令"
    case "read", "code_search": "正在查看文件"
    case "memory_search", "memory_get": "正在回忆"
    case "write", "edit", "apply_patch", "code_edit": "正在改文件"
    case "clekk_memory": "正在整理手机记忆"
    case "image_generate", "imagegen": "正在画图"
    case "phone_card": "正在写确认卡"
    case "daily_briefing": "正在写早晚报"
    case "school_timetable": "正在看课表"
    case "plan_update": "正在更新计划"
    default: "正在干活"
    }
}

private func handoffLabel(_ name: String, _ control: String?) -> String? {
    ["computer", "computer_flow", "app_browser", "browser"].contains(name) ? control : nil
}

/// Shows real tool progress even while the assistant is streaming text at the same time.
func activeWorkLabel(pendingRunCount: Int, pendingTools: [OpenClawChatPendingToolCall], streamingText: String?, controlLabel: String? = nil) -> String? {
    let last = pendingTools.last
    return activeWorkLabel(
        pendingRunCount: pendingRunCount,
        toolName: last?.name,
        toolArgs: last?.args?.value,
        streamingText: streamingText,
        controlLabel: controlLabel
    )
}

func activeWorkLabel(pendingRunCount: Int, toolName: String?, toolArgs: Any?, streamingText: String?, controlLabel: String? = nil) -> String? {
    guard pendingRunCount > 0 else { return nil }
    if let toolName { return handoffLabel(toolName, controlLabel) ?? toolStatusLabel(name: toolName, args: toolArgs) }
    if streamingText?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false { return nil }
    return controlLabel ?? "正在想"
}

func memoryAction(_ call: OpenClawChatPendingToolCall?) -> String? {
    guard call?.name == "clekk_memory", let args = argDict(call?.args?.value) else { return nil }
    return argText(args, "action")
}

func toolStatusLabel(_ call: OpenClawChatPendingToolCall?) -> String {
    guard let call else { return "正在想" }
    return toolStatusLabel(name: call.name, args: call.args?.value)
}

func toolStatusLabel(name: String?, args: Any?) -> String {
    guard let name else { return "正在想" }
    if let dict = argDict(args), let custom = argText(dict, "pinkieStatus", limit: 48) {
        return custom
    }
    if name == "clekk_memory", let args = argDict(args), let action = argText(args, "action"),
       action == "search" || action == "list" { return "正在回忆" }
    let base = toolLabel(name)
    guard let dict = argDict(args), let detail = toolDetail(name, args: dict), !detail.isEmpty else {
        return base
    }
    return "\(base) · \(detail)"
}

private func argDict(_ value: Any?) -> [String: Any]? {
    if let dict = value as? [String: AnyCodable] { return dict.mapValues(\.value) }
    if let dict = value as? [String: Any] { return dict }
    return nil
}

private func argCount(_ value: Any?) -> Int? {
    if let array = value as? [AnyCodable] { return array.count }
    if let array = value as? [Any] { return array.count }
    return nil
}

private func argText(_ dict: [String: Any], _ key: String, limit: Int = 20) -> String? {
    guard let raw = dict[key] as? String else { return nil }
    let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    return clean.isEmpty ? nil : String(clean.prefix(limit))
}

private func toolDetail(_ name: String, args: [String: Any]) -> String? {
    switch name {
    case "computer_flow":
        let op = argText(args, "do") ?? "run"
        let flow = argText(args, "name")
        let count = argCount(args["steps"])
        if op == "run_flow", let flow { return "流程 \(flow)" }
        if op == "save_flow", let flow { return "保存流程 \(flow)" }
        if op == "flows" { return "查找已存流程" }
        if let count, count > 1 { return "连做 \(count) 步" }
        return nil
    case "computer":
        let action = argText(args, "action")
        let nested = argDict(args["arguments"])
        let count = argCount(nested?["steps"])
        let appName = nested.flatMap { argText($0, "name") }
        if let action, ["run_steps", "hotkey", "press_key", "click"].contains(action), argText(args, "outputFile") != nil { return "保存并核对文件" }
        if action == "run_steps", let count, count > 0 { return "连做 \(count) 步" }
        if action == "launch_app", let appName { return "打开 \(appName)" }
        if action == "get_window_state" || action == "get_desktop_state" { return "识别画面" }
        if action == "verify_state" { return "核验结果" }
        return nil
    case "app_browser":
        switch argText(args, "action") {
        case "open", "navigate": return "打开网页"
        case "click": return "点击网页"
        case "type", "fill": return "填写内容"
        case "snapshot", "read", "screenshot": return "读取页面"
        default: return nil
        }
    case "clekk_memory":
        switch argText(args, "action") {
        case "remember": return "保存"
        case "forget": return "删除"
        case "search", "list": return "查询"
        default: return nil
        }
    default:
        return nil
    }
}

private struct MessageRow: View {
    let message: OpenClawChatMessage
    let flights: SendFlights

    var body: some View {
        let files = sentFiles(self.message)
        let text = caption(words(self.message), with: files)
        let mine = self.message.role.lowercased() == "user"
        if mine, let note = automaticNote(text) {
            Text(note).font(.caption).foregroundStyle(Glass.inkSoft).frame(maxWidth: .infinity)
        } else {
            VStack(alignment: mine ? .trailing : .leading, spacing: 6) {
                ForEach(Array(pictures(self.message).enumerated()), id: \.offset) { _, data in
                    if let image = UIImage(data: data) { Image(uiImage: image).resizable().scaledToFit().frame(maxHeight: 260).clipShape(.rect(cornerRadius: 10)) }
                }
                ForEach(Array(files.enumerated()), id: \.offset) { _, name in ParcelTag(name: name) }
                if !text.isEmpty {
                    if mine {
                        MyWords(text: text).flightTarget(self.flights, row: self.message.id.uuidString)
                    } else {
                        RoomReply(text: text) { Said(text: $0, done: true) }
                    }
                }
            }
            .bubbleRow(mine: mine)
        }
    }
}

struct Said: View {
    let text: String
    let done: Bool
    var fromComputer = false

    var body: some View {
        let reading = ReplyReading(self.text, fromComputer: self.fromComputer, streaming: !self.done)
        ReplyPaper {
            VStack(alignment: .leading, spacing: 8) {
                if let caption = reading.caption {
                    Text(verbatim: caption)
                        .font(.song(13, .semibold, relativeTo: .footnote))
                        .foregroundStyle(Glass.inkSoft)
                }
                PinkieMarkdown(text: reading.markdown, color: Glass.ink, isComplete: self.done, accent: Glass.rose)
                    .textSelection(.enabled)
            }
        }
        .overlay(alignment: .bottomTrailing) {
            if !self.done { HandoffMark().frame(width: 23, height: 23).offset(x: 8, y: 6) }
        }
        .bubbleRow(mine: false)
    }
}

/// On its own backing: the page scrolls underneath. Its own view, so typing redraws only this line.
private struct SendProblem: View {
    let chat: OpenClawChatViewModel
    let refusal: String?

    var body: some View {
        if let refusal = self.refusal {
            self.line(refusal)
            // Words that did not go are still in the composer: say so.
        } else if let unsent = self.chat.unsentDraft, !(self.chat.input.isEmpty && self.chat.attachments.isEmpty) {
            self.line(unsentLine(refused: unsent.refused, hasFile: self.chat.attachments.contains { !isPicture($0.mimeType) }))
        } else if self.chat.errorText != nil {
            self.line("这条没有完成，请重试。")
        }
    }

    private func line(_ text: String) -> some View {
        Problem(text: text).padding(.horizontal, 16).padding(.vertical, 9).glass(.capsule)
    }
}

private struct Composer: View {
    @Bindable var chat: OpenClawChatViewModel
    let memory: PinkieMemory
    let flights: SendFlights
    @Binding var refusal: String?
    let composing: FocusState<Bool>.Binding
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var preparing = false
    @State private var picked: [PhotosPickerItem] = []
    @State private var choosingPictures = false
    @State private var choosingFiles = false
    /// Words that arrive all at once (a suggestion) light the field for a moment.
    @State private var lit = false

    var body: some View {
        let available = !phoneChat(self.chat.sessionKey) || self.memory.routing == .ready
        let empty = self.chat.input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && self.chat.attachments.isEmpty
        let stopping = showsStop(pendingRuns: self.chat.pendingRunCount, nothingToSend: empty)
        VStack(spacing: 6) {
            if !available {
                Group {
                    switch self.memory.routing {
                    case .unsupported: Text("请升级电脑端，或从顶部切换到电脑主对话")
                    case .failed:
                        Button("无法确认手机记忆 · 轻点重试") { Task { await self.memory.checkRouting() } }.buttonStyle(Jelly())
                    case .idle: Text("正在等待电脑连接…")
                    default: Text("正在确认手机记忆…")
                    }
                }.font(.caption).foregroundStyle(Glass.inkSoft).padding(.top, 5)
            }
            if self.preparing || self.chat.isSending {
                HStack {
                    ProgressView().controlSize(.mini)
                    Text(self.preparing ? "正在准备附件…" : "正在送往电脑…")
                }.font(.caption).foregroundStyle(Glass.inkSoft).transition(.opacity)
            }
            if !self.chat.attachments.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack {
                        ForEach(self.chat.attachments) { file in
                            Button { self.remove(file.id) } label: { Label(String(file.fileName.suffix(10)), image: "Pocket-xmark").font(.footnote).padding(.horizontal, 12).padding(.vertical, 8).background(Glass.cell, in: .capsule) }.buttonStyle(Jelly())
                        }
                    }
                }
                .padding(.horizontal, 8)
            }
            HStack(alignment: .bottom, spacing: 4) {
                Menu {
                    Button { self.choosingPictures = true } label: { Label("图片", image: "Pocket-photo") }
                    Button { self.choosingFiles = true } label: { Label("文件", image: "Pocket-doc") }
                } label: {
                    PocketGlyph("plus", 22).font(.system(size: 19, weight: .medium)).frame(width: 46, height: 46)
                }
                .foregroundStyle(Glass.ink)
                .accessibilityLabel("加图片或文件")
                .disabled(self.preparing)
                TextField("让 Pinkie 做点什么", text: self.$chat.input, axis: .vertical).focused(self.composing).lineLimit(1...6).padding(.vertical, 12)
                    .onGeometryChange(for: CGRect.self) { $0.frame(in: .global).integral } action: { self.flights.field = $0 }
                if self.composing.wrappedValue {
                    Button {
                        self.composing.wrappedValue = false
                        dismissPinkieKeyboard()
                    } label: {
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
                SendButton(stopping: stopping, ready: available && !empty && !self.preparing && !self.chat.isSending) { if stopping { self.chat.abort() } else { self.send() } }
            }
        }
        .padding(5)
        .glass(.rect(cornerRadius: Glass.Radius.card, style: .continuous))
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global).integral } action: { self.flights.shell = $0 }
        .overlay(RoundedRectangle(cornerRadius: Glass.Radius.card, style: .continuous).strokeBorder(Glass.accent.opacity(self.lit ? 1 : 0), lineWidth: 2).allowsHitTesting(false))
        .animation(.easeOut(duration: 0.25), value: self.lit)
        .photosPicker(isPresented: self.$choosingPictures, selection: self.$picked, maxSelectionCount: FileLimit.picked, matching: .images)
        .fileImporter(isPresented: self.$choosingFiles, allowedContentTypes: [.data], allowsMultipleSelection: true) { result in
            guard case let .success(urls) = result, !urls.isEmpty else { return }
            self.preparing = true
            let key = self.chat.sessionKey
            Task {
                defer { self.preparing = false }
                let read = await Task.detached { readPickedFiles(urls) }.value
                guard self.chat.sessionKey == key else { return }
                self.refusal = addFiles(read, to: self.chat)
            }
        }
        .onChange(of: self.chat.input) { old, new in
            self.refusal = nil
            guard old.isEmpty, new.count > 1 else { return }
            self.lit = true
            Task {
                try? await Task.sleep(for: .milliseconds(700))
                self.lit = false
            }
        }
        .onChange(of: self.picked) { _, items in
            guard !items.isEmpty else { return }
            self.picked = []
            self.preparing = true
            let key = self.chat.sessionKey
            Task {
                defer { self.preparing = false }
                var read: [PickedFile] = []
                for (index, item) in items.enumerated() {
                    if let data = try? await item.loadTransferable(type: Data.self), let jpeg = await Self.shrink(data) {
                        read.append(.ready(name: "photo-\(index + 1).jpg", mimeType: "image/jpeg", data: jpeg))
                    } else {
                        read.append(.refused(name: "第 \(index + 1) 张图片", problem: .unreadable))
                    }
                }
                guard self.chat.sessionKey == key else { return }
                self.refusal = addFiles(read, to: self.chat)
            }
        }
    }

    /// Words alone fly; files stay in the field until the computer has them.
    private func send() {
        if !self.still, self.chat.attachments.isEmpty { self.flights.launch(self.chat.input) }
        self.refusal = sendDraft(self.chat)
        if self.refusal != nil { self.flights.cancel() }
    }

    private func remove(_ id: OpenClawPendingAttachment.ID) {
        self.chat.removeAttachment(id)
        self.refusal = nil
    }

    private static func shrink(_ data: Data) async -> Data? {
        await Task.detached { smallPicture(data) }.value
    }
}

/// Pops when there is something to send, pokes on send, turns into a ringed stop while working.
struct SendButton: View {
    let stopping: Bool
    let ready: Bool
    let action: () -> Void
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        let live = self.ready || self.stopping
        Button(action: self.action) {
            PocketGlyph(self.stopping ? "stop.fill" : "arrow.up", 22)
                .contentTransition(self.still ? .opacity : .symbolEffect(.replace))
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(live ? Glass.onPrimary : Glass.inkSoft)
                .frame(width: 46, height: 46)
                .background(live ? Glass.primary : Glass.fill, in: .circle)
                .scaleEffect(motionScale(live ? 1 : 0.92, still: self.still))
                .animation(self.still ? .easeOut(duration: 0.2) : .spring(response: 0.3, dampingFraction: 0.4), value: live)
                .overlay { if self.stopping { Ring() } }
        }
        .buttonStyle(Jelly(down: 0.86))
        .poke(!self.stopping)
        .disabled(!live)
        .accessibilityLabel(self.stopping ? "停止" : "发送")
    }
}

private struct LiveWorkPill: View {
    let status: String
    let startedAt: Date?
    let activeTool: Bool

    var body: some View {
        ReplyPaper {
            HStack(spacing: 8) {
                if self.activeTool {
                    Circle().fill(Glass.good).frame(width: 7, height: 7)
                } else {
                    ProgressView().controlSize(.mini).tint(Glass.accent)
                }
                Text(self.status)
                    .font(.subheadline)
                    .foregroundStyle(Glass.inkSoft)
                if let startedAt = self.startedAt {
                    TimelineView(.periodic(from: startedAt, by: 1)) { tick in
                        let seconds = max(0, Int(tick.date.timeIntervalSince(startedAt)))
                        if seconds >= 3 {
                            Text(Self.elapsedLabel(seconds))
                                .font(.caption)
                                .monospacedDigit()
                                .foregroundStyle(Glass.inkSoft.opacity(0.75))
                        }
                    }
                }
            }
        }
    }

    private static func elapsedLabel(_ seconds: Int) -> String {
        if seconds < 60 { return "\(seconds)秒" }
        let mins = seconds / 60
        let rem = seconds % 60
        return rem > 0 ? "\(mins)分\(rem)秒" : "\(mins)分"
    }
}

private struct Ring: View {
    @State private var turning = false
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        Circle()
            .trim(from: 0, to: 0.3)
            .stroke(Glass.accent, style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
            .rotationEffect(.degrees(self.turning ? 360 : 0))
            .animation(.linear(duration: 0.9).repeatForever(autoreverses: false), value: self.turning)
            .onAppear { self.turning = !self.still }
            .accessibilityHidden(true)
    }
}
