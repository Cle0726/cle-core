import SwiftUI
import UIKit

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

/// The animated counter and the bar share one value. No timer or permanent display link.
private struct ResetMeter: View, Animatable {
    var amount: Double
    nonisolated var animatableData: Double {
        get { self.amount }
        set { self.amount = newValue }
    }

    var body: some View {
        HStack(spacing: 12) {
            Text("本周已用").font(.song(14))
            Text("\(Int(self.amount.rounded()))%").font(.cormorant(28)).frame(width: 64)
            Rectangle().fill(ResetLetter.edge.opacity(0.35))
                .overlay(alignment: .leading) {
                    Rectangle().fill(ResetLetter.accent).scaleEffect(x: CGFloat(self.amount / 100), y: 1, anchor: .leading)
                }.frame(height: 3)
        }
        .foregroundStyle(ResetLetter.accent)
    }
}

private struct ResetEmblem: View {
    let size: CGFloat
    var body: some View {
        Image("ResetCard").resizable().scaledToFit().frame(width: self.size, height: self.size)
            .colorMultiply(Glass.both(0xFBF8F1, 0xF1E8DD)).clipShape(Circle()).accessibilityHidden(true)
    }
}

private struct ResetLetter: View {
    static let edge = Glass.both(0xB49468, 0xB49468)
    static let accent = Glass.both(0x822744, 0xEFABC0)
    let title: String
    let used: Int
    let pending: Bool
    var gift: PinkieGift?
    let dismiss: (Bool) -> Void
    let apply: @MainActor () async throws -> Bool
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var doing = Doing()
    @State private var arrived = false
    @State private var turning = false
    @State private var scale: CGFloat = 1
    @State private var done = false
    private var full: Bool { self.used == 0 && !self.pending }
    private var primary: String {
        if self.done { return "知道了" }
        if self.doing.busy { return "正在恢复…" }
        if self.full { return "开心收下" }
        if self.pending { return "核实结果" }
        return self.gift == nil ? "确认重置" : "立即使用 · 恢复本周额度"
    }

    var body: some View {
        ZStack {
            Color.black.opacity(0.38).ignoresSafeArea().onTapGesture { self.close() }
            ViewThatFits(in: .vertical) {
                self.content.fixedSize(horizontal: false, vertical: true)
                ScrollView { self.content }
            }
            .frame(maxWidth: 406)
            .background(Glass.both(0xFBF8F1, 0x241C1F))
            .overlay { Rectangle().strokeBorder(Self.edge).padding(5).allowsHitTesting(false) }
            .border(Self.edge)
            .padding(20)
            .opacity(self.arrived ? 1 : 0)
            .scaleEffect(self.arrived ? 1 : 0.97)
            .onAppear { withAnimation(self.reduced ? nil : .easeOut(duration: 0.37)) { self.arrived = true } }
            .accessibilityAddTraits(.isModal)
            .accessibilityAction(.escape) { self.close() }
        }
    }

