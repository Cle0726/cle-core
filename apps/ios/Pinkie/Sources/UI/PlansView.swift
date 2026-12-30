import SwiftUI

func usageText(_ usedPercent: Int) -> String { usedPercent >= 100 ? "本周用量已用完" : "本周已用 \(usedPercent)%" }

func shortDate(_ atMs: Int64, calendar: Calendar = .current) -> String {
    let day = calendar.dateComponents([.month, .day], from: Date(timeIntervalSince1970: Double(atMs) / 1000))
    return "\(day.month ?? 0) 月 \(day.day ?? 0) 日"
}

private func dates(_ member: PinkieMembership) -> String {
    [member.resetsAt.map { "\(shortDate($0))重置" }, member.expiresAt.map { "\(shortDate($0))到期" }].compactMap { $0 }.joined(separator: " · ")
}

/// The week's usage in the menu; the way to a bigger tier stands beside it and does not shout.
struct WeekUsage: View {
    let member: PinkieMembership
    let onUpgrade: (GrowFrom) -> Void
    @State private var place = CGRect.zero

    var body: some View {
        let out = self.member.usedPercent >= 100
        let days = dates(self.member)
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: Glass.Space.s) {
                VStack(alignment: .leading, spacing: 0) {
                    Text(out ? "本周用量已用完" : "本周用量").font(.song(14, .semibold, relativeTo: .subheadline)).foregroundStyle(Glass.inkSoft)
                    Text("\(self.member.usedPercent)%").font(.cormorant(46, relativeTo: .largeTitle))
                        .foregroundStyle(out ? Glass.danger : Glass.accent)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Button { self.onUpgrade(GrowFrom(rect: self.place, radius: 20)) } label: {
                    Text("升级").font(.song(14, .bold, relativeTo: .subheadline)).foregroundStyle(Glass.accent)
                        .padding(.horizontal, 20)
                        .frame(minHeight: 40)
                        .overlay(Capsule().strokeBorder(Glass.accent.opacity(0.6), lineWidth: 1))
                        .contentShape(.capsule)
                }
                .buttonStyle(Jelly(down: 0.95))
                .place(self.$place)
            }
            RibbonProgress(percent: self.member.usedPercent)
            if !days.isEmpty { Text(days).font(.caption).foregroundStyle(Glass.inkSoft) }
        }
    }
}

/// From four fifths on, a line above the composer says where the week stands.
struct UsageNotice: View {
    let member: PinkieMembership
    let action: (GrowFrom) -> Void
    @State private var place = CGRect.zero

    var body: some View {
        if self.member.usedPercent >= 80 {
            Button { self.action(GrowFrom(rect: self.place)) } label: {
                Text("\(usageText(self.member.usedPercent)) · 查看档位")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(self.member.usedPercent >= 100 ? Glass.danger : Glass.ink)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 9)
                    .contentShape(.capsule)
            }
            .buttonStyle(.plain)
            .glass(.capsule)
            .place(self.$place)
        }
    }
}

/// The membership page: the card, the four tiers as tickets, and the code at the foot. Nothing is sold
/// here: a tier is opened with a code. As on Android.
struct PlansView: View {
    let model: PinkieModel
    let pull: PagePull
    let onClose: @MainActor () -> Void
    @State private var code = ""
    @State private var note: String?
    @State private var reading = true
    @State private var doing = Doing()

    var body: some View {
        ZStack {
            Glass.base.ignoresSafeArea()
            HomePaper(charm: false)
            VStack(spacing: 0) {
                LetterHeader(title: "会员", english: "Member", pull: self.pull, onClose: self.onClose)
                ScrollView {
                    VStack(spacing: Glass.Space.s) { self.tiers }
                        .padding(.horizontal, Glass.Space.l)
                        .padding(.vertical, Glass.Space.m)
                }
                .scrollDismissesKeyboard(.interactively)
                .onScrollGeometryChange(for: CGFloat.self, of: { max(0, -($0.contentOffset.y + $0.contentInsets.top)) }) { _, over in
                    self.pull.overscrolled(over)
                }
                .onScrollPhaseChange { old, new in if old == .interacting, new != .interacting { self.pull.letGo() } }
                Text(self.doing.problem ?? self.note ?? "用兑换码开通")
                    .font(.caption)
                    .foregroundStyle(self.doing.problem != nil ? Glass.danger : Glass.inkSoft)
                    .multilineTextAlignment(.center)
                    .padding(.vertical, Glass.Space.s)
                    .padding(.horizontal, Glass.Space.l)
                self.ticket
                    .padding(.horizontal, Glass.Space.l)
                    // The seal hangs a little past the paper's edge when it is pressed in.
                    .padding(.bottom, Glass.Space.m)
            }
        }
        .foregroundStyle(Glass.ink)
        .task {
            await self.model.refreshMembership()
            self.reading = false
        }
    }

