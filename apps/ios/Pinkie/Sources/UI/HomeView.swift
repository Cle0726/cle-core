import OpenClawChatUI
import SwiftUI

struct HomeView: View {
    enum Sheet: String, Identifiable {
        case chats, menu, actions, memory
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
    /// The menu closes first; two sheets cannot swap in one step.
    @State private var plansAfterMenu = false
    @State private var memoryAfterMenu = false
    /// The user closed the small window for this piece of work; the next one shows it again.
    @State private var hiddenSince: Int64 = 0
    @State private var pinned = false
    @State private var folded = false
    @State private var takeOnOpen = false
    @State private var arrived = false
    @Environment(TimetableStore.self) private var timetable
    @Environment(\.accessibilityReduceMotion) private var still

    private var connected: Bool { self.model.connection == .on }
    private var watching: Bool { self.phase == .active && !self.full && !self.plans && self.sheet == nil && self.card == nil }

    var body: some View {
        GeometryReader { space in
            let waiting = !self.model.cards.waiting.isEmpty || !self.model.cards.commands.isEmpty
            let room = space.size.height >= 490
            let expanded = showDesk(folded: self.folded, waiting: waiting, room: room)
            VStack(spacing: 0) {
                self.bar.zIndex(1)
                self.desk(expanded: expanded, flexible: room && !waiting)
                    .scaleEffect(self.arrived || self.still ? 1 : 0.94)
                    .opacity(self.arrived || self.still ? 1 : 0)
                    .offset(y: self.arrived || self.still ? 0 : 32)
                MistTray(expanded: expanded, onFold: {
                    if room && !waiting { self.fold(expanded) } else { self.full = true }
                }) {
                    self.conversation
                }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .padding(.top, 12)
                    .opacity(self.arrived || self.still ? 1 : 0)
                    .offset(y: self.arrived || self.still ? 0 : 48)
                    .overlay(alignment: .topTrailing) {
                        let since = self.model.live.state.since
                        if !expanded, self.watching, self.connected, self.model.live.state.available, showMini(since: since, hidden: self.hiddenSince, pinned: self.pinned) {
                            GeometryReader { bounds in
                                if bounds.size.height >= 210 {
                                    MiniWindow(live: self.model.live, onOpen: { self.full = true }, onClose: { self.pinned = false; self.hiddenSince = since }, room: bounds.size)
                                        .padding(.top, 8)
                                        .padding(.trailing, 14)
                                        .frame(maxWidth: .infinity, alignment: .trailing)
                                }
                            }
                        }
                    }
            }
            .frame(width: space.size.width, height: space.size.height)
            .onAppear {
                withAnimation(self.still ? nil : .spring(response: 0.52, dampingFraction: 0.81).delay(0.12)) { self.arrived = true }
            }
            .sensoryFeedback(.selection, trigger: self.folded)
        }
        .onChange(of: self.model.live.state.since) { previous, now in
            if previous == 0, now > 0 { self.fold(true, manual: false) }
        }
        .sheet(item: self.$sheet, onDismiss: {
            if self.plansAfterMenu {
                self.plansAfterMenu = false
                self.plans = true
            } else if self.memoryAfterMenu {
                self.memoryAfterMenu = false
                self.sheet = .memory
            }
        }) { sheet in
            switch sheet {
            case .chats: ChatsSheet(model: self.model) { self.sheet = nil }.presentationDetents([.medium, .large])
            case .memory: MemorySheet(model: self.model) { self.sheet = nil }.presentationDetents([.fraction(0.76), .large])
            case .actions:
                PaneSheet(title: "快捷操作") {
                    DeskActions(onPick: self.pick, saved: self.model.memory.savedPlaybooks, onSchedule: {
                        self.sheet = nil
                        self.timetable.shown = true
                    })
                }
                .task(id: self.connected) {
                    guard self.connected else { return }
                    await self.model.memory.refreshPlaybooks()
                }
                .presentationDetents([.fraction(0.72), .large])
            case .menu:
                MenuSheet(model: self.model, onMemory: {
                    self.memoryAfterMenu = true
                    self.sheet = nil
                }, onPlans: {
                    self.plansAfterMenu = true
                    self.sheet = nil
                }, onComputers: {
                    self.sheet = nil
                    self.onComputers()
                })
                .presentationDetents([.fraction(0.68), .large])
            }
        }
        .background { Color.clear.fullScreenCover(isPresented: self.$plans) { PlansView(model: self.model) { self.plans = false } } }
        .sheet(item: self.$card) { card in CardSheet(cards: self.model.cards, card: card) { self.card = nil }.presentationDetents([.medium, .large]) }
        .fullScreenCover(isPresented: self.$full) { LiveView(live: self.model.live, takeOnOpen: self.takeOnOpen) { self.full = false; self.takeOnOpen = false } }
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
        .onChange(of: self.phase == .active && self.model.chat != nil, initial: true) { _, ready in if ready { self.takeShares() } }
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
        guard let chat = self.model.chat, let draft = ShareInbox()?.take(), !draft.isEmpty else { return }
        self.full = false
        self.takeOnOpen = false
        self.plans = false
        self.plansAfterMenu = false
        self.sheet = nil
        self.card = nil
        chat.input = joinLines(chat.input, draft.text)
        for (index, picture) in draft.pictures.enumerated() {
            chat.addImageAttachment(data: picture, fileName: "shared-\(index + 1).jpg", mimeType: "image/jpeg")
        }
    }