    private var content: some View {
        VStack(spacing: 15) {
            if let gift, !self.done {
                Text(verbatim: "来自 " + gift.sender).font(.song(13)).foregroundStyle(Self.accent)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            ResetEmblem(size: 96)
                .rotationEffect(.degrees(self.turning ? -360 : 0)).scaleEffect(self.scale).accessibilityHidden(true)
            Text(verbatim: self.done ? "本周额度已满血回满" : self.title)
                .font(.song(23)).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            if self.done {
                Text("怀表拨回了起点。碧琪陪你，慢慢把想做的事做完。").font(.song(16))
            } else {
                Text(verbatim: self.gift?.message ?? "只清零本周用量，不改变档位、到期日和下次自然重置时间。")
                    .font(.song(16)).lineSpacing(6).frame(maxWidth: .infinity, alignment: .leading)
                if self.pending || self.full {
                    Text(self.pending ? "只核实上次的结果，不会再次清零。" : "本周额度还是满的，先替你收进卡包，用完随时一键重置！")
                        .font(.song(15)).foregroundStyle(Self.accent)
                }
                Divider()
                ResetMeter(amount: self.turning ? 0 : Double(min(max(self.used, 0), 100)))
            }
            if let error = self.doing.problem { Text(verbatim: error).font(.song(14)).foregroundStyle(Self.accent) }
            Button(action: self.confirm) {
                Text(self.primary).font(.song(16)).foregroundStyle(Glass.both(0xFFFDF7, 0xFFFDF7))
                    .padding(.horizontal, 22).padding(.vertical, 12).background(Glass.both(0x822744, 0x822744), in: .capsule)
            }
            if !self.done && !self.full {
                Button(action: self.close) {
                    Text(self.gift == nil ? "取消" : "先收进卡包").font(.song(15))
                        .padding(.horizontal, 22).padding(.vertical, 11).overlay { Capsule().stroke(Self.edge) }
                }
            }
        }
        .buttonStyle(.plain).disabled(self.doing.busy)
        .foregroundStyle(Glass.both(0x2C2321, 0xF1E8DD)).padding(26)
    }

    private func close() {
        if !self.doing.busy { self.dismiss(self.done) }
    }

    private func confirm() {
        if self.done || self.full { self.close(); return }
        self.doing.run {
            guard try await self.apply() else { self.dismiss(false); return }
            if !self.reduced {
                withAnimation(.timingCurve(0.35, 0.04, 0.22, 1, duration: 1.2)) { self.turning = true }
                try await Task.sleep(for: .milliseconds(560))
                withAnimation(.easeOut(duration: 0.24)) { self.scale = 1.16 }
                try await Task.sleep(for: .milliseconds(240))
                withAnimation(.easeIn(duration: 0.13)) { self.scale = 0.87 }
                try await Task.sleep(for: .milliseconds(130))
                withAnimation(.spring(response: 0.28, dampingFraction: 0.58)) { self.scale = 1 }
                try await Task.sleep(for: .milliseconds(450))
            }
            withAnimation(self.reduced ? nil : .easeOut(duration: 0.22)) { self.done = true }
        }
    }
}

struct GiftLetterItem: Identifiable {
    let gift: PinkieGift
    let owner: PinkieSession
    let used: Int
    var id: String { self.gift.id }
}

struct GiftLetters: ViewModifier {
    let model: PinkieModel
    let eligible: Bool
    @Binding var letter: GiftLetterItem?

    func body(content: Content) -> some View {
        let unread = self.eligible && self.letter == nil ? self.model.membership?.gifts?.first(where: \.unread) : nil
        content
            .allowsHitTesting(self.letter == nil)
            .accessibilityHidden(self.letter != nil)
            .overlay {
                if let item = self.letter, item.owner == self.model.session {
                    ResetLetter(title: item.gift.title, used: item.used, pending: item.gift.pending == true, gift: item.gift) { used in
                        self.letter = nil
                        if !used {
                            Task {
                                guard self.model.session == item.owner else { return }
                                _ = try? await self.model.ackGift(item.id, dismiss: true)
                            }
                        }
                    } apply: {
                        guard self.model.session == item.owner else { return false }
                        try await self.model.useGift(item.id)
                        return self.model.session == item.owner && self.model.membership?.giftId == item.id
                    }
                    .id(item.id)
                }
            }
            .onChange(of: self.model.session) { _, _ in self.letter = nil }
            .task(id: unread?.id) {
                guard let unread, let owner = self.model.session, let member = self.model.membership else { return }
                guard (try? await self.model.ackGift(unread.id)) == true, self.model.session == owner,
                      !Task.isCancelled, self.letter == nil else { return }
                self.letter = GiftLetterItem(gift: unread, owner: owner, used: member.usedPercent)
            }
    }
}

/// The membership page: the card, the four tiers as tickets, and the code at the foot. Nothing is sold
/// here: a tier is opened with a code. As on Android.
struct PlansView: View {
    let model: PinkieModel
    let pull: PagePull
    let onClose: @MainActor () -> Void
    private struct ResetPrompt: Identifiable {
        let id = UUID()
        let code: String
        let owner: PinkieSession
        let preview: PinkieCodePreview
    }