    @ViewBuilder private var tiers: some View {
        if let member = self.model.membership {
            MembershipCard(member: member)
                .padding(.bottom, Glass.Space.m)
            ForEach(Array(member.plans.enumerated()), id: \.element.id) { at, plan in
                PlanTicket(plan: plan, current: plan.id == member.plan, earlier: at > 0 ? member.plans[at - 1].models : [])
            }
            if member.plans.isEmpty {
                Button { self.reread() } label: { Text("刷新档位").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
            }
        } else if self.reading {
            PageSkeleton()
        } else {
            VStack(spacing: Glass.Space.l) {
                Postmark(date: "?", note: "会籍")
                Text("没读到会员信息").font(.song(17))
                Button { self.reread() } label: { Text("重试").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
                    .padding(.horizontal, Glass.Space.xl)
            }
            .padding(Glass.Space.xl)
            .frame(maxWidth: .infinity)
            .letterPaper()
        }
    }

    private func reread() {
        self.doing.run { await self.model.refreshMembership() }
    }

    /// The redeem field as a torn-off ticket: label, a perforated line, the code, the seal.
    private var ticket: some View {
        HStack(spacing: 0) {
            Text("兑换码").font(.song(16)).padding(.horizontal, Glass.Space.m)
            Perforation()
            TextField("PINKIE-····", text: self.$code)
                .textInputAutocapitalization(.characters)
                .autocorrectionDisabled()
                .submitLabel(.done)
                .onSubmit(self.redeem)
                .tint(Glass.accent)
                .padding(Glass.Space.m)
                .accessibilityLabel("输入兑换码")
                .disabled(self.doing.busy)
                .onChange(of: self.code) { _, next in
                    if next.count > 40 { self.code = String(next.prefix(40)) }
                    if !next.isEmpty {
                        self.note = nil
                        self.doing.clear()
                    }
                }
            SealButton(text: self.doing.busy ? "稍候" : "兑换", label: "兑换", enabled: !self.doing.busy, action: { self.redeem() })
                .padding(.trailing, Glass.Space.xs)
        }
        .padding(.vertical, Glass.Space.xs)
        .letterPaper()
    }

    private func redeem() {
        let typed = self.code.trimmingCharacters(in: .whitespacesAndNewlines)
        self.note = typed.isEmpty ? "请填写兑换码" : nil
        guard !typed.isEmpty else { return }
        self.doing.run {
            try await self.model.redeem(typed)
            self.code = ""
            self.note = "已开通 \(self.model.membership?.name ?? "")"
        }
    }
}

/// The paper that says whose membership this is, ruled twice in gold.
private struct MembershipCard: View {
    let member: PinkieMembership

    var body: some View {
        let out = self.member.usedPercent >= 100
        let reset = self.member.resetsAt.map { Date(timeIntervalSince1970: Double($0) / 1000) }
        let recovery = reset.map { Self.moment($0) }
        let caption = !out ? "\(self.member.usedPercent)%  本周用量" : reset != nil ? "恢复 · \(self.member.name)" : "本周用量已用完"
        let main = out ? recovery ?? self.member.name : self.member.name
        let days = dates(self.member)
        VStack(alignment: .leading, spacing: Glass.Space.xs) {
            HStack(spacing: Glass.Space.s) {
                VStack(alignment: .leading, spacing: 0) {
                    Text(out ? "本周用完了" : "会籍").font(.song(14, .semibold, relativeTo: .subheadline)).foregroundStyle(Glass.inkSoft)
                    Text(main).songLine(main, out ? 28 : 34, .bold, relativeTo: .title).foregroundStyle(out ? Glass.primary : Glass.ink)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if !out, let reset {
                    let day = Calendar.current.dateComponents([.month, .day], from: reset)
                    Postmark(date: "\(day.month ?? 0)·\(day.day ?? 0)", note: "重置")
                }
            }
            Text(caption).font(.song(20, relativeTo: .title3)).foregroundStyle(Glass.primary)
            RibbonProgress(percent: self.member.usedPercent)
            if !days.isEmpty { Text(days).font(.caption).foregroundStyle(Glass.inkSoft) }
        }
        .padding(Glass.Space.l)
        .overlay(RoundedRectangle(cornerRadius: Glass.Radius.paper).strokeBorder(Glass.gold.opacity(0.45), lineWidth: 1))
        .padding(6)
        .overlay(RoundedRectangle(cornerRadius: Glass.Radius.paper).strokeBorder(Glass.gold, lineWidth: 1))
        .letterPaper()
    }

    private static func moment(_ date: Date) -> String {
        let at = Calendar.current.dateComponents([.month, .day, .hour, .minute], from: date)
        return "\(at.month ?? 0) 月 \(at.day ?? 0) 日 " + String(format: "%02d:%02d", at.hour ?? 0, at.minute ?? 0)
    }
}

/// One tier: how many times the free amount, then its name and what it opens. A tap lists every model.
private struct PlanTicket: View {
    let plan: PinkiePlan
    let current: Bool
    let earlier: [String]
    @State private var expanded = false
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        Button {
            withAnimation(self.still ? nil : .spring(response: 0.3, dampingFraction: 0.85)) { self.expanded.toggle() }
        } label: {
            HStack(spacing: 0) {
                VStack(spacing: 2) {
                    Text("×\(self.plan.times)").font(.song(22)).foregroundStyle(Glass.primary)
                    Text("用量").font(.caption).foregroundStyle(Glass.inkSoft)
                }
                .frame(width: 82)
                Perforation()
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: Glass.Space.s) {
                        Text(self.plan.name).songLine(self.plan.name, 18, .bold, relativeTo: .headline)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if self.current {
                            Text("当前").font(.caption).foregroundStyle(Glass.primary)
                                .padding(Glass.Space.xs)
                                .overlay(RoundedRectangle(cornerRadius: Glass.Radius.paper).strokeBorder(Glass.primary, lineWidth: 1))
                                .rotationEffect(.degrees(-8))
                        }
                        PocketGlyph(self.expanded ? "chevron.up" : "chevron.right", 14).foregroundStyle(Glass.primary)
                    }
                    Text(self.models).font(.caption).foregroundStyle(Glass.inkSoft).lineLimit(self.expanded ? nil : 1).multilineTextAlignment(.leading)
                }
                .padding(Glass.Space.m)
            }
            .padding(.vertical, Glass.Space.xs)
            .overlay { if self.current { RoundedRectangle(cornerRadius: Glass.Radius.paper).strokeBorder(Glass.primary, lineWidth: 1) } }
            .letterPaper()
            .contentShape(.rect)
        }
        .buttonStyle(Jelly(down: 0.97))
        .accessibilityAddTraits(self.current ? .isSelected : [])
    }

