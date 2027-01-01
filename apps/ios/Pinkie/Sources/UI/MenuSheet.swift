import SwiftUI

/// The cloud service authenticates the user itself. This link carries no credentials.
func cloudWorkspaceURL(_ plan: String?) -> URL? {
    guard plan == "dev" || plan == "max" else { return nil }
    return URL(string: "https://api.cle0726.cv/cloud/")
}

/// The account and everything the menu holds, as one letter: who, how much of the week is used, four
/// stamps for the pages, then the paper, the switches, the picture and the way out. As on Android.
struct MenuSheet: View {
    @Environment(\.openURL) private var openCloud
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var leaving = false
    let model: PinkieModel
    let onProfile: (GrowFrom) -> Void
    let onTodos: (GrowFrom) -> Void
    let onBriefing: (GrowFrom) -> Void
    let onMemory: () -> Void
    let onPlans: (GrowFrom) -> Void
    let onComputers: () -> Void
    let onClose: () -> Void
    @Environment(TimetableStore.self) private var timetable
    @State private var doing = Doing()
    @State private var saving = ""
    @State private var guide = false
    @State private var readDevice: String?
    @State private var profileRow = CGRect.zero
    @State private var todoStamp = CGRect.zero
    @State private var briefingRow = CGRect.zero
    @State private var memberKey = CGRect.zero
    private var host: String? { self.model.connection == .on ? self.model.computerId : nil }
    private var hostName: String { self.model.computers?.first { $0.id == self.host }?.name ?? "当前电脑" }

    var body: some View {
        ScrollViewReader { scroller in
            ScrollView {
                VStack(spacing: Glass.Space.l) {
                    self.who
                    self.menuPage
                }
                .padding(.horizontal, Glass.Space.l)
                .padding(.vertical, Glass.Space.m)
            }
            .scrollBounceBehavior(.basedOnSize)
            // The question opens under the fold of a sheet that scrolls: bring its two keys into sight.
            .onChange(of: self.leaving) { _, asked in
                if asked { Task { @MainActor in withAnimation { scroller.scrollTo("leave", anchor: .bottom) } } }
            }
        }
        .foregroundStyle(Glass.ink)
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
        .task(id: "\(self.model.session?.deviceId ?? ""):\(self.host ?? "")") {
            if self.model.session != nil { try? await self.model.syncProfile() }
        }
        .task { try? await self.model.cards.refreshBriefing() }
        .task { await self.model.refreshMembership() }
    }