    @State private var prompt: ResetPrompt?
    @State private var letter: GiftLetterItem?
    @FocusState private var typing: Bool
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
                    .padding(.bottom, (self.model.membership?.payment.isEmpty == false) ? Glass.Space.xs : Glass.Space.m)
                if let member = self.model.membership, !member.payment.isEmpty {
                    SupportCard(methods: member.payment) { self.typing = false }
                        .padding(.horizontal, Glass.Space.l)
                        .padding(.bottom, Glass.Space.m)
                }
            }
        }
        .foregroundStyle(Glass.ink)
        .task {
            await self.model.refreshMembership()
            self.reading = false
        }
        .allowsHitTesting(self.prompt == nil)
        .accessibilityHidden(self.prompt != nil)
        .overlay {
            if let item = self.prompt, self.model.session == item.owner {
                ResetLetter(title: "周额度重置卡", used: item.preview.usedPercent, pending: item.preview.pending == true) { _ in
                    self.prompt = nil
                } apply: {
                    try await self.applyCode(item.code, owner: item.owner)
                    return self.model.session == item.owner && self.model.membership?.resetApplied == true
                }
                .id(item.id)
            }
        }
        .onChange(of: self.model.session) { _, _ in self.prompt = nil }
        .modifier(GiftLetters(model: self.model, eligible: self.prompt == nil && !self.doing.busy && !self.typing, letter: self.$letter))
    }

    @ViewBuilder private var tiers: some View {
        if let member = self.model.membership {
            MembershipCard(member: member)
                .padding(.bottom, Glass.Space.m)
            if let gifts = member.gifts, !gifts.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    Text("碧琪送你的重置卡（\(gifts.count) 张）").font(.song(16)).foregroundStyle(ResetLetter.accent)
                    ForEach(gifts) { gift in
                        Button {
                            guard let owner = self.model.session else { return }
                            self.typing = false
                            self.letter = GiftLetterItem(gift: gift, owner: owner, used: member.usedPercent)
                            if gift.unread { Task { _ = try? await self.model.ackGift(gift.id) } }
                        } label: {
                            HStack(spacing: 10) {
                                ResetEmblem(size: 42)
                                Text(verbatim: (gift.pending == true ? "核实结果 · " : "") + gift.title)
                                    .font(.song(15)).multilineTextAlignment(.leading)
                                Spacer(minLength: 0)
                            }
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain).disabled(self.doing.busy)
                    }
                }
                .padding(Glass.Space.m)
                .frame(maxWidth: .infinity, alignment: .leading)
                .letterPaper()
                .padding(.bottom, Glass.Space.xs)
            }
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
                .focused(self.$typing)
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
        } else {
            self.note = "已开通 \(self.model.membership?.name ?? "")。"
        }
    }
}

