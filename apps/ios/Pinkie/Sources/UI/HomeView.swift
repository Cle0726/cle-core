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
    let onComputers: () -> Void

    func body(content: Content) -> some View {
        content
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
            // The left edge belongs to the page on top, not to the side chats underneath.
            .onChange(of: self.todos != nil || self.post != nil) { _, open in self.model.front.covered = open }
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
    @State private var plans = false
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
    @State private var expandedSince: Int64 = 0
    @State private var takeOnOpen = false
    @State private var arrived = false
    @State private var preferPhoneChat = false
    @Environment(TimetableStore.self) private var timetable
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.covered) private var covered

    private var connected: Bool { self.model.connection == .on }
    private var directMode: Bool { self.model.computerId == nil || self.preferPhoneChat }
    private var watching: Bool { self.phase == .active && !self.covered && self.deck.tab == .chat && !self.full && !self.plans && !self.menu && self.todos == nil && self.post == nil && self.sheet == nil && self.card == nil && !self.model.front.isOpen }

    var body: some View {
        GeometryReader { space in
            let waiting = !self.model.cards.waiting.isEmpty || !self.model.cards.commands.isEmpty
            let room = space.size.height >= 490
            let activeDesk = self.model.live.state.showWorkWindow(connected: self.connected, hidden: self.hiddenSince)
            let expanded = activeDesk && showDesk(folded: self.expandedSince != self.model.live.state.since, waiting: waiting, room: room)
            VStack(spacing: 0) {
                self.bar.zIndex(1)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { self.barHeight = $0 }
                if activeDesk {
                    self.desk(expanded: expanded, flexible: room && !waiting)
                        .transition(self.still ? .opacity : .move(edge: .top).combined(with: .opacity))
                }
                MistTray(activeDesk: activeDesk, expanded: expanded, wordy: self.wordy, onFold: {
                    if room && !waiting { self.fold(expanded) } else { self.full = true }
                }) {
                    self.conversation
                }
                    .overlay { self.pages.padding(.top, activeDesk ? 0 : self.barHeight) }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    // The conversation runs up under the top bar and fades there.
                    .environment(\.underBar, activeDesk ? 0 : self.barHeight)
                    .padding(.top, activeDesk ? 0 : -self.barHeight)
                    .opacity(self.arrived || self.still ? 1 : 0)
                    .offset(y: self.arrived || self.still ? 0 : 48)
                    .overlay(alignment: .topTrailing) {
                        let since = self.model.live.state.since
                        if activeDesk, !expanded, self.watching {
                            GeometryReader { bounds in
                                if bounds.size.height >= 210 {
                                    MiniWindow(live: self.model.live, onOpen: { self.full = true }, onClose: { self.hiddenSince = since }, room: bounds.size)
                                        .padding(.top, 8)
                                        .padding(.trailing, 14)
                                        .frame(maxWidth: .infinity, alignment: .trailing)
                                }
                            }
                        }
                    }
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
        .onChange(of: self.connected) { _, isConnected in
            if isConnected { self.preferPhoneChat = false }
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
        .sheet(item: self.$sheet) { sheet in
            switch sheet {
            case .chats:
                ChatsSheet(model: self.model, directMode: self.directMode, onComputers: {
                    self.sheet = nil
                    self.onComputers()
                }) { self.sheet = nil }.presentationDetents([.medium, .large])
            }
        }
        .overlay {
            SideDrawer(open: self.$menu) {
                MenuSheet(model: self.model, onTodos: { from in
                    self.menu = false
                    self.todos = TodosAt(from: from)
                }, onBriefing: { from in
                    self.menu = false
                    self.post = from
                }, onMemory: {
                    self.menu = false
                    self.deck.select(.memory)
                }, onPlans: {
                    self.menu = false
                    self.plans = true
                }, onComputers: {
                    self.menu = false
                    self.onComputers()
                }, onClose: { self.menu = false })
            }
        }
        .modifier(LetterPages(model: self.model, box: self.postbox, todos: self.$todos, post: self.$post, onComputers: self.onComputers))
        .onChange(of: self.model.computerId) { self.postbox = Postbox() }
        .background { Color.clear.fullScreenCover(isPresented: self.$plans) { PlansView(model: self.model) { self.plans = false } } }
        .sheet(item: self.$card, onDismiss: {
            if let asked = self.askedTodos {
                self.askedTodos = nil
                self.todos = asked
            }
        }) { card in
            CardSheet(cards: self.model.cards, card: card, onTodos: self.toTodos(card)) { self.card = nil }.presentationDetents([.medium, .large])
        }
        .fullScreenCover(isPresented: self.$full) { LiveView(live: self.model.live, takeOnOpen: self.takeOnOpen) { self.full = false; self.takeOnOpen = false } }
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
        .onChange(of: self.phase == .active && !self.model.directChat.sending, initial: true) { _, ready in if ready { self.takeShares() } }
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
        guard let inbox = ShareInbox(), !self.model.directChat.sending else { return }
        let text = inbox.takeText()
        let draft = text == nil && self.model.chat != nil ? inbox.take() : ShareInbox.Draft()
        guard text != nil || !draft.isEmpty else { return }
        self.full = false
        self.takeOnOpen = false
        self.plans = false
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

    @ViewBuilder private var conversation: some View {
        if self.directMode {
            DirectChatPane(
                direct: self.model.directChat,
                timetable: self.timetable.timetable,
                member: self.model.membership,
                onPlans: { self.plans = true },
                onSchedule: { self.timetable.shown = true },
                onComputers: { self.preferPhoneChat = false; self.onComputers() })
        } else if let chat = self.model.chat {
            RoomPage(room: self.model.roomHere == nil ? nil : chat.sessionKey, onBack: { self.model.leaveRoom() }) {
                ChatPane(chat: chat, cards: self.model.cards, memory: self.model.memory, member: self.model.membership, onPlans: { self.plans = true }, onOpen: { self.card = $0 }, onChats: { self.sheet = .chats }, onSchedule: { self.timetable.shown = true }, operating: self.model.live.state.working != nil, controlLabel: self.connected && self.model.live.state.control != nil ? self.model.live.state.label : nil)
                    .overlay(alignment: .top) {
                        if !self.connected {
                            Button {
                                self.preferPhoneChat = true
                            } label: {
                                Text("电脑未在线 · 点此先用手机直连聊天")
                                    .font(.caption.weight(.medium))
                                    .foregroundStyle(Glass.ink)
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 8)
                                    .glass(.capsule)
                            }
                            .buttonStyle(Jelly())
                            .padding(.top, 8)
                        }
                    }
            }
        } else {
            VStack(spacing: 14) {
                ProgressView("正在连接电脑…").font(.subheadline).foregroundStyle(Glass.inkSoft)
                Button {
                    self.preferPhoneChat = true
                } label: {
                    Text("先在手机上直接聊天")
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
        if self.connected, let chat = self.model.chat {
            PocketDesk(model: self.model, chat: chat, start: 0, onPick: self.pick, onTake: {
                self.takeOnOpen = true
                self.full = true
            }, onReturn: { self.deck.select(.chat) })
                .id((self.model.computerId ?? "") + ":" + chat.sessionKey)
        } else {
            PaneSheet(title: "工作台") {
                Text("电脑未连接").font(.subheadline).foregroundStyle(Glass.inkSoft).frame(maxWidth: .infinity, alignment: .leading)
                Button(action: self.onComputers) { Text("连接电脑").frame(maxWidth: .infinity) }.buttonStyle(MainPill())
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
            return .choose(
                pending: direct.sending,
                operating: false,
                controlled: false,
                connected: true,
                replying: direct.streamingText?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false)
        }
        let live = self.model.live.state
        let chat = self.model.chat
        let key = chat?.sessionKey ?? phoneMain(self.model.mainKey)
        let waiting = !self.model.cards.commands.isEmpty || self.model.cards.waiting.contains { card in
            card.what != .notice && (card.session?.isEmpty != false || card.session == key)
        }
        return .choose(
            pending: (chat?.pendingRunCount ?? 0) > 0, operating: live.working?.session == key,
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
            let scope = self.directMode ? "手机直连" : chatScope(key)
            let statusWord = self.connected ? "，电脑在线" : (self.directMode ? "，手机直连" : "，正在连接电脑")
            if self.deck.tab == .chat, let here = self.model.roomHere {
                RoomTitle(name: here.name, state: here.state) { self.model.leaveRoom() }
                    .transition(.opacity)
            } else if self.deck.tab == .chat {
                Button { self.sheet = .chats } label: {
                    SessionRibbon(
                        cue: key, state: self.inkState, tool: self.directMode ? nil : self.model.chat?.pendingToolCalls.last?.name,
                        event: self.directMode ? nil : self.model.chat?.lastRunEnding,
                        directEnding: self.directMode ? self.model.directChat.lastEnding : nil,
                        scope: scope)
                        .id(key)
                        .contentShape(.rect)
                }
                .accessibilityLabel("Pinkie，" + scope + statusWord)
                .buttonStyle(Jelly(down: 0.96))
                .modifier(Landing(letter: self.letter))
                .accessibilityValue(self.directMode ? "手机直连对话" : sessionTitle(self.model.chat?.sessionKey ?? self.model.mainKey, mainKey: self.model.mainKey, sessions: self.model.chat?.sessions ?? []))
                .accessibilityHint("对话列表")
                .transition(.opacity)
            } else if self.deck.tab == .memory {
                PageTitle(title: "记忆", english: "Memory").fixedSize().transition(.opacity)
            } else {
                Text(self.deck.tab.title).font(.title3.weight(.semibold)).frame(minHeight: 44).transition(.opacity)
            }
            Spacer(minLength: 8)
            RoundButton(icon: "desktopcomputer", label: self.connected ? "看电脑" : "连电脑") {
                if self.connected { self.full = true } else { self.onComputers() }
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
        Row(title: "手机直连对话 · 无需电脑", selected: true) { self.onClose() }
        Text("当前在手机上直接和碧琪聊天；连接电脑后可同步查看电脑上的历史对话。")
            .font(.footnote)
            .foregroundStyle(Glass.inkSoft)
            .frame(maxWidth: .infinity, alignment: .leading)
        Button {
            self.model.directChat.reset()
            self.onClose()
        } label: { Text("开始新对话").frame(maxWidth: .infinity) }
            .buttonStyle(MainPill())
            .disabled(self.model.directChat.sending)
        Button {
            self.onClose()
            self.onComputers()
        } label: { Text("连接电脑").frame(maxWidth: .infinity) }
            .buttonStyle(QuietPill())
    }

    @ViewBuilder private var list: some View {
        let mainKey = self.model.mainKey
        let phone = phoneMain(mainKey)
        let rows = searchSessions(self.all, found: self.found, query: self.query, mainKey: mainKey).filter { $0.key != phone && $0.key != mainKey }
        let showPhone = self.words.isEmpty || "手机主对话 · 手机记忆".contains(self.words)
        let showDesktop = self.words.isEmpty || "电脑主对话 · 电脑记忆".contains(self.words) || sessionTitle(mainKey, mainKey: mainKey, sessions: self.all).localizedCaseInsensitiveContains(self.words)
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

private struct MenuSheet: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var profile = false
    @State private var confirmExit = false
    let model: PinkieModel
    let onTodos: (GrowFrom) -> Void
    let onBriefing: (GrowFrom) -> Void
    let onMemory: () -> Void
    let onPlans: () -> Void
    @State private var todoRow = CGRect.zero
    @State private var briefingRow = CGRect.zero
    let onComputers: () -> Void
    let onClose: () -> Void
    @Environment(TimetableStore.self) private var timetable
    @State private var doing = Doing()
    @State private var saving = ""
    @State private var guide = false
    @State private var readDevice: String?
    private var host: String? { self.model.connection == .on ? self.model.computerId : nil }

    var body: some View {
        PaneSheet(title: self.profile ? "用户信息" : "菜单") {
            ScrollView {
                self.rows.id(self.profile)
                    .transition(self.still ? .opacity : .move(edge: self.profile ? .trailing : .leading).combined(with: .opacity))
            }.scrollBounceBehavior(.basedOnSize)
        }
        .confirmationDialog("从这台手机退出当前账号？", isPresented: self.$confirmExit, titleVisibility: .visible) {
            Button("退出登录", role: .destructive) { self.doing.run { await self.model.signOut() } }
            Button("取消", role: .cancel) {}
        }
        .fullScreenCover(isPresented: self.$guide) {
            FirstLetter(returning: true) {
                self.guide = false
                self.onClose()
            }
        }
        .task(id: self.host) {
            self.readDevice = nil
            guard let host = self.host else { return }
            try? await self.model.cards.refreshTrust()
            if !Task.isCancelled { self.readDevice = host }
        }
        .task(id: self.host) {
            if self.host != nil { try? await self.model.memory.syncProfile() }
        }
        .task { try? await self.model.cards.refreshBriefing() }
        .task { await self.model.refreshMembership() }
    }

    private var accountCard: some View {
        let profile = self.host == nil ? nil : self.model.memory.profile
        let name = profile?.displayName ?? self.model.session?.username ?? "我的账号"
        let host = self.model.computers?.first { $0.id == self.host }?.name ?? "当前电脑"
        return Button {
            withAnimation(self.still ? .easeOut(duration: 0.18) : .spring(response: 0.34, dampingFraction: 0.86)) {
                self.profile.toggle()
            }
        } label: {
            HStack(spacing: 12) {
                UserPortrait(name: name, avatar: profile?.avatar ?? "", size: self.profile ? 56 : 46)
                VStack(alignment: .leading, spacing: 4) {
                    Text(name).font(.headline).foregroundStyle(Glass.ink).lineLimit(1)
                    HStack(spacing: 6) {
                        Circle().fill(self.host == nil ? Glass.inkSoft : Glass.good).frame(width: 7, height: 7)
                        Text(self.host == nil ? "等待连接电脑" : "已连接 · " + host).lineLimit(1)
                    }.font(.footnote).foregroundStyle(Glass.inkSoft)
                    if self.profile, let id = self.model.session?.deviceId {
                        Text("本机设备 · #\(String(id.suffix(6)))").font(.caption).foregroundStyle(Glass.inkSoft)
                    }
                }
                Spacer(minLength: 2)
                Text(self.profile ? "返回菜单" : "个人资料 ›").font(.footnote).foregroundStyle(Glass.accent)
            }.padding(16).cell()
        }.buttonStyle(Jelly(down: 0.97))
    }

    private var rows: some View {
        VStack(spacing: 14) {
            self.accountCard
            if self.profile {
                PersonalEditor(memory: self.model.memory, connected: self.host != nil, username: self.model.session?.username ?? "")
                    .id(self.host)
                if self.host != nil, let usage = self.model.memory.profile?.latestUsage {
                    UsageCell(usage: usage)
                }
            }
            if let member = self.model.membership { MembershipCell(member: member, onUpgrade: self.onPlans) }
            if let refused = self.model.uninvited {
                Text(refused).font(.subheadline).padding(16).frame(maxWidth: .infinity, alignment: .leading).cell()
            }
            VStack(spacing: 0) {
                if self.profile {
                    Row(title: "我的电脑", grouped: true, action: self.onComputers)
                    RowDivider()
                    let school = self.timetable.timetable.school
                    Row(title: school.isEmpty ? "大学课表 · 尚未导入" : "课表 · " + school, grouped: true) {
                        self.onClose()
                        self.timetable.shown = true
                    }
                    RowDivider()
                }
                self.accessRow
                if !self.profile {
                    RowDivider()
                    self.briefingSwitch
                }
            }
            .cell()
            VStack(spacing: 0) {
                Row(title: "待办", grouped: true) { self.onTodos(GrowFrom(rect: self.todoRow, radius: Glass.Radius.cell)) }
                    .place(self.$todoRow)
                RowDivider()
                Row(title: "手机记忆", grouped: true, action: self.onMemory)
                if !self.profile {
                    RowDivider()
                    Row(title: "课表", grouped: true) {
                        self.onClose()
                        self.timetable.shown = true
                    }
                    RowDivider()
                    Row(title: "我的电脑", grouped: true, action: self.onComputers)
                }
            }
            .cell()
            VStack(spacing: 0) {
                SkinRow()
                RowDivider()
                PhotoRow()
                RowDivider()
                Row(title: "使用引导", grouped: true) { self.guide = true }
                RowDivider()
                Row(title: "退出登录", grouped: true) { self.confirmExit = true }
            }
            .cell()
            Problem(text: self.doing.problem)
        }
    }

    /// The words open the letters; the switch beside them turns them on and off.
    private var briefingSwitch: some View {
        let on = self.model.cards.briefing
        return HStack {
            Button { self.onBriefing(GrowFrom(rect: self.briefingRow, radius: Glass.Radius.cell)) } label: {
                Text("每日早晚报 ›").frame(maxWidth: .infinity, minHeight: 54, alignment: .leading).contentShape(.rect)
            }
            .buttonStyle(RowPress())
            .accessibilityLabel("打开早晚报")
            if self.doing.busy, self.saving == "每日早晚报" { ProgressView().controlSize(.small).padding(.trailing, 6) }
            if let on {
                Toggle("每日早晚报", isOn: Binding(get: { on }, set: { next in
                    self.saving = "每日早晚报"
                    self.doing.run { try await self.model.cards.setBriefing(next) }
                }))
                .labelsHidden()
                .tint(Glass.accent)
                .disabled(self.doing.busy)
                .sensoryFeedback(.selection, trigger: on)
            }
        }
        .padding(.horizontal, 16)
        .place(self.$briefingRow)
    }

    private var accessRow: some View {
        let ready = self.host != nil && self.readDevice == self.host
        let full = ready ? self.model.cards.fullTrust : nil
        let name = self.model.computers?.first { $0.id == self.host }?.name ?? "当前电脑"
        return VStack(alignment: .leading, spacing: 0) {
            self.switchRow("完全访问", on: full) { try await self.model.cards.setFullTrust($0) }
            Group {
                if self.host == nil {
                    Text("电脑未连接")
                } else if !ready || (full == nil && self.doing.busy) {
                    Text("读取中…")
                } else if let full {
                    Text(full ? "\(name) · 发送和删除也不再确认" : "\(name) · 开启后发送、删除不再逐次确认")
                } else {
                    Button("没读到 · 点此重试") {
                        self.doing.run { try await self.model.cards.refreshTrust() }
                    }
                }
            }
            .font(.footnote).foregroundStyle(Glass.inkSoft)
            .padding(.horizontal, 16).padding(.bottom, 16)
        }
    }

    /// Unknown until the computer says: no switch rather than a wrong one, in a row of the same height.
    private func switchRow(_ title: String, on: Bool?, set: @escaping @MainActor (Bool) async throws -> Void) -> some View {
        HStack {
            Text(title).accessibilityHidden(on != nil)
            Spacer()
            // Spins until the computer answers.
            if self.doing.busy, self.saving == title { ProgressView().controlSize(.small).padding(.trailing, 6) }
            if let on {
                Toggle(title, isOn: Binding(get: { on }, set: { next in
                    self.saving = title
                    self.doing.run { try await set(next) }
                }))
                    .labelsHidden()
                    .tint(Glass.accent)
                    .disabled(self.doing.busy)
                    .sensoryFeedback(.selection, trigger: on)
            }
        }
        .padding(.horizontal, 16)
        .frame(height: 54)
    }
}
