import SwiftUI

/// The website's print look, in the app's own colours.
private enum Paper {
    static let ink = Glass.ink
    static let soft = Glass.inkSoft
    static let rule = Glass.edge
    static let rule2 = Glass.inkSoft.opacity(0.45)
    static let rose = Glass.primary
    static let roseInk = Glass.accent
    static let wash = Glass.accent.opacity(0.06)
    static let onRose = Glass.onPrimary

    /// The same italic serif the website uses; Latin only.
    static func latin(_ size: CGFloat) -> Font { .custom("CormorantGaramondLight-MediumItalic", size: size) }
    static func song(_ size: CGFloat) -> Font { .custom("Songti SC", size: size).weight(.semibold) }
}

func usageText(_ usedPercent: Int) -> String { usedPercent >= 100 ? "本周用量已用完" : "本周已用 \(usedPercent)%" }

func shortDate(_ atMs: Int64, calendar: Calendar = .current) -> String {
    let day = calendar.dateComponents([.month, .day], from: Date(timeIntervalSince1970: Double(atMs) / 1000))
    return "\(day.month ?? 0) 月 \(day.day ?? 0) 日"
}

private func dates(_ member: PinkieMembership) -> String {
    [member.resetsAt.map { "\(shortDate($0))重置" }, member.expiresAt.map { "\(shortDate($0))到期" }].compactMap { $0 }.joined(separator: " · ")
}

private struct UsageBar: View {
    let usedPercent: Int
    let track: Color
    let fill: Color
    var height: CGFloat = 6

    var body: some View {
        let share = CGFloat(min(max(self.usedPercent, 0), 100)) / 100
        GeometryReader { space in
            ZStack(alignment: .leading) {
                Capsule().fill(self.track)
                Capsule().fill(self.fill).frame(width: space.size.width * share)
            }
        }
        .frame(height: self.height)
        .accessibilityElement()
        .accessibilityLabel("本周用量")
        .accessibilityValue("\(self.usedPercent)%")
    }
}

/// What the account menu shows: the tier, this week's usage and the way to the plans page.
struct MembershipCell: View {
    let member: PinkieMembership
    let onUpgrade: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(self.member.name).font(.title2.weight(.semibold))
                Spacer()
                Button(action: self.onUpgrade) {
                    Text("升级").font(.subheadline.weight(.semibold)).foregroundStyle(Glass.onPrimary).padding(.horizontal, 18).padding(.vertical, 8).background(Glass.primary, in: .capsule)
                }
                .buttonStyle(.plain)
            }
            HStack(spacing: 8) {
                Text(usageText(self.member.usedPercent)).font(.subheadline.weight(.semibold))
                Spacer()
                Text(dates(self.member)).font(.caption).foregroundStyle(Glass.inkSoft)
            }
            UsageBar(usedPercent: self.member.usedPercent, track: Glass.edge, fill: Glass.accent)
        }
        .padding(16)
        .cell()
    }
}

/// From four fifths on, a line above the composer says where the week stands.
struct UsageNotice: View {
    let member: PinkieMembership
    let action: () -> Void

    var body: some View {
        if self.member.usedPercent >= 80 {
            Button(action: self.action) {
                Text("\(usageText(self.member.usedPercent)) · 查看档位")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(self.member.usedPercent >= 100 ? Glass.danger : Glass.ink)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 9)
                    .contentShape(.capsule)
            }
            .buttonStyle(.plain)
            .glass(.capsule)
        }
    }
}

/// The four tiers, on their own page. Nothing is sold here: a tier is opened with a code.
struct PlansView: View {
    let model: PinkieModel
    let onClose: () -> Void
    private struct ResetPrompt: Identifiable {
        let id = UUID()
        let code: String
        let owner: PinkieSession
        let preview: PinkieCodePreview?
    }

    @State private var prompt: ResetPrompt?
    @State private var code = ""
    @State private var note: String?
    @State private var doing = Doing()
    @FocusState private var typing: Bool

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                if let member = self.model.membership {
                    VStack(spacing: 16) {
                        self.header(member)
                        let most = max(2, member.plans.map(\.times).max() ?? 2)
                        VStack(spacing: 12) {
                            ForEach(member.plans, id: \.id) { plan in
                                PlanRow(plan: plan, current: plan.id == member.plan, most: most) { self.typing = true }
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 18)
                }
            }
            .scrollDismissesKeyboard(.interactively)
            VStack(spacing: 8) {
                if let line = self.doing.problem ?? self.note { Text(line).font(.subheadline).foregroundStyle(Paper.roseInk).multilineTextAlignment(.center) }
                self.ticket
            }
            .padding(.horizontal, 14)
            .padding(.top, 6)
            .padding(.bottom, 10)
        }
        .background { Backdrop() }
        .foregroundStyle(Paper.ink)
        .task { await self.model.refreshMembership() }
        .sheet(item: self.$prompt) { item in
            self.resetCard(item)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
    }