    private var who: some View {
        let profile = self.model.memory.profile
        let name = profile?.displayName.isEmpty == false ? (profile?.displayName ?? "") : (self.model.session?.username ?? "我的账号")
        let tier = self.model.membership?.name ?? ""
        let line = [tier, self.host == nil ? "电脑未连接" : self.hostName].filter { !$0.isEmpty }.joined(separator: " · ")
        return Button {
            self.onProfile(GrowFrom(rect: self.profileRow, radius: Glass.Radius.paper))
        } label: {
            HStack(spacing: Glass.Space.m) {
                UserPortrait(name: name, avatar: profile?.avatar ?? "", accent: profile?.accent ?? "rose", size: 54)
                VStack(alignment: .leading, spacing: Glass.Space.xs) {
                    Text(name).songLine(name, 20, .bold, relativeTo: .title3).lineLimit(1)
                    Text(line).font(.footnote).foregroundStyle(Glass.inkSoft).lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Text("资料 ›").font(.song(14, .semibold, relativeTo: .subheadline)).foregroundStyle(Glass.accent)
            }
            .contentShape(.rect)
        }
        .buttonStyle(Jelly(down: 0.97))
        .place(self.$profileRow)
        .accessibilityIdentifier("menu-profile")
    }

    @ViewBuilder private var menuPage: some View {
        if let member = self.model.membership {
            WeekUsage(member: member, onUpgrade: self.onPlans)
        } else {
            Button { self.onPlans(GrowFrom(rect: self.memberKey)) } label: {
                Text("会员 ›").font(.song(16, .bold)).foregroundStyle(Glass.accent)
                    .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                    .contentShape(.rect)
            }
            .buttonStyle(RowPress())
            .place(self.$memberKey)
        }
        if let workspace = cloudWorkspaceURL(self.model.membership?.plan) {
            Button { self.openCloud(workspace) } label: {
                Text("云端对话  ·  电脑离线也能继续  ›")
                    .font(.song(15, .semibold, relativeTo: .subheadline))
                    .foregroundStyle(Glass.primary)
                    .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                    .contentShape(.rect)
            }
            .buttonStyle(RowPress())
        }
        if let refused = self.model.uninvited {
            Text(refused).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
        }
        self.stamps
        self.lines
        Problem(text: self.doing.problem)
    }

    // MARK: The four stamps

    private var stamps: some View {
        Grid(horizontalSpacing: Glass.Space.s, verticalSpacing: Glass.Space.s) {
            GridRow {
                self.todoTicket
                self.classTicket
            }
            GridRow {
                MenuStamp(title: "记忆", icon: "book", small: "记着", words: "\(self.model.memories.records.count) 件事", label: "手机记忆", action: self.onMemory)
                MenuStamp(
                    title: "电脑", icon: "desktopcomputer", small: self.host == nil ? "还没连上" : "已连接",
                    words: self.host == nil ? "去连接 ›" : self.hostName, label: "我的电脑", action: self.onComputers)
            }
        }
    }

    private var todoTicket: some View {
        let next = self.model.todos.items.first { !$0.done }
        let when = next.map { todoWhen($0.due, timed: $0.timed, now: Date()) } ?? ""
        return MenuStamp(
            title: "待办", icon: "checklist",
            small: next == nil ? "没有要做的" : ["下一件", when].filter { !$0.isEmpty }.joined(separator: " · "),
            words: next?.title ?? "记一件 ›",
            label: "待办",
            action: { self.onTodos(GrowFrom(rect: self.todoStamp, radius: Glass.Radius.paper)) })
            .place(self.$todoStamp)
    }

    private var classTicket: some View {
        let table = self.timetable.timetable
        let lesson = table.next(Moment(Date()))
        let note: (small: String, words: String) =
            if table.courses.isEmpty {
                ("还没有课表", "导入 ›")
            } else if let lesson {
                ("下一节" + (lesson.start.map { " · " + clock($0) } ?? ""), lesson.course.name)
            } else {
                ("这周没课了", "看课表 ›")
            }
        return MenuStamp(title: "课表", icon: "calendar", small: note.small, words: note.words, label: "课表") {
            self.onClose()
            self.timetable.shown = true
        }
    }

    // MARK: The lines under the stamps

    private var lines: some View {
        VStack(spacing: 0) {
            SkinRow()
            StitchLine()
            self.briefingSwitch
            StitchLine()
            self.accessRow
            StitchLine()
            PhotoRow()
            StitchLine()
            UpdateRow()
            StitchLine()
            self.leave.id("leave")
        }
    }

    /// The words open the letters; the switch beside them turns them on and off.
    private var briefingSwitch: some View {
        let on = self.model.cards.briefing
        return HStack {
            Button { self.onBriefing(GrowFrom(rect: self.briefingRow, radius: Glass.Radius.paper)) } label: {
                Text("每日早晚报 ›").font(.song(16)).frame(maxWidth: .infinity, minHeight: 54, alignment: .leading).contentShape(.rect)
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
        .padding(.horizontal, Glass.Space.l)
        .place(self.$briefingRow)
    }

    /// Unknown until the computer says: no switch rather than a wrong one, in a row of the same height.
    private var accessRow: some View {
        let ready = self.host != nil && self.readDevice == self.host
        let full = ready ? self.model.cards.fullTrust : nil
        return HStack {
            Text("完全访问").font(.body).accessibilityHidden(full != nil)
            Spacer()
            if self.doing.busy, self.saving == "完全访问" { ProgressView().controlSize(.small).padding(.trailing, 6) }
            if let full {
                Toggle("完全访问", isOn: Binding(get: { full }, set: { next in
                    self.saving = "完全访问"
                    self.doing.run { try await self.model.cards.setFullTrust(next) }
                }))
                .labelsHidden()
                .tint(Glass.accent)
                .disabled(self.doing.busy)
                .sensoryFeedback(.selection, trigger: full)
            } else if self.host == nil {
                Text("未连接").font(.footnote).foregroundStyle(Glass.inkSoft)
            } else if !ready || self.doing.busy {
                Text("读取中…").font(.footnote).foregroundStyle(Glass.inkSoft)
            } else {
                Button("重试 ›") {
                    self.saving = "完全访问"
                    self.doing.run { try await self.model.cards.refreshTrust() }
                }
                .font(.footnote).foregroundStyle(Glass.accent)
            }
        }
        .padding(.horizontal, Glass.Space.l)
        .frame(minHeight: 54)
    }

    @ViewBuilder private var leave: some View {
        if self.leaving {
            VStack(alignment: .leading, spacing: Glass.Space.m) {
                Text("退出后要重新登录，确定吗？").font(.subheadline)
                HStack(spacing: Glass.Space.m) {
                    Button { self.leaving = false } label: { Text("取消").frame(maxWidth: .infinity) }
                        .buttonStyle(QuietPill())
                    Button { self.doing.run { await self.model.signOut() } } label: { Text("确认退出").frame(maxWidth: .infinity) }
                        .buttonStyle(MainPill(working: self.doing.busy))
                }
                .disabled(self.doing.busy)
            }
            .padding(.top, Glass.Space.m)
            // The keys' lower lip is drawn past their bounds.
            .padding(.bottom, Glass.Space.s)
        } else {
            HStack(spacing: 0) {
                self.foot("使用引导", Glass.inkSoft) { self.guide = true }
                Spacer(minLength: 0)
                self.foot("退出登录", Glass.accent) { self.leaving = true }
            }
        }
    }

    private func foot(_ words: String, _ color: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(words).font(.song(14, .semibold, relativeTo: .subheadline)).foregroundStyle(color)
                .padding(.horizontal, Glass.Space.l)
                .frame(minHeight: 48)
                .contentShape(.rect)
        }
        .buttonStyle(RowPress())
    }
}

/// One of the four stamps: a quiet line, and the thing itself.
private struct MenuStamp: View {
    let title: String
    let icon: String
    let small: String
    let words: String
    var label: String?
    let action: () -> Void

    var body: some View {
        Button(action: self.action) {
            VStack(alignment: .leading, spacing: Glass.Space.xs) {
                HStack(spacing: Glass.Space.xs) {
                    Text(self.title).font(.song(17, .bold, relativeTo: .headline)).lineLimit(1)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    PocketGlyph(self.icon, 22).foregroundStyle(Glass.gold)
                }
                Text(self.small).font(.caption).foregroundStyle(Glass.inkSoft).lineLimit(1)
                Text(self.words).songLine(self.words, 14, relativeTo: .subheadline).lineLimit(2).multilineTextAlignment(.leading)
            }
            .padding(Glass.Space.m)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .stamp(Glass.paper)
            .contentShape(.rect)
        }
        .buttonStyle(Jelly(down: 0.96))
        .accessibilityLabel(self.label ?? self.title)
        .accessibilityValue("\(self.small)，\(self.words)")
    }
}
