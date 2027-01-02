import OpenClawChatUI
import SwiftUI

/// The to-do page: what it grew out of, and the one a reminder was about.
private struct TodosAt {
    let from: GrowFrom
    var focus = ""
}

/// The letter pages that lie over the home screen, each grown out of what opened it.
private struct LetterPages: ViewModifier {
    let model: PinkieModel
    let box: Postbox
    @Binding var todos: TodosAt?
    @Binding var post: GrowFrom?
    @Binding var plans: GrowFrom?
    @Binding var profile: GrowFrom?
    let onComputers: () -> Void

    func body(content: Content) -> some View {
        let open = self.todos != nil || self.post != nil || self.plans != nil || self.profile != nil
        content
            .accessibilityHidden(open)
            .overlay {
                if let at = self.todos {
                    GrowingPage(from: at.from, onClosed: { self.todos = nil }) { pull, close in
                        TodoScreen(todos: self.model.todos, focus: at.focus, pull: pull, onClose: close)
                    }
                }
            }
            .overlay {
                if let from = self.post {
                    GrowingPage(from: from, onClosed: { self.post = nil }) { pull, close in
                        BriefingScreen(model: self.model, box: self.box, pull: pull, onClose: close, onConnect: {
                            close()
                            self.onComputers()
                        })
                    }
                }
            }
            .overlay {
                if let from = self.plans {
                    GrowingPage(from: from, onClosed: { self.plans = nil }) { pull, close in
                        PlansView(model: self.model, pull: pull, onClose: close)
                    }
                }
            }
            .overlay {
                if let from = self.profile {
                    GrowingPage(from: from, onClosed: { self.profile = nil }) { pull, close in
                        ProfileSheet(model: self.model, pull: pull, onConnect: {
                            close()
                            self.onComputers()
                        }, onClose: close)
                    }
                }
            }
            // The left edge belongs to the page on top, not to the side chats underneath.
            .onChange(of: open) { _, isOpen in self.model.front.covered = isOpen }
    }
}

struct HomeView: View {
    enum Sheet: String, Identifiable {
        case chats
        var id: String { self.rawValue }
    }