    private func fold(_ value: Bool, manual: Bool = true) {
        if manual {
            self.pinned = value
            self.hiddenSince = 0
        }
        withAnimation(self.still ? nil : .spring(response: 0.33, dampingFraction: 0.87)) { self.folded = value }
    }

    private func pick(_ text: String) {
        guard let chat = self.model.chat else { return }
        chat.input = joinLines(chat.input, text)
        self.sheet = nil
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
        if let chat = self.model.chat {
            ChatPane(chat: chat, cards: self.model.cards, member: self.model.membership, onPlans: { self.plans = true }, onOpen: { self.card = $0 }, onActions: { self.sheet = .actions }) {
                DeskActions(onPick: self.pick)
                    .background(Glass.pane, in: .rect(cornerRadius: 24))
                    .padding(.horizontal, 20)
            }
        } else {
            ProgressView()
        }
    }

    private var inkState: InkState {
        let live = self.model.live.state
        let chat = self.model.chat
        let pointer = live.working != nil || toolLabel(chat?.pendingToolCalls.last?.name) == "正在操作电脑"
        return .choose(pending: (chat?.pendingRunCount ?? 0) > 0, operating: self.connected && pointer, controlled: live.control != nil)
    }

    private var bar: some View {
        HStack {
            RoundButton(icon: "line.3.horizontal", label: "菜单") { self.sheet = .menu }
            Spacer(minLength: 8)
            Button { self.sheet = .chats } label: {
                RibbonTitle(cue: self.model.chat?.sessionKey ?? self.model.mainKey, state: self.inkState)
                    .contentShape(.rect)
            }
            .buttonStyle(Jelly(down: 0.96))
            .modifier(Landing(letter: self.letter))
            .accessibilityValue(sessionTitle(self.model.chat?.sessionKey ?? self.model.mainKey, mainKey: self.model.mainKey, sessions: self.model.chat?.sessions ?? []))
            .accessibilityHint("对话列表")
            Spacer(minLength: 8)
            RoundButton(icon: "desktopcomputer", label: "看电脑") { self.full = true }.disabled(!self.connected).opacity(self.connected ? 1 : 0.5)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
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
    let onClose: () -> Void
    /// What was known when the sheet opened; a refresh shows next time, so rows never move under a finger.
    @State private var known: [OpenClawChatSessionEntry] = []
    @State private var found: [OpenClawChatSessionEntry] = []
    @State private var query = ""
    @State private var edit: Edit?
    @State private var name = ""
    @State private var doing = Doing()

    private var all: [OpenClawChatSessionEntry] { self.known.isEmpty ? self.model.chat?.sessions ?? [] : self.known }
    private var words: String { self.query.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        PaneSheet(title: self.edit.map { String($0.title.prefix(24)) } ?? "对话") {
            if let edit = self.edit { self.editor(edit) } else { self.list }
        }
        .onAppear {
            self.known = self.model.chat?.sessions ?? []
            self.model.chat?.refresh()
        }
        .task(id: self.words) {
            guard !self.words.isEmpty, let chat = self.model.chat else { return }
            // Typing settles before the computer is asked.
            try? await Task.sleep(for: .milliseconds(300))
            guard !Task.isCancelled else { return }
            let found = await chat.fetchSessionList(search: self.words, archived: false)
            if !Task.isCancelled { self.found = found }
        }
    }

    @ViewBuilder private var list: some View {
        let mainKey = self.model.mainKey
        let rows = searchSessions(self.all, found: self.found, query: self.query, mainKey: mainKey)
        // The main conversation is always there, even before its first message.
        let bareMain = !self.all.contains { $0.key == mainKey } && (self.words.isEmpty || "Pinkie".localizedCaseInsensitiveContains(self.words))
        Field(label: "搜索", text: self.$query)
        ScrollView {
            VStack(spacing: 6) {
                if bareMain { Row(title: "Pinkie", selected: mainKey == self.model.chat?.sessionKey) { self.open(mainKey) } }
                ForEach(rows) { self.row($0) }
                if rows.isEmpty, !bareMain { Text("没有找到").foregroundStyle(Glass.inkSoft).frame(maxWidth: .infinity, alignment: .leading).padding(16) }
            }
        }
        Button {
            self.model.startNewChat()
            self.onClose()
        } label: { Text("新对话").frame(maxWidth: .infinity) }.buttonStyle(MainPill())
    }

    private func row(_ entry: OpenClawChatSessionEntry) -> some View {
        let title = sessionTitle(entry.key, mainKey: self.model.mainKey, sessions: [entry])
        return Row(title: title, selected: entry.key == self.model.chat?.sessionKey) { self.open(entry.key) }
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
        self.model.chat?.switchSession(to: key)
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

private struct MenuSheet: View {
    let model: PinkieModel
    let onMemory: () -> Void
    let onPlans: () -> Void
    let onComputers: () -> Void
    @Environment(TimetableStore.self) private var timetable
    @State private var doing = Doing()
    @State private var saving = ""
    @State private var guide = false
    @State private var readDevice: String?
    private var host: String? { self.model.connection == .on ? self.model.computerId : nil }
    @Environment(\.dismiss) private var closeMenu

    var body: some View {
        PaneSheet(title: self.model.session?.username ?? "") {
            ScrollView { self.rows }.scrollBounceBehavior(.basedOnSize)
        }
        .fullScreenCover(isPresented: self.$guide) {
            FirstLetter(returning: true) {
                self.guide = false
                self.closeMenu()
            }
        }
        .task(id: self.host) {
            self.readDevice = nil
            guard let host = self.host else { return }
            try? await self.model.cards.refreshTrust()
            if !Task.isCancelled { self.readDevice = host }
        }
        .task { try? await self.model.cards.refreshBriefing() }
        .task { await self.model.refreshMembership() }
    }

    private var rows: some View {
        VStack(spacing: 14) {
            if let member = self.model.membership { MembershipCell(member: member, onUpgrade: self.onPlans) }
            if let refused = self.model.uninvited {
                Text(refused).font(.subheadline).padding(16).frame(maxWidth: .infinity, alignment: .leading).cell()
            }
            VStack(spacing: 0) {
                self.accessRow
                RowDivider()
                Row(title: "手机记忆", grouped: true, action: self.onMemory)
                RowDivider()
                self.switchRow("每日早晚报", on: self.model.cards.briefing) { try await self.model.cards.setBriefing($0) }
                RowDivider()
                Row(title: "课表", grouped: true) { self.timetable.shown = true }
                RowDivider()
                Row(title: "我的电脑", grouped: true, action: self.onComputers)
                RowDivider()
                SkinRow()
                RowDivider()
                PhotoRow()
                RowDivider()
                Row(title: "使用引导", grouped: true) { self.guide = true }
                RowDivider()
                Row(title: "退出登录", grouped: true) { self.doing.run { await self.model.signOut() } }
            }
            .cell()
            Problem(text: self.doing.problem)
        }
    }

    private var accessRow: some View {
        let ready = self.host != nil && self.readDevice == self.host
        let full = ready ? self.model.cards.fullTrust : nil
        let name = self.model.computers?.first { $0.id == self.host }?.name ?? "当前电脑"
        return VStack(alignment: .leading, spacing: 0) {
            self.switchRow("完全访问", on: full) { try await self.model.cards.setFullTrust($0) }
            Group {
                if self.host == nil {
                    Text("连接电脑后可设置。")
                } else if !ready || (full == nil && self.doing.busy) {
                    Text("正在读取这台电脑的设置…")
                } else if let full {
                    Text(full ? "\(name) · 已开启。命令和插件自动批准，任务不再发确认卡。可随时接管或在此关闭。" : "\(name) · 开启后自动批准待处理和后续的命令、插件，发送和删除等操作不再逐次确认。")
                } else {
                    Button("未能读取访问状态 · 点此重试") {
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