    private var models: String {
        guard self.expanded else { return modelHighlight(self.plan.models, previous: self.earlier) }
        return self.plan.models.isEmpty ? "暂无模型" : self.plan.models.joined(separator: "、")
    }
}

/// Compare weekly capacities on a linear scale, independently of the account's usage.
func planShare(_ times: Int, _ most: Int) -> Double {
    min(1, max(0, Double(times) / Double(max(most, 1))))
}

/// What a tier adds over the one before it, or its first two models.
func modelHighlight(_ models: [String], previous: [String]) -> String {
    var names: [String] = []
    for name in models where !name.trimmingCharacters(in: .whitespaces).isEmpty && !name.hasSuffix("全部") && !names.contains(name) { names.append(name) }
    let added = names.filter { !previous.contains($0) }
    if !previous.isEmpty, !added.isEmpty { return "多了 " + added.prefix(2).joined(separator: "、") }
    if !names.isEmpty { return names.prefix(2).joined(separator: "、") }
    return models.first { !$0.trimmingCharacters(in: .whitespaces).isEmpty } ?? "暂无模型"
}

/// The line a ticket tears along.
private struct Perforation: View {
    var body: some View {
        Canvas { context, size in
            var line = Path()
            line.move(to: CGPoint(x: size.width / 2, y: 0))
            line.addLine(to: CGPoint(x: size.width / 2, y: size.height))
            context.stroke(line, with: .color(Glass.gold), style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
        }
        .frame(width: 1)
        .frame(maxHeight: 68)
        .accessibilityHidden(true)
    }
}
