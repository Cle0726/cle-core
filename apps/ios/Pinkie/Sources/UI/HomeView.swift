import OpenClawChatUI
import SwiftUI

struct HomeView: View {
    enum Sheet: String, Identifiable {
        case chats, menu
        var id: String { self.rawValue }
    }

    let model: PinkieModel
    let onComputers: () -> Void
    @Environment(\.scenePhase) private var phase
    @State private var sheet: Sheet?
    @State private var card: PinkieCard?
    @State private var full = false
    @State private var plans = false
    /// The menu closes first; two sheets cannot swap in one step.
    @State private var plansAfterMenu = false
    /// The user closed the small window for this piece of work; the next one shows it again.
    @State private var hiddenSince: Int64 = 0
    @State private var span: CGFloat = 390

    private var connected: Bool { self.model.connection == .on }
    /// The home with the computer on it, rather than a conversation.
    private var blank: Bool { self.model.chat.map(isBlank) ?? false }

    var body: some View {
        ZStack(alignment: .topTrailing) {
            if let chat = self.model.chat {
                ChatPane(chat: chat, cards: self.model.cards, member: self.model.membership, onPlans: { self.plans = true }, onOpen: { self.card = $0 }) {
                    DeskView(
                        live: self.model.live,
                        connected: self.connected,
                        watching: !self.full && self.sheet == nil && self.card == nil,
                        onOpen: { self.full = true },
                        onTakeOver: {
                            self.full = true
                            Task { try? await self.model.live.takeOver() }
                        },
                        // Words still waiting to be sent stay where they are.
                        onPick: { chat.input = chat.unsentDraft == nil || chat.input.isEmpty ? $0 : "\(chat.input)\n\($0)" }
                    )
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            let since = self.model.live.state.since
            if self.connected, self.model.live.state.available, since > 0, since != self.hiddenSince, !self.full, !self.blank {
                MiniWindow(live: self.model.live, onOpen: { self.full = true }, onClose: { self.hiddenSince = since }, span: self.span)
                    .padding(.top, 8)
                    .padding(.trailing, 14)
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { self.span = $0 }
        .safeAreaInset(edge: .top, spacing: 0) { self.bar }
        .sheet(item: self.$sheet, onDismiss: {
            guard self.plansAfterMenu else { return }
            self.plansAfterMenu = false
            self.plans = true
        }) { sheet in
            switch sheet {
            case .chats: ChatsSheet(model: self.model) { self.sheet = nil }.presentationDetents([.medium, .large])
            case .menu:
                MenuSheet(model: self.model, onPlans: {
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
        .fullScreenCover(isPresented: self.$full) { LiveView(live: self.model.live) { self.full = false } }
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
        self.plans = false
        self.plansAfterMenu = false
        self.sheet = nil
        self.card = nil
        chat.input = joinLines(chat.input, draft.text)
        for (index, picture) in draft.pictures.enumerated() {
            chat.addImageAttachment(data: picture, fileName: "shared-\(index + 1).jpg", mimeType: "image/jpeg")
        }
    }

    private var bar: some View {
        HStack {
            RoundButton(icon: "line.3.horizontal", label: "菜单") { self.sheet = .menu }
            Spacer(minLength: 8)
            // The right button never changes, so a tap aimed at it cannot land on something else.
            if self.blank {
                Button { self.sheet = .chats } label: { WordmarkTitle().frame(width: 120, height: 46).contentShape(.rect) }
                    .buttonStyle(Jelly())
                    .accessibilityHint("对话列表")
            } else {
                self.conversationBar
            }
            Spacer(minLength: 8)
            RoundButton(icon: "desktopcomputer", label: "看电脑") { self.full = true }.disabled(!self.connected).opacity(self.connected ? 1 : 0.5)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 6)
        .topFade()
    }

    @ViewBuilder private var conversationBar: some View {
        Button { self.sheet = .chats } label: {
            VStack(alignment: .center, spacing: 1) {
                Text(sessionTitle(self.model.chat?.sessionKey ?? self.model.mainKey, mainKey: self.model.mainKey, sessions: self.model.chat?.sessions ?? [])).font(.subheadline.weight(.semibold)).lineLimit(1)
                HStack(spacing: 5) {
                    Circle().fill(self.connected ? Glass.good : Glass.inkSoft.opacity(0.5)).frame(width: 7, height: 7)
                    Text(self.status).font(.caption2).foregroundStyle(Glass.inkSoft)
                }
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 7)
            .contentShape(.capsule)
            .glass(.capsule)
        }
        .buttonStyle(Jelly(down: 0.96))
        .frame(maxWidth: 230)
        .accessibilityElement(children: .combine)
        .accessibilityHint("对话列表")
    }

    private var status: String {
        if !self.connected { return "正在连接电脑" }
        return (self.model.chat?.pendingRunCount ?? 0) > 0 ? "正在干活" : "电脑在线"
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
                Button { self.start(Edit(key: entry.key, title: title, deleting: false)) } label: { Label("改名", systemImage: "pencil") }
                if canDeleteSession(entry.key, mainKey: self.model.mainKey) {
                    Button(role: .destructive) { self.start(Edit(key: entry.key, title: title, deleting: true)) } label: { Label("删除", systemImage: "trash") }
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
    let onPlans: () -> Void
    let onComputers: () -> Void
    @Environment(TimetableStore.self) private var timetable
    @State private var doing = Doing()
    @State private var saving = ""

    var body: some View {
        PaneSheet(title: self.model.session?.username ?? "") {
            ScrollView { self.rows }.scrollBounceBehavior(.basedOnSize)
        }
        .task { try? await self.model.cards.refreshTrust() }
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
                self.switchRow("完全授权", on: self.model.cards.fullTrust) { try await self.model.cards.setFullTrust($0) }
                RowDivider()
                self.switchRow("每日早晚报", on: self.model.cards.briefing) { try await self.model.cards.setBriefing($0) }
                RowDivider()
                Row(title: "课表", grouped: true) { self.timetable.shown = true }
                RowDivider()
                Row(title: "我的电脑", grouped: true, action: self.onComputers)
                RowDivider()
                SkinRow()
                RowDivider()
                Row(title: "退出登录", grouped: true) { self.doing.run { await self.model.signOut() } }
            }
            .cell()
            Problem(text: self.doing.problem)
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
