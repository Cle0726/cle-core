import SwiftUI
import UIKit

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

/// The animated counter and the bar share one value. No timer or permanent display link.
private struct ResetMeter: View, Animatable {
    var amount: Double
    nonisolated var animatableData: Double {
        get { self.amount }
        set { self.amount = newValue }
    }

    var body: some View {
        HStack(spacing: 12) {
            Text("本周已用").font(Paper.song(14))
            Text("\(Int(self.amount.rounded()))%").font(Paper.latin(28)).frame(width: 64)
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
            .overlay { Rectangle().strokeBorder(Self.edge).padding(5) }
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
                Text(verbatim: "来自 " + gift.sender).font(Paper.song(13)).foregroundStyle(Self.accent)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            ResetEmblem(size: 96)
                .rotationEffect(.degrees(self.turning ? -360 : 0)).scaleEffect(self.scale).accessibilityHidden(true)
            Text(verbatim: self.done ? "本周额度已满血回满" : self.title)
                .font(Paper.song(23)).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            if self.done {
                Text("怀表拨回了起点。碧琪陪你，慢慢把想做的事做完。").font(Paper.song(16))
            } else {
                Text(verbatim: self.gift?.message ?? "只清零本周用量，不改变档位、到期日和下次自然重置时间。")
                    .font(Paper.song(16)).lineSpacing(6).frame(maxWidth: .infinity, alignment: .leading)
                if self.pending || self.full {
                    Text(self.pending ? "只核实上次的结果，不会再次清零。" : "本周额度还是满的，先替你收进卡包，用完随时一键重置！")
                        .font(Paper.song(15)).foregroundStyle(Self.accent)
                }
                Divider()
                ResetMeter(amount: self.turning ? 0 : Double(min(max(self.used, 0), 100)))
            }
            if let error = self.doing.problem { Text(verbatim: error).font(Paper.song(14)).foregroundStyle(Self.accent) }
            Button(action: self.confirm) {
                Text(self.primary).font(Paper.song(16)).foregroundStyle(Glass.both(0xFFFDF7, 0xFFFDF7))
                    .padding(.horizontal, 22).padding(.vertical, 12).background(Glass.both(0x822744, 0x822744), in: .capsule)
            }
            if !self.done && !self.full {
                Button(action: self.close) {
                    Text(self.gift == nil ? "取消" : "先收进卡包").font(Paper.song(15))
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

/// The four tiers, on their own page. Nothing is sold here: a tier is opened with a code.
struct PlansView: View {
    let model: PinkieModel
    let onClose: () -> Void
    private struct ResetPrompt: Identifiable {
        let id = UUID()
        let code: String
        let owner: PinkieSession
        let preview: PinkieCodePreview
    }

    @State private var prompt: ResetPrompt?
    @State private var letter: GiftLetterItem?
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
                        if let gifts = member.gifts, !gifts.isEmpty {
                            VStack(alignment: .leading, spacing: 10) {
                                Text("碧琪送你的重置卡（\(gifts.count) 张）").font(Paper.song(16)).foregroundStyle(ResetLetter.accent)
                                ForEach(gifts) { gift in
                                    Button {
                                        guard let owner = self.model.session else { return }
                                        self.typing = false
                                        self.letter = GiftLetterItem(gift: gift, owner: owner, used: member.usedPercent)
                                        if gift.unread { Task { _ = try? await self.model.ackGift(gift.id) } }
                                    } label: {
                                        HStack {
                                            ResetEmblem(size: 42)
                                            Text(verbatim: (gift.pending == true ? "核实结果 · " : "") + gift.title)
                                                .font(Paper.song(15)).multilineTextAlignment(.leading)
                                        }
                                    }
                                    .buttonStyle(.plain).disabled(self.doing.busy)
                                }
                            }.frame(maxWidth: .infinity, alignment: .leading)
                            Divider()
                        }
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
                if let member = self.model.membership, !member.payment.isEmpty {
                    SupportCard(methods: member.payment) { self.typing = false }
                }
            }
            .padding(.horizontal, 14)
            .padding(.top, 6)
            .padding(.bottom, 10)
        }
        .background { Backdrop() }
        .foregroundStyle(Paper.ink)
        .task { await self.model.refreshMembership() }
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
            Divider()
            Button {
                self.dismissKeyboard()
                self.expanded.toggle()
            } label: {
                HStack(spacing: 6) {
                    SupportCupcake().stroke(ResetLetter.accent, lineWidth: 1).frame(width: 36, height: 30).accessibilityHidden(true)
                    Text("支持碧琪 · 请吃块小蛋糕").font(Paper.song(15)).foregroundStyle(Paper.ink)
                    Spacer(minLength: 0)
                    Text(self.expanded ? "收起收款码 ▴" : "展开收款码 ▾").font(Paper.song(12)).foregroundStyle(ResetLetter.accent)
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
                            Text(verbatim: code.name).font(Paper.song(14)).lineLimit(1)
                        }
                    }
                }
                Text("扫码可备注注册邮箱或昵称；如需升级会员或重置卡，核实后发兑换码")
                    .font(Paper.song(12)).foregroundStyle(Paper.soft).multilineTextAlignment(.center)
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