    let model: PinkieModel
    let letter: LetterFlight
    let onComputers: () -> Void
    @Environment(\.scenePhase) private var phase
    @State private var sheet: Sheet?
    @State private var card: PinkieCard?
    @State private var full = false
    @State private var plans: GrowFrom?
    @State private var profile: GrowFrom?
    @State private var giftLetter: GiftLetterItem?
    @State private var menu = false
    @State private var todos: TodosAt?
    /// Asked for from a reminder card: it opens once the card has left.
    @State private var askedTodos: TodosAt?
    /// The daily letters, grown out of the menu; `postbox` keeps the last one read for this computer.
    @State private var post: GrowFrom?
    @State private var postbox = Postbox()
    @State private var deck = Deck()
    @State private var barHeight: CGFloat = 66
    /// The user closed the small window for this piece of work; the next one shows it again.
    @State private var hiddenSince: Int64 = 0
    @State private var remoteRoom: [String]?
    @State private var expandedSince: Int64 = 0
    @State private var takeOnOpen = false
    @State private var arrived = false
    @State private var preferPhoneChat = true
    @Environment(TimetableStore.self) private var timetable
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.covered) private var covered

    private var connected: Bool { self.model.connection == .on }
    private var directMode: Bool { self.model.computerId == nil || self.preferPhoneChat || (!self.connected && self.model.chat == nil) }
    private var watching: Bool { self.phase == .active && !self.covered && self.deck.tab == .chat && !self.full && self.plans == nil && self.profile == nil && !self.menu && self.todos == nil && self.post == nil && self.sheet == nil && self.card == nil && !self.model.front.isOpen }

    @ViewBuilder
    private func miniWindowOverlay(activeDesk: Bool, expanded: Bool) -> some View {
        let since = self.model.live.state.since
        if activeDesk, !expanded, self.watching {
            GeometryReader { bounds in
                if bounds.size.height >= 210 {
                    MiniWindow(
                        live: self.model.live,
                        onOpen: { self.full = true },
                        onClose: { self.hiddenSince = since },
                        room: bounds.size)
                        .padding(.top, 8)
                        .padding(.trailing, 14)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
        }
    }

    private func homeStage(space: GeometryProxy) -> some View {
        let waiting = !self.model.cards.waiting.isEmpty || !self.model.cards.commands.isEmpty
        let room = space.size.height >= 490
        let activeDesk = self.model.live.state.showWorkWindow(connected: self.connected, hidden: self.hiddenSince)
        let expanded = activeDesk && showDesk(folded: self.expandedSince != self.model.live.state.since, waiting: waiting, room: room)
        return ZStack(alignment: .top) {
            VStack(spacing: 0) {
                if activeDesk {
                    Color.clear.frame(height: self.barHeight).allowsHitTesting(false)
                    self.desk(expanded: expanded, flexible: room && !waiting)
                        .transition(self.still ? .opacity : .move(edge: .top).combined(with: .opacity))
                }
                MistTray(activeDesk: activeDesk, expanded: expanded, wordy: self.wordy, onFold: {
                    if room && !waiting { self.fold(expanded) } else { self.full = true }
                }) {
                    self.conversation(topInset: activeDesk ? 0 : self.barHeight)
                }
                .overlay { self.pages.padding(.top, activeDesk ? 0 : self.barHeight) }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                // The conversation runs up under the top bar and fades there.
                .environment(\.underBar, activeDesk ? 0 : self.barHeight)
                .opacity(self.arrived || self.still ? 1 : 0)
                .offset(y: self.arrived || self.still ? 0 : 48)
                .overlay(alignment: .topTrailing) {
                    self.miniWindowOverlay(activeDesk: activeDesk, expanded: expanded)
                }
            }
            // Keep the bar after the scroll view in view-tree order so scrolled messages never steal top-bar taps.
            self.bar
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { self.barHeight = $0 }
        }
        .frame(width: space.size.width, height: space.size.height)
        .environment(self.deck)
        .onChange(of: space.size.width, initial: true) { _, width in self.deck.width = width }
        .task(id: self.deck.tab) {
            try? await Task.sleep(for: .milliseconds(600))
            if !Task.isCancelled { self.deck.settle() }
        }
        .onAppear {
            withAnimation(self.still ? nil : .spring(response: 0.52, dampingFraction: 0.81).delay(0.12)) { self.arrived = true }
        }
        .animation(self.still ? nil : .spring(response: 0.33, dampingFraction: 0.87), value: activeDesk)
        .sensoryFeedback(.selection, trigger: self.expandedSince)
    }

    private var stageWithKeyboard: some View {
        GeometryReader { space in
            self.homeStage(space: space)
        }
        .onChange(of: self.covered) { _, isCovered in
            if isCovered {
                dismissPinkieKeyboard()
            }
        }
        .onChange(of: self.deck.tab) { dismissPinkieKeyboard() }
        .onChange(of: self.sheet != nil) { _, open in if open { dismissPinkieKeyboard() } }
        .onChange(of: self.model.front.isOpen) { _, open in if open { dismissPinkieKeyboard() } }
    }

    private var stageWithReceipts: some View {
        self.stageWithKeyboard
            .onChange(of: self.model.chat?.pendingRunCount) {
                if self.connected, let chat = self.model.chat, chat.pendingRunCount == 0 {
                    let key = chat.sessionKey
                    Task { await self.model.plan.refresh(sessionKey: key) }
                }
            }
    }

    private var stageWithStateSync: some View {
        self.stageWithReceipts
            .onChange(of: self.model.chat?.pendingToolCalls) { oldCalls, newCalls in
                guard let chat = self.model.chat else { return }
                let calls = newCalls ?? []
                self.model.plan.applyLiveToolCalls(calls, sessionKey: chat.sessionKey)
                let hadPlan = (oldCalls ?? []).contains { $0.name == "plan_update" }
                let hasPlan = calls.contains { $0.name == "plan_update" }
                if hadPlan && !hasPlan, self.connected {
                    let key = chat.sessionKey
                    Task { await self.model.plan.refresh(sessionKey: key) }
                }
            }
            .onChange(of: self.directMode, initial: true) { _, direct in self.model.front.directMode = direct }
            .onChange(of: self.model.front.menuAsked) { self.menu = true }
            .onChange(of: self.model.front.went) { self.deck.select(.chat) }
            .onChange(of: self.model.live.state.since) { _, now in
                if now == 0 {
                    self.hiddenSince = 0
                    self.expandedSince = 0
                }
            }
    }

    private var stageWithPresentations: some View {
        self.stageWithStateSync
            .sheet(item: self.$sheet) { sheet in
                switch sheet {
                case .chats:
                    ChatsSheet(model: self.model, directMode: self.directMode, onUsePhone: {
                        self.preferPhoneChat = true
                        self.sheet = nil
                    }, onUseComputer: {
                        self.preferPhoneChat = false
                        self.sheet = nil
                    }, onComputers: {
                        self.sheet = nil
                        self.onComputers()
                    }) { self.sheet = nil }.presentationDetents([.medium, .large])
                }
            }
            .overlay {
                SideDrawer(open: self.$menu) {
                    MenuSheet(model: self.model, onProfile: { from in
                        self.menu = false
                        self.profile = from
                    }, onTodos: { from in
                        self.menu = false
                        self.todos = TodosAt(from: from)
                    }, onBriefing: { from in
                        self.menu = false
                        self.post = from
                    }, onMemory: {
                        self.menu = false
                        self.deck.select(.memory)
                    }, onPlans: { from in
                        self.menu = false
                        self.plans = from
                    }, onComputers: {
                        self.menu = false
                        self.onComputers()
                    }, onClose: { self.menu = false })
                }
            }
            .modifier(LetterPages(model: self.model, box: self.postbox, todos: self.$todos, post: self.$post, plans: self.$plans, profile: self.$profile, onComputers: self.onComputers))
            .modifier(GiftLetters(model: self.model, eligible: self.watching && !self.timetable.shown, letter: self.$giftLetter))
            .onChange(of: self.model.computerId) { self.postbox = Postbox() }
            .sheet(item: self.$card, onDismiss: {
                if let asked = self.askedTodos {
                    self.askedTodos = nil
                    self.todos = asked
                }
            }) { card in
                CardSheet(cards: self.model.cards, card: card, onTodos: self.toTodos(card)) { self.card = nil }.presentationDetents([.medium, .large])
            }
            .fullScreenCover(isPresented: self.$full) { LiveView(live: self.model.live, takeOnOpen: self.takeOnOpen) { self.full = false; self.takeOnOpen = false } }
    }

    var body: some View {
        self.stageWithPresentations
            .task(id: self.connected ? self.model.computerId : nil) {
                if self.connected { await self.model.memory.checkRouting() }
            }
            .task(id: self.connected) {
                guard self.connected else { return }
                await self.model.live.followState()
            }
            .task(id: self.connected) {
                while self.connected, !Task.isCancelled {
                    try? await self.model.cards.refresh()
                    try? await Task.sleep(for: .seconds(4))
                }
            }
            .onChange(of: self.phase == .active && self.model.directChat.local.reading == nil, initial: true) { _, ready in if ready { self.takeShares() } }
            .onChange(of: self.phase, initial: true) { _, phase in
                if phase == .active { self.model.recoverDshReceipt() }
            }
            .task {
                await PinkieReminders.ask()
            }
            // Usage moves when work runs: ask again as soon as the computer goes idle, and now and then.
            .task(id: (self.model.chat?.pendingRunCount ?? 0) == 0) {
                while !Task.isCancelled {
                    await self.model.refreshMembership()
                    try? await Task.sleep(for: .seconds(120))
                }
            }
    }

    /// What other apps shared goes into the message being written, with whatever covered it out of the way.
    private func takeShares() {
        guard let inbox = ShareInbox(), self.model.directChat.local.reading == nil else { return }
        let text = inbox.takeText()
        let draft = text == nil && self.model.chat != nil ? inbox.take() : ShareInbox.Draft()
        guard text != nil || !draft.isEmpty else { return }
        self.full = false
        self.takeOnOpen = false
        self.plans = nil
        self.profile = nil
        self.giftLetter = nil
        self.menu = false
        self.todos = nil
        self.post = nil
        self.sheet = nil
        self.card = nil
        self.model.front.isOpen = false
        self.deck.select(.chat)
        if let text {
            self.preferPhoneChat = true
            self.model.directChat.send(text, timetable: self.timetable.timetable, shared: true)
            return
        }
        guard let chat = self.model.chat else { return }
        self.preferPhoneChat = false
        chat.input = joinLines(chat.input, draft.text)
        for (index, picture) in draft.pictures.enumerated() {
            chat.addImageAttachment(data: picture, fileName: "shared-\(index + 1).jpg", mimeType: "image/jpeg")
        }
    }

    /// Only a reminder about something still on the list leads to it.
    private func toTodos(_ card: PinkieCard) -> (@MainActor (GrowFrom) -> Void)? {
        guard card.what == .notice, let focus = todoForNotice(card.title, self.model.todos.items.filter { !$0.done }) else { return nil }
        return { from in
            self.askedTodos = TodosAt(from: from, focus: focus)
            self.card = nil
        }
    }

    private func fold(_ value: Bool) {
        withAnimation(self.still ? nil : .spring(response: 0.33, dampingFraction: 0.87)) {
            self.expandedSince = value ? 0 : self.model.live.state.since
        }
    }

    private func pick(_ text: String) {
        guard let chat = self.model.chat else { return }
        chat.input = joinLines(chat.input, text)
        self.deck.select(.chat)
    }

    private func desk(expanded: Bool, flexible: Bool) -> some View {
        let chat = self.model.chat
        let task = (chat?.pendingRunCount ?? 0) > 0 ? toolStatusLabel(chat?.pendingToolCalls.last) : nil
        return DeskView(
            live: self.model.live, connected: self.connected, watching: self.watching,
            expanded: expanded, task: task,
            onSessions: { self.sheet = .chats },
            onFold: { if flexible { self.fold(expanded) } else { self.full = true } },
            onOpen: { self.full = true },
            onTakeOver: {
                self.takeOnOpen = true
                self.full = true
            })
    }

    @ViewBuilder private func conversation(topInset: CGFloat) -> some View {
        if self.directMode {
            DirectChatPane(
                direct: self.model.directChat,
                timetable: self.timetable.timetable,
                member: self.model.membership,
                cards: self.model.cards,
                plan: self.model.taskPlan,
                computerConnected: self.connected,
                activeTask: self.model.activeComputerTask,
                computerStatus: self.model.activeComputerTask?.status,
                onPlans: { self.plans = $0 },
                onOpenCard: { self.card = $0 },
                onOpenScreen: { self.full = true },
                onStopComputerTask: { self.model.stopComputerTask() },
                onSchedule: { dismissPinkieKeyboard(); self.timetable.shown = true },
                onComputers: { dismissPinkieKeyboard(); self.onComputers() })
        } else if let chat = self.model.chat {
            RoomPage(room: self.model.roomHere == nil ? nil : chat.sessionKey, onBack: { self.model.leaveRoom() }) {
                ChatPane(chat: chat, cards: self.model.cards, memory: self.model.memory, plan: self.model.plan, connected: self.connected, member: self.model.membership, onPlans: { self.plans = $0 }, onOpen: { self.card = $0 }, onChats: { self.sheet = .chats }, onSchedule: { self.timetable.shown = true }, operating: self.model.live.state.working != nil, controlLabel: self.connected && self.model.live.state.control != nil ? self.model.live.state.label : nil)
                    .overlay(alignment: .top) {
                        if !self.connected || self.model.memory.routing == .failed || self.model.memory.routing == .unsupported {
                            Button {
                                self.preferPhoneChat = true
                            } label: {
                                Text(self.connected ? "返回手机对话" : "电脑未在线 · 返回手机对话")
                                    .font(.song(13, .medium, relativeTo: .caption))
                                    .foregroundStyle(Glass.ink)
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 8)
                                    .glass(.capsule)
                            }
                            .buttonStyle(Jelly())
                            .padding(.top, topInset + 8)
                        }
                    }
            }
        } else {
            VStack(spacing: 14) {
                Text("电脑当前未在线")
                    .font(.subheadline)
                    .foregroundStyle(Glass.inkSoft)
                Button {
                    self.preferPhoneChat = true
                } label: {
                    Text("返回手机对话")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(Glass.ink)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                        .glass(.capsule)
                }
                .buttonStyle(Jelly())
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    /// The pages beside the chat, above the dock.
    private var pages: some View {
        ZStack {
            ForEach([HomeTab.work, .memory], id: \.self) { page in
                if self.deck.there.contains(page) {
                    Group {
                        if page == .work { self.workbench } else { MemorySheet(model: self.model) { self.deck.select(.chat) } }
                    }
                    .environment(\.pageTitle, page.title)
                    .onPage(page)
                }
            }
        }
        // Room for the dock and the air around it.
        .padding(.bottom, 62)
        .clipped()
    }

    @ViewBuilder private var workbench: some View {
        if let chat = self.model.chat {
            PocketDesk(model: self.model, chat: chat, start: 0, onPick: self.pick, onTake: {
                self.takeOnOpen = true
                self.full = true
            }, onReturn: { self.deck.select(.chat) }, onConnect: self.onComputers)
                .id((self.model.computerId ?? "") + ":" + chat.sessionKey)
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: Glass.Space.m) {
                    HStack(alignment: .center) {
                        Text("电脑未连接").font(.song(21, .bold, relativeTo: .title3)).foregroundStyle(Glass.ink)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Postmark(date: "?", note: "未连接")
                    }
                    Button(action: self.onComputers) { Text("重新连接").frame(maxWidth: .infinity) }
                        .buttonStyle(QuietPill())
                }
                .padding(20)
                .letterPaper()
                .padding(.horizontal, Glass.Space.l)
                .padding(.top, Glass.Space.m)
            }
        }
    }

    /// Whether there are words lying over the wallpaper.
    private var wordy: Bool {
        if self.directMode { return !self.model.directChat.messages.isEmpty }
        return self.model.chat.map { !isBlank($0) } ?? false
    }

    private var inkState: InkState {
        if self.directMode {
            let direct = self.model.directChat
            if direct.sending {
                return .choose(
                    pending: true,
                    operating: false,
                    controlled: false,
                    connected: true,
                    replying: direct.streamingText?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false)
            }
            let work = InkState.phoneActivity(reading: direct.local.reading != nil, status: self.model.activeComputerTask?.status)
            if self.connected, let chat = self.model.chat {
                let waiting = !self.model.cards.commands.isEmpty || !self.model.cards.waiting.isEmpty
                if let work, !waiting, self.model.live.state.control == nil { return work }
                if chat.pendingRunCount > 0 || waiting || self.model.live.state.control != nil {
                    return .choose(
                        pending: chat.pendingRunCount > 0,
                        operating: self.model.live.state.working != nil,
                        controlled: self.model.live.state.control != nil,
                        connected: true,
                        waiting: waiting,
                        tool: chat.pendingToolCalls.last?.name,
                        action: memoryAction(chat.pendingToolCalls.last),
                        replying: false)
                }
            }
            return work ?? .name
        }
        let live = self.model.live.state
        let chat = self.model.chat
        let key = chat?.sessionKey ?? phoneMain(self.model.mainKey)
        let waiting = !self.model.cards.commands.isEmpty || self.model.cards.waiting.contains { card in
            card.what != .notice && (card.session?.isEmpty != false || card.session == key)
        }
        return .choose(
            pending: chat?.isSending == true || (chat?.pendingRunCount ?? 0) > 0, operating: live.working?.session == key,
            controlled: live.control != nil, connected: self.connected, waiting: waiting,
            tool: chat?.pendingToolCalls.last?.name, action: memoryAction(chat?.pendingToolCalls.last),
            replying: chat?.streamingAssistantText?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false)
    }

    private var bar: some View {
        HStack {
            RoundButton(icon: "line.3.horizontal", label: self.model.roomsEntry ? "子聊天" : "菜单") {
                if self.model.roomsEntry { self.model.front.isOpen = true } else { self.menu = true }
            }
            Spacer(minLength: 8)
            let key = self.directMode ? "direct-phone" : (self.model.chat?.sessionKey ?? phoneMain(self.model.mainKey))
            let scope = self.directMode ? "手机对话" : chatScope(key)
            let statusWord = self.connected ? "，电脑在线" : ""
            if self.deck.tab == .chat, !self.directMode, let here = self.model.roomHere {
                let liveCaption = self.inkState.busy ? self.inkState.caption(scope: scope, tool: self.model.chat?.pendingToolCalls.last?.name) : nil
                let follow = self.watching && self.inkState == .name && here.working
                let identity = [self.model.computerId ?? "", key]
                let busy = self.inkState.busy || (follow && self.remoteRoom == identity)
                RoomTitle(name: here.name, state: here.state, statusWord: statusWord, busy: busy && self.watching, liveState: liveCaption) { self.model.leaveRoom() }
                    .id(key)
                    .task(id: follow ? identity : nil) {
                        self.remoteRoom = nil
                        guard follow else { return }
                        while !Task.isCancelled, (try? await self.model.rooms.confirmWorking(key)) == true {
                            guard !Task.isCancelled else { return }
                            self.remoteRoom = identity
                            try? await Task.sleep(for: .seconds(4))
                        }
                        if !Task.isCancelled { self.remoteRoom = nil }
                    }
                    .transition(.opacity)
            } else if self.deck.tab == .chat {
                let phoneBusy = self.model.directChat.sending || self.model.directChat.local.reading != nil || self.model.activeComputerTask != nil
                let activeTool = self.directMode && phoneBusy ? nil : self.model.chat?.pendingToolCalls.last?.name
                Button { self.sheet = .chats } label: {
                    SessionRibbon(
                        cue: key, state: self.inkState, tool: activeTool,
                        event: self.directMode ? nil : self.model.chat?.lastRunEnding,
                        directEnding: self.directMode ? self.model.directChat.lastEnding : nil,
                        scope: scope)
                        .id(key)
                        .contentShape(.rect)
                }
                .accessibilityLabel("Pinkie，" + scope + statusWord)
                .buttonStyle(Jelly(down: 0.96))
                .modifier(Landing(letter: self.letter))
                .accessibilityValue(self.directMode ? "手机对话" : sessionTitle(self.model.chat?.sessionKey ?? self.model.mainKey, mainKey: self.model.mainKey, sessions: self.model.chat?.sessions ?? []))
                .accessibilityHint("对话列表")
                .transition(.opacity)
            } else if self.deck.tab == .memory {
                PageTitle(title: "记忆", english: "Memory").fixedSize().transition(.opacity)
            } else {
                PageTitle(title: "工作台", english: "Desk").fixedSize().transition(.opacity)
            }
            Spacer(minLength: 8)
            RoundButton(icon: "desktopcomputer", label: self.connected ? "看电脑" : "连电脑") {
                if self.connected { self.full = true } else { self.onComputers() }
            }
            .overlay(alignment: .topTrailing) {
                if self.connected {
                    Circle()
                        .fill(Glass.good)
                        .frame(width: 9, height: 9)
                        .overlay(Circle().stroke(Glass.paper, lineWidth: 1.5))
                        .offset(x: -2, y: 2)
                        .allowsHitTesting(false)
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }
}

private struct SessionRibbon: View {
    let cue: String
    let state: InkState
    let tool: String?
    let event: OpenClawChatViewModel.RunEnding?
    var directEnding: DirectRunEnding? = nil
    var scope: String? = nil
    @State private var ending: InkState?

    var body: some View {
        RibbonTitle(
            cue: self.cue, state: self.state == .name ? self.ending ?? self.state : self.state,
            scope: self.scope ?? chatScope(self.cue), tool: self.tool)
            .onChange(of: self.event) {
                guard let event, event.session == self.cue, self.state == .name else { return }
                self.ending = InkState.ending(event.state)
            }
            .onChange(of: self.directEnding) {
                guard let directEnding, self.state == .name else { return }
                self.ending = InkState.ending(directEnding.state)
            }
            .onChange(of: self.state) {
                if self.state != .name { self.ending = nil }
            }
            .task(id: self.ending) {
                guard let ending else { return }
                try? await Task.sleep(for: .milliseconds(ending.endingMs))
                if !Task.isCancelled { self.ending = nil }
            }
    }
}

private struct Row: View {
    let title: String
    var selected = false
    /// Inside a grouped list the group draws the background.
    var grouped = false
    let action: () -> Void

    var body: some View {
        Button(action: self.action) {
            Text(self.title)
                .fontWeight(self.selected ? .semibold : .regular)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .background(self.selected ? Glass.picked : self.grouped ? Color.clear : Glass.cell, in: .rect(cornerRadius: Glass.Radius.cell, style: .continuous))
                .contentShape(.rect)
        }
        .buttonStyle(RowPress())
    }
}

private struct ChatsSheet: View {
    /// What a long press on a chat opens: a new name, or deleting it after one more yes.
    private struct Edit {
        let key: String
        let title: String
        let deleting: Bool
    }

    let model: PinkieModel
    var directMode = false
    var onUsePhone: () -> Void = {}
    var onUseComputer: () -> Void = {}
    var onComputers: () -> Void = {}
    let onClose: () -> Void
    /// What was known when the sheet opened; a refresh shows next time, so rows never move under a finger.
    @State private var known: [OpenClawChatSessionEntry] = []
    @State private var searching = false
    @State private var found: [OpenClawChatSessionEntry] = []
    @State private var query = ""
    @State private var edit: Edit?
    @State private var name = ""
    @State private var doing = Doing()

    private var all: [OpenClawChatSessionEntry] { self.known.isEmpty ? self.model.chat?.sessions ?? [] : self.known }
    private var words: String { self.query.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        PaneSheet(title: self.edit.map { String($0.title.prefix(24)) } ?? "对话") {
            if self.directMode {
                self.directList
            } else if let edit = self.edit {
                self.editor(edit)
            } else {
                self.list
            }
        }
        .onAppear {
            guard !self.directMode else { return }
            self.known = self.model.chat?.sessions ?? []
            self.model.chat?.refresh()
        }
        .task(id: self.words) {
            guard !self.directMode else { return }
            self.found = []
            self.searching = false
            guard !self.words.isEmpty, let chat = self.model.chat else { return }
            self.searching = true
            // Typing settles before the computer is asked.
            try? await Task.sleep(for: .milliseconds(300))
            guard !Task.isCancelled else { return }
            let found = await chat.fetchSessionList(search: self.words, archived: false)
            if !Task.isCancelled {
                self.found = found
                self.searching = false
            }
        }
    }

    @ViewBuilder private var directList: some View {
        Row(title: "手机对话 · 随时可用", selected: true) { self.onClose() }
        Text(self.model.connection == .on
             ? "电脑已在线：日常聊天由手机直接快速回复，需要操作电脑时会自动派给电脑执行。"
             : "日常聊天直接在手机进行，后台会自动检测电脑连接状态。")
            .font(.footnote)
            .foregroundStyle(Glass.inkSoft)
            .frame(maxWidth: .infinity, alignment: .leading)
        if self.model.connection == .on {
            Button(action: self.onUseComputer) { Text("查看电脑对话记录").frame(maxWidth: .infinity) }
                .buttonStyle(QuietPill())
        }
        Button {
            self.model.detachComputerTask()
            self.model.directChat.reset()
            self.onClose()
        } label: { Text("开始新手机对话").frame(maxWidth: .infinity) }
            .buttonStyle(MainPill())
            .disabled(self.model.directChat.sending)
        Button {
            self.onClose()
            self.onComputers()
        } label: { Text(self.model.connection == .on ? "管理电脑连接" : "连接电脑").frame(maxWidth: .infinity) }
            .buttonStyle(QuietPill())
    }

    @ViewBuilder private var list: some View {
        let mainKey = self.model.mainKey
        let phone = phoneMain(mainKey)
        let rows = searchSessions(self.all, found: self.found, query: self.query, mainKey: mainKey).filter { $0.key != phone && $0.key != mainKey }
        let showPhone = self.words.isEmpty || "手机主对话 · 手机记忆".contains(self.words)
        let showDesktop = self.words.isEmpty || "电脑主对话 · 电脑记忆".contains(self.words) || sessionTitle(mainKey, mainKey: mainKey, sessions: self.all).localizedCaseInsensitiveContains(self.words)
        Row(title: "返回手机对话", selected: false) { self.onUsePhone() }
        Field(label: "搜索", text: self.$query)
        if self.searching { ProgressView("正在搜索对话…").font(.caption).controlSize(.small) }
        ScrollView {
            VStack(spacing: 6) {
                if showPhone { Row(title: "手机主对话 · 手机记忆", selected: phone == self.model.chat?.sessionKey) { self.open(phone) } }
                if showDesktop { Row(title: "电脑主对话 · 电脑记忆", selected: mainKey == self.model.chat?.sessionKey) { self.open(mainKey) } }
                ForEach(rows) { self.row($0) }
                if rows.isEmpty, !showPhone, !showDesktop, !self.searching { Text("没有找到").foregroundStyle(Glass.inkSoft).frame(maxWidth: .infinity, alignment: .leading).padding(16) }
            }
        }
        Button {
            self.model.startNewChat()
            self.onClose()
        } label: { Text("新对话").frame(maxWidth: .infinity) }.buttonStyle(MainPill())
    }

    private func row(_ entry: OpenClawChatSessionEntry) -> some View {
        let title = sessionTitle(entry.key, mainKey: self.model.mainKey, sessions: [entry])
        return Row(title: chatScope(entry.key) + " · " + title, selected: entry.key == self.model.chat?.sessionKey) { self.open(entry.key) }
            .contentShape(.contextMenuPreview, .rect(cornerRadius: Glass.Radius.cell, style: .continuous))
            .contextMenu {
                Button { self.start(Edit(key: entry.key, title: title, deleting: false)) } label: { Label("改名", image: "Pocket-pencil") }
                if canDeleteSession(entry.key, mainKey: self.model.mainKey) {
                    Button(role: .destructive) { self.start(Edit(key: entry.key, title: title, deleting: true)) } label: { Label("删除", image: "Pocket-trash") }
                }
            }
    }

    @ViewBuilder private func editor(_ edit: Edit) -> some View {
        let name = self.name.trimmingCharacters(in: .whitespacesAndNewlines)
        if edit.deleting {
            Text("删除后找不回来，确定删除吗？")
        } else {
            Field(label: "名字", text: self.$name)
        }
        Problem(text: self.doing.problem)
        HStack(spacing: 10) {
            Button { self.edit = nil } label: { Text("取消").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
            Button { self.commit(edit, name) } label: { PillFace(text: edit.deleting ? "删除" : "保存", busy: self.doing.busy).frame(maxWidth: .infinity) }
                .buttonStyle(MainPill(working: self.doing.busy))
                .disabled(!edit.deleting && (name.isEmpty || name == edit.title))
        }
        .disabled(self.doing.busy)
    }

    private func open(_ key: String) {
        self.model.openRoom(key)
        self.onClose()
    }

    private func start(_ edit: Edit) {
        self.doing.clear()
        self.name = edit.title
        self.edit = edit
    }

    private func commit(_ edit: Edit, _ name: String) {
        self.doing.run {
            if edit.deleting {
                try await self.model.deleteChat(edit.key)
                self.change { rows in rows.filter { $0.key != edit.key } }
            } else {
                try await self.model.renameChat(edit.key, to: name)
                self.change { rows in
                    rows.map { row in
                        var next = row
                        if row.key == edit.key {
                            next.displayName = name
                            next.label = name
                        }
                        return next
                    }
                }
            }
            self.edit = nil
        }
    }

    /// The user's own change shows at once.
    private func change(_ edit: ([OpenClawChatSessionEntry]) -> [OpenClawChatSessionEntry]) {
        self.known = edit(self.all)
        self.found = edit(self.found)
    }
}

func profileMonogram(_ username: String?) -> String {
    (username ?? "").trimmingCharacters(in: .whitespacesAndNewlines).first?.uppercased() ?? "P"
}
