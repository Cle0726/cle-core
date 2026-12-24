import OpenClawChatUI
import SwiftUI

struct HomeView: View {
    enum Sheet: String, Identifiable {
        case chats, menu
        var id: String { self.rawValue }
    }

    let model: PinkieModel
    let onComputers: () -> Void
    @State private var sheet: Sheet?
    @State private var card: PinkieCard?
    @State private var full = false
    @State private var plans = false
    /// The menu closes first; two sheets cannot swap in one step.
    @State private var plansAfterMenu = false
    /// The user closed the small window for this piece of work; the next one shows it again.
    @State private var hiddenSince: Int64 = 0

    private var connected: Bool { self.model.connection == .on }

    var body: some View {
        ZStack(alignment: .topTrailing) {
            if let chat = self.model.chat {
                ChatPane(chat: chat, cards: self.model.cards, member: self.model.membership, onPlans: { self.plans = true }) { self.card = $0 }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            let since = self.model.live.state.since
            if self.connected, self.model.live.state.available, since > 0, since != self.hiddenSince, !self.full {
                MiniWindow(live: self.model.live, onOpen: { self.full = true }, onClose: { self.hiddenSince = since })
                    .padding(.top, 8)
                    .padding(.trailing, 14)
            }
        }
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

    private var bar: some View {
        HStack {
            RoundButton(icon: "line.3.horizontal", label: "菜单") { self.sheet = .menu }
            Spacer(minLength: 8)
            Button { self.sheet = .chats } label: {
                HStack(spacing: 9) {
                    Avatar(size: 36)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(sessionTitle(self.model.chat?.sessionKey ?? self.model.mainKey, mainKey: self.model.mainKey, sessions: self.model.chat?.sessions ?? [])).font(.subheadline.weight(.semibold)).lineLimit(1)
                        HStack(spacing: 5) {
                            Circle().fill(self.connected ? Glass.good : Glass.inkSoft.opacity(0.5)).frame(width: 7, height: 7)
                            Text(self.status).font(.caption2).foregroundStyle(Glass.inkSoft)
                        }
                    }
                }
                .padding(.leading, 6)
                .padding(.trailing, 16)
                .padding(.vertical, 5)
                .contentShape(.capsule)
            }
            .buttonStyle(.plain)
            .glass(.capsule)
            .frame(maxWidth: 230)
            .accessibilityElement(children: .combine)
            .accessibilityHint("对话列表")
            Spacer(minLength: 8)
            RoundButton(icon: "desktopcomputer", label: "看电脑") { self.full = true }.disabled(!self.connected).opacity(self.connected ? 1 : 0.5)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 6)
    }

    private var status: String {
        if !self.connected { return "正在连接电脑" }
        return (self.model.chat?.pendingRunCount ?? 0) > 0 ? "正在干活" : "电脑在线"
    }
}

private struct Row: View {
    let title: String
    var selected = false
    let action: () -> Void

    var body: some View {
        Button(action: self.action) {
            Text(self.title)
                .fontWeight(self.selected ? .semibold : .regular)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .background(self.selected ? Glass.picked : Glass.cell, in: .rect(cornerRadius: Glass.Radius.cell, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

private struct ChatsSheet: View {
    let model: PinkieModel
    let onClose: () -> Void

    var body: some View {
        PaneSheet(title: "对话") {
            let sessions = self.model.chat?.sessions ?? []
            let rows = visibleSessions(sessions, mainKey: self.model.mainKey)
            ScrollView {
                VStack(spacing: 6) {
                    if !rows.contains(where: { $0.key == self.model.mainKey }) { self.row(self.model.mainKey, sessions) }
                    ForEach(rows) { self.row($0.key, sessions) }
                }
            }
            Button {
                self.model.startNewChat()
                self.onClose()
            } label: { Text("新对话").frame(maxWidth: .infinity) }.buttonStyle(MainPill())
        }
        .onAppear { self.model.chat?.refresh() }
    }

    private func row(_ key: String, _ sessions: [OpenClawChatSessionEntry]) -> some View {
        Row(title: sessionTitle(key, mainKey: self.model.mainKey, sessions: sessions), selected: key == self.model.chat?.sessionKey) {
            self.model.chat?.switchSession(to: key)
            self.onClose()
        }
    }
}

private struct MenuSheet: View {
    let model: PinkieModel
    let onPlans: () -> Void
    let onComputers: () -> Void
    @Environment(TimetableStore.self) private var timetable
    @State private var doing = Doing()

    var body: some View {
        PaneSheet(title: self.model.session?.username ?? "") {
            ScrollView { self.rows }.scrollBounceBehavior(.basedOnSize)
        }
        .task { try? await self.model.cards.refreshTrust() }
        .task { await self.model.refreshMembership() }
    }

    private var rows: some View {
        VStack(spacing: 14) {
            if let member = self.model.membership { MembershipCell(member: member, onUpgrade: self.onPlans) }
            VStack(spacing: 6) {
                if let full = self.model.cards.fullTrust {
                    Toggle("完全授权", isOn: Binding(get: { full }, set: { on in self.doing.run { try await self.model.cards.setFullTrust(on) } }))
                        .padding(.horizontal, 16)
                        .padding(.vertical, 11)
                        .cell()
                        .disabled(self.doing.busy)
                }
                Row(title: "课表") { self.timetable.shown = true }
                Row(title: "我的电脑", action: self.onComputers)
                Row(title: "退出登录") { self.doing.run { await self.model.signOut() } }
            }
            Problem(text: self.doing.problem)
        }
    }
}