    private func resetCard(_ item: ResetPrompt) -> some View {
        let checking = item.preview?.pending == true
        return ScrollView {
            VStack(spacing: 16) {
                Image("ResetCard").resizable().scaledToFit().frame(width: 88, height: 88).accessibilityHidden(true)
                Text(item.preview == nil ? "本周额度已恢复" : "周额度重置卡")
                    .font(Paper.song(24)).foregroundStyle(Paper.roseInk)
                if let preview = item.preview {
                    Text("\(preview.planName) · 本周已用 \(preview.usedPercent)%").font(Paper.song(17))
                    Text(checking ? "只核实上次的结果，不会再次清零。" : "清零本周已用额度，不改变档位、到期日和下次自然重置时间。")
                        .font(Paper.song(15)).multilineTextAlignment(.center)
                } else {
                    Text("本周已用额度已清零，会员权益不变。").font(Paper.song(15))
                }
                HStack(spacing: 20) {
                    if item.preview != nil {
                        Button(action: { self.prompt = nil }) { Text("取消").font(Paper.song(16)) }
                    }
                    Button(action: {
                        self.prompt = nil
                        guard item.preview != nil else { return }
                        self.doing.run { try await self.applyCode(item.code, owner: item.owner) }
                    }) {
                        Text(item.preview == nil ? "知道了" : (checking ? "核实结果" : "确认重置"))
                            .font(Paper.song(16)).foregroundStyle(Paper.onRose)
                            .padding(.horizontal, 22).padding(.vertical, 12).background(Paper.rose, in: .capsule)
                    }
                }.buttonStyle(.plain)
            }
            .padding(24).frame(maxWidth: .infinity)
        }
        .foregroundStyle(Paper.ink)
        .background { Backdrop() }
    }

    private func header(_ member: PinkieMembership) -> some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    Diamond(size: 6).foregroundStyle(Paper.soft)
                    Text("会员").font(.caption).kerning(4).foregroundStyle(Paper.soft)
                    Paper.rule2.frame(width: 30, height: 1)
                }
                Text("四种档位").font(Paper.song(27)).kerning(2)
                Text([usageText(member.usedPercent), dates(member)].filter { !$0.isEmpty }.joined(separator: " · ")).font(.footnote).foregroundStyle(Paper.soft)
                UsageBar(usedPercent: member.usedPercent, track: Paper.rule, fill: Paper.roseInk, height: 4)
            }
            Button(action: self.onClose) {
                PocketGlyph("xmark", 16).font(.footnote.weight(.semibold)).frame(width: 44, height: 44).overlay(Circle().strokeBorder(Paper.rule)).contentShape(.circle)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("关闭")
        }
    }

    /// The redeem field as a torn-off ticket: label, a perforated line, the code, the button.
    private var ticket: some View {
        HStack(spacing: 0) {
            Text("兑换码").font(Paper.song(14)).kerning(2).padding(.leading, 18).padding(.trailing, 14).accessibilityHidden(true)
            Perforation().stroke(Paper.rule2, style: StrokeStyle(lineWidth: 1.5, dash: [4, 3])).frame(width: 2, height: 54)
            TextField("PINKIE-····-····", text: self.$code)
                .textInputAutocapitalization(.characters)
                .autocorrectionDisabled()
                .submitLabel(.done)
                .onSubmit(self.redeem)
                .disabled(self.doing.busy)
                .focused(self.$typing)
                .tint(Paper.roseInk)
                .padding(.horizontal, 12)
                .accessibilityLabel("输入兑换码")
                .onChange(of: self.code) { _, next in if next.count > 40 { self.code = String(next.prefix(40)) } }
            Button(action: self.redeem) {
                Text("兑换").font(.subheadline.weight(.semibold)).kerning(3).foregroundStyle(Paper.onRose).padding(.horizontal, 22).padding(.vertical, 12).background(Paper.rose, in: .capsule)
            }
            .buttonStyle(.plain)
            .opacity(self.doing.busy ? 0.45 : 1)
            .disabled(self.doing.busy)
        }
        .frame(minHeight: 56)
        .padding(.trailing, 6)
        .overlay(Capsule().strokeBorder(Paper.rule2))
    }

    private func redeem() {
        let typed = self.code.trimmingCharacters(in: .whitespacesAndNewlines)
        self.note = typed.isEmpty ? "请填写兑换码。" : nil
        guard !typed.isEmpty, let owner = self.model.session else { return }
        self.typing = false
        self.doing.run {
            let preview = try await self.model.previewCode(typed)
            guard owner == self.model.session else { return }
            if let preview, preview.kind == .weeklyReset {
                if preview.alreadyFull, preview.pending != true {
                    self.note = "本周额度尚未使用，无需重置，卡未消耗。"
                } else {
                    self.prompt = ResetPrompt(code: typed, owner: owner, preview: preview)
                }
                return
            }
            try await self.applyCode(typed, owner: owner)
        }
    }

    private func applyCode(_ typed: String, owner: PinkieSession) async throws {
        guard owner == self.model.session else { return }
        try await self.model.redeem(typed)
        guard owner == self.model.session else { return }
        self.code = ""
        if self.model.membership?.resetApplied == true {
            self.note = "本周额度已恢复。"
            self.prompt = ResetPrompt(code: "", owner: owner, preview: nil)
        } else {
            self.note = "已开通 \(self.model.membership?.name ?? "")。"
        }
    }
}