private struct SupportCupcake: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            CGPoint(x: rect.minX + x * rect.width / 103, y: rect.minY + y * rect.height / 82)
        }
        path.move(to: point(26, 45))
        path.addLine(to: point(32, 71))
        path.addQuadCurve(to: point(71, 71), control: point(51, 79))
        path.addLine(to: point(77, 45))
        for x: CGFloat in [33, 41, 48, 55, 62, 70] {
            path.move(to: point(x, 50))
            path.addLine(to: point(51 + (x - 51) * 0.75, 72))
        }
        path.move(to: point(32, 42))
        path.addCurve(to: point(72, 27), control1: point(35, 33), control2: point(60, 40))
        path.addCurve(to: point(76, 46), control1: point(80, 32), control2: point(85, 42))
        path.addQuadCurve(to: point(65, 48), control: point(71, 50))
        path.addQuadCurve(to: point(52, 50), control: point(59, 53))
        path.addQuadCurve(to: point(38, 49), control: point(45, 54))
        path.addCurve(to: point(30, 32), control1: point(22, 51), control2: point(18, 38))
        path.move(to: point(38, 49))
        path.addCurve(to: point(75, 32), control1: point(46, 43), control2: point(66, 45))
        path.move(to: point(33, 39))
        path.addCurve(to: point(40, 22), control1: point(22, 34), control2: point(31, 23))
        path.move(to: point(39, 36))
        path.addCurve(to: point(57, 17), control1: point(47, 32), control2: point(84, 31))
        path.move(to: point(44, 16))
        path.addCurve(to: point(60, 19), control1: point(21, 33), control2: point(58, 30))
        path.addEllipse(in: CGRect(origin: point(44, 7), size: CGSize(width: rect.width * 0.12, height: rect.height * 0.15)))
        path.move(to: point(50, 9))
        path.addQuadCurve(to: point(59, 2), control: point(52, 3))
        path.move(to: point(18, 73))
        path.addQuadCurve(to: point(85, 73), control: point(51, 82))
        return path
    }
}

private struct SupportCard: View {
    let methods: [PinkiePaymentMethod]
    let dismissKeyboard: () -> Void
    @State private var expanded = false

    var body: some View {
        VStack(spacing: 8) {
            StitchLine()
            Button {
                self.dismissKeyboard()
                self.expanded.toggle()
            } label: {
                HStack(spacing: 6) {
                    SupportCupcake().stroke(Glass.accent, lineWidth: 1).frame(width: 36, height: 30).accessibilityHidden(true)
                    Text("支持碧琪 · 请吃块小蛋糕").font(.song(15)).foregroundStyle(Glass.ink)
                    Spacer(minLength: 0)
                    Text(self.expanded ? "收起收款码 ▴" : "展开收款码 ▾").font(.song(12)).foregroundStyle(Glass.accent)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if self.expanded {
                SupportCodes(methods: self.methods)
            }
        }
        .onChange(of: self.methods) { _, _ in self.expanded = false }
    }
}

private struct SupportCodes: View {
    let methods: [PinkiePaymentMethod]
    @State private var codes: [(name: String, image: UIImage)] = []

    var body: some View {
        ScrollView {
            if !self.codes.isEmpty {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: min(2, self.codes.count)), spacing: 10) {
                    ForEach(self.codes.indices, id: \.self) { index in
                        let code = self.codes[index]
                        VStack(spacing: 4) {
                            Image(uiImage: code.image).resizable().aspectRatio(contentMode: .fit)
                                .frame(maxWidth: 136, maxHeight: 136).background(Color.white)
                                .accessibilityLabel(Text(verbatim: code.name + "收款码"))
                            Text(verbatim: code.name).font(.song(14)).foregroundStyle(Glass.ink).lineLimit(1)
                        }
                    }
                }
                Text("扫码可备注注册邮箱或昵称；如需升级会员或重置卡，核实后发兑换码")
                    .font(.song(12)).foregroundStyle(Glass.inkSoft).multilineTextAlignment(.center)
                    .padding(.top, 6)
            }
        }
        .frame(maxHeight: 236)
        .scrollBounceBehavior(.basedOnSize)
        .task(id: self.methods) {
            self.codes = self.methods.compactMap { method in
                guard let payload = method.qr.split(separator: ",", maxSplits: 1).last,
                      let data = Data(base64Encoded: String(payload)), let image = UIImage(data: data)
                else { return nil }
                return (method.name, image)
            }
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
    private struct Line: Shape {
        func path(in rect: CGRect) -> Path {
            var line = Path()
            line.move(to: CGPoint(x: rect.midX, y: 0))
            line.addLine(to: CGPoint(x: rect.midX, y: rect.height))
            return line
        }
    }

    var body: some View {
        Line()
            .stroke(Glass.gold, style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
            .frame(width: 1)
            .frame(maxHeight: 68)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}