private struct PlanRow: View {
    let plan: PinkiePlan
    let current: Bool
    let most: Int
    let onBuy: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                if self.plan.id == "free" {
                    Text(self.plan.name).font(Paper.song(26)).kerning(3).foregroundStyle(Paper.ink)
                } else {
                    Text(self.plan.name).font(Paper.latin(36)).foregroundStyle(Paper.ink)
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 0) {
                    Text("×\(self.plan.times)").font(Paper.latin(32))
                    Text(self.plan.id == "free" ? "基础用量" : "免费档的 \(self.plan.times) 倍用量").font(.caption).foregroundStyle(Paper.soft)
                }
            }
            Scale(share: planShare(self.plan.times, self.most), color: self.current ? Paper.roseInk : Paper.soft)
            Flow(spacing: 14, lineSpacing: 6) {
                ForEach(self.plan.models, id: \.self) { model in
                    HStack(spacing: 6) {
                        Diamond(size: 4).foregroundStyle(Paper.rule2)
                        Text(model).font(.footnote).foregroundStyle(Paper.soft)
                    }
                }
            }
            if self.current {
                Text("当前档位").font(Paper.song(13)).kerning(3).foregroundStyle(Paper.roseInk)
            } else if self.plan.id != "free" {
                Button(action: self.onBuy) {
                    Text("未开放购买，请使用兑换码").font(.footnote).frame(maxWidth: .infinity, minHeight: 44).overlay(Capsule().strokeBorder(Paper.rule2)).contentShape(.capsule)
                }
                .buttonStyle(.plain)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 18)
        .padding(.vertical, 16)
        .background(LinearGradient(colors: [self.current ? Paper.wash : .clear, .clear], startPoint: .topLeading, endPoint: .bottomTrailing))
        .background(Glass.cell.opacity(0.82))
        .clipShape(.rect(cornerRadius: Glass.Radius.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Glass.Radius.card, style: .continuous).strokeBorder(self.current ? Paper.roseInk : Paper.rule, lineWidth: 1))
    }
}

/// Compare weekly capacities on a linear scale, independently of the account's usage.
func planShare(_ times: Int, _ most: Int) -> Double {
    min(1, max(0, Double(times) / Double(max(most, 1))))
}

/// Engraved ticks: the longer the row, the more the tier allows.
private struct Scale: View {
    let share: Double
    let color: Color

    var body: some View {
        Canvas { context, size in
            var x: CGFloat = 0
            while x < size.width * self.share {
                context.fill(Path(CGRect(x: x, y: 0, width: 1.5, height: size.height - 2)), with: .color(self.color))
                x += 4.5
            }
            context.fill(Path(CGRect(x: 0, y: size.height - 1, width: size.width, height: 1)), with: .color(Paper.rule2))
        }
        .frame(height: 10)
        .accessibilityHidden(true)
    }
}

private struct Diamond: View {
    let size: CGFloat

    var body: some View { Rectangle().frame(width: self.size, height: self.size).rotationEffect(.degrees(45)).accessibilityHidden(true) }
}

private struct Perforation: Shape {
    func path(in rect: CGRect) -> Path {
        Path { path in
            path.move(to: CGPoint(x: rect.midX, y: rect.minY))
            path.addLine(to: CGPoint(x: rect.midX, y: rect.maxY))
        }
    }
}

/// Model names side by side, wrapping onto new lines.
private struct Flow: Layout {
    let spacing: CGFloat
    let lineSpacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let places = self.places(width: proposal.width ?? .infinity, subviews: subviews)
        return CGSize(width: proposal.width ?? places.map(\.maxX).max() ?? 0, height: places.map(\.maxY).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        for (view, place) in zip(subviews, self.places(width: bounds.width, subviews: subviews)) {
            view.place(at: CGPoint(x: bounds.minX + place.minX, y: bounds.minY + place.minY), proposal: ProposedViewSize(place.size))
        }
    }

    private func places(width: CGFloat, subviews: Subviews) -> [CGRect] {
        var x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0
        return subviews.map { view in
            let size = view.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width {
                x = 0
                y += line + self.lineSpacing
                line = 0
            }
            defer {
                x += size.width + self.spacing
                line = max(line, size.height)
            }
            return CGRect(origin: CGPoint(x: x, y: y), size: size)
        }
    }
}
