import SwiftUI

extension Timetable {
    /// A one-line preview must not confuse an ongoing class with the next one.
    func upcoming(_ now: Moment) -> Lesson? {
        for ahead in 0...7 {
            if let lesson = self.lessons(on: now.day + ahead).first(where: { ($0.startsAt.map { $0 > now }) == true }) {
                return lesson
            }
        }
        return nil
    }
}

func showDesk(folded: Bool, waiting: Bool, room: Bool) -> Bool {
    room && !folded && !waiting
}

/// The picture is independent of chat history. The strip below it stays reachable even with the keyboard up.
struct DeskView: View {
    let live: PinkieLive
    let connected: Bool
    let watching: Bool
    let expanded: Bool
    let task: String?
    let onSessions: () -> Void
    let onFold: () -> Void
    let onOpen: () -> Void
    let onTakeOver: () -> Void
    @Environment(\.accessibilityReduceMotion) private var still
    @AppStorage("pinkie.light") private var light = LensLight.folio
    @GestureState(resetTransaction: Transaction(animation: .spring(response: 0.32, dampingFraction: 0.88))) private var drag = CGFloat.zero

    private var open: Bool { self.connected && self.live.state.available }
    private var operating: Bool { self.live.state.working != nil && self.live.state.control == nil }
    private var status: String {
        if !self.connected { return "正在连接电脑" }
        return self.live.state.since > 0 ? self.live.state.label : self.task ?? "电脑在线"
    }

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 0) {
                if self.expanded {
                    Button(action: self.onOpen) {
                        Color.clear
                            .aspectRatio(1.6, contentMode: .fit)
                            .overlay { self.picture }
                            .background(Color(red: 0.075, green: 0.13, blue: 0.20))
                            .clipShape(.rect(cornerRadius: 25, style: .continuous))
                            .contentShape(.rect)
                    }
                    .buttonStyle(Jelly(down: 0.98))
                    .accessibilityLabel("电脑画面")
                    .disabled(!self.open)
                    .padding([.horizontal, .top], 5)
                    .transition(.opacity)
                }
                self.controls
            }
            .background(Glass.pane, in: .rect(cornerRadius: 30, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 30, style: .continuous).strokeBorder(
                LinearGradient(colors: [.white.opacity(0.65), Glass.edge, .white.opacity(0.25)], startPoint: .topLeading, endPoint: .bottomTrailing)))
            .shadow(color: Glass.shadow, radius: 12, y: 7)
            .offset(y: self.still ? 0 : self.drag)
            .simultaneousGesture(self.pull)
            .task(id: self.watching && self.expanded && self.open ? (self.operating ? 2 : 1) : 0) {
                guard self.watching, self.expanded, self.open else { return }
                await self.live.followScreen(.small, gap: self.operating ? .zero : .milliseconds(2500))
            }
        }
        .padding(.horizontal, 14)
        .frame(maxWidth: 480)
    }

    private var pull: some Gesture {
        DragGesture(minimumDistance: 12).updating(self.$drag) { value, drag, _ in
            guard abs(value.translation.height) > abs(value.translation.width) else { return }
            drag = min(18, max(-18, value.translation.height * 0.24))
        }.onEnded { value in
            let delta = value.translation
            let direction: CGFloat = self.expanded ? -1 : 1
            let travel = direction * delta.height
            let flick = direction * value.predictedEndTranslation.height > 86
            if abs(delta.height) > abs(delta.width), travel > 32 || (travel >= 16 && flick) {
                self.onFold()
            }
        }
    }

    private var controls: some View {
        HStack(spacing: 6) {
            Button(action: self.onSessions) {
                HStack(spacing: 8) {
                    Circle().fill(self.connected ? Glass.good : Glass.inkSoft).frame(width: 8, height: 8)
                        .background(Circle().fill(Glass.good.opacity(self.connected ? 0.12 : 0)).padding(-4))
                    Text(self.status).font(.subheadline.weight(.medium)).lineLimit(1)
                    Spacer(minLength: 0)
                    PocketGlyph("chevron.right", 14).font(.caption.weight(.semibold)).foregroundStyle(Glass.inkSoft)
                }
                .padding(.horizontal, 10)
                .frame(minHeight: 44)
                .contentShape(.capsule)
            }
            .buttonStyle(Jelly(down: 0.96))
            .accessibilityHint("对话列表")
            Button(action: self.live.state.mine ? self.onOpen : self.onTakeOver) {
                Label(self.live.state.mine ? "继续操作" : "接管", image: "Pocket-hand.raised")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(self.light.accent)
                    .padding(.horizontal, 16)
                    .frame(minHeight: 44)
                    .glass(.capsule)
            }
            .buttonStyle(Jelly(down: 0.90))
            .poke()
            .opacity(self.open ? 1 : 0.45)
            .disabled(!self.open)
            Button(action: self.onFold) {
                PocketGlyph(self.expanded ? "chevron.up" : "chevron.down", 19)
                    .foregroundStyle(Glass.inkSoft).frame(width: 44, height: 44).contentShape(.circle)
            }
            .buttonStyle(Jelly())
            .accessibilityLabel(self.expanded ? "收起电脑" : "展开电脑")
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 6)
    }

    @ViewBuilder private var picture: some View {
        if self.open, let frame = self.live.frame, let image = UIImage(data: frame.jpeg) {
            Image(uiImage: image).resizable().scaledToFit()
        } else if self.connected, self.live.state.rev > 0, !self.live.state.available {
            Text("这台电脑没有开放画面。").font(.subheadline).foregroundStyle(.white)
        } else {
            Text(self.open ? "正在获取画面…" : "正在连接电脑").font(.subheadline).foregroundStyle(.white)
        }
    }
}

struct NextClass: View {
    @AppStorage("pinkie.light") private var light = LensLight.folio
    @Environment(TimetableStore.self) private var store
    var body: some View {
        if !self.store.timetable.courses.isEmpty {
            TimelineView(.everyMinute) { tick in
                let now = Moment(tick.date)
                if let lesson = self.store.timetable.upcoming(now), let start = lesson.start {
                    let date = lesson.day == now.day ? "下节" : lesson.day == now.day + 1 ? "明天" : String(lesson.day.text.suffix(5)).replacingOccurrences(of: "-", with: "/")
                    Button { self.store.shown = true } label: {
                        HStack(spacing: 8) {
                            PocketGlyph("calendar", 22)
                            Text("\(date)  \(clock(start))").font(.footnote.weight(.medium)).monospacedDigit()
                            Text(lesson.course.name).font(.footnote).frame(maxWidth: .infinity, alignment: .leading)
                            Text(lesson.room).font(.footnote.weight(.medium)).frame(maxWidth: 108, alignment: .trailing).layoutPriority(1)
                            PocketGlyph("chevron.right", 15).font(.caption2)
                        }
                        .lineLimit(1)
                        .padding(.horizontal, 10)
                        .frame(minHeight: 44)
                        .contentShape(.capsule)
                    }
                    .buttonStyle(Jelly(down: 0.97))
                    .padding(.leading, 10)
                    .padding(.trailing, self.light == .folio ? 38 : 10)
                    .accessibilityHint("打开课表")
                }
            }
        }
    }
}

struct DeskActions: View {
    let onPick: (String) -> Void
    var saved: [PhonePlaybook] = []
    var onSchedule: (() -> Void)?
    private static let starters: [(title: String, subtitle: String, symbol: String, draft: String)] = [
        (
            "QQ 未读与回复",
            "核对未读、@我与截止时间，边查边报",
            "bubble.left.and.bubble.right",
            "先告诉我已开始，再打开电脑上的 QQ 汇总未读消息，标出提到我、有截止时间和需要回复的内容；按我的授权设置决定先拟回复还是直接回复并核验结果。",
        ),
        (
            "学习通任务点与考试",
            "复用已登录浏览器核查任务点与测验",
            "book",
            "先用保留登录态的浏览器检查学习通里的未完成任务点、作业和考试截止时间，边查边回报进度，能自动推进的直接推进，遇到验证码或需要我确认提交时停下提醒我。",
        ),
        (
            "作品核对与提交",
            "核对成品与附件，整理或提交邮件",
            "checklist",
            "对照比赛或作业要求核对我的作品、文件名和附件是否齐备，列出遗漏；齐备后按我的授权设置拟好或直接通过邮箱提交，并回查发件箱确认。",
        ),
        (
            "邮件待办",
            "按截止时间排好今天要处理的邮件",
            "envelope",
            "把今天需要我处理的邮件按截止时间排好，列出发件人、要做的事和原邮件。",
        ),
        (
            "今日安排",
            "合并课表、通知与截止时间",
            "calendar",
            "把今天的课表、待办和截止时间合在一起，给我一份按时间排序的安排。",
        ),
        (
            "整理下载",
            "按项目和类型分类，防误删",
            "folder",
            "按项目和文件类型整理下载文件夹，先给出分类方案和疑似重复项，不要移动或删除。",
        ),
    ]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Text(self.onSchedule == nil ? "从这里开始" : "可复用操作流程 · 点一下放入草稿").font(.footnote.weight(.medium)).foregroundStyle(Glass.inkSoft).padding(10)
                ForEach(0..<(self.onSchedule == nil ? 3 : Self.starters.count), id: \.self) { index in
                    let item = Self.starters[index]
                    self.line(item.title, self.onSchedule == nil ? nil : item.subtitle, item.symbol) { self.onPick(item.draft) }
                }
                if self.onSchedule != nil, !self.saved.isEmpty {
                    RowDivider()
                    Text("电脑已存流程").font(.footnote.weight(.medium)).foregroundStyle(Glass.inkSoft).padding(10)
                    ForEach(self.saved) { flow in
                        self.line(flow.title, flow.subtitle, "sparkles") { self.onPick(flow.draft) }
                    }
                }
                if let onSchedule {
                    RowDivider()
                    self.line("打开课表", nil, "calendar", onSchedule)
                }
            }
            .padding(.top, 8)
        }
        .scrollBounceBehavior(.basedOnSize)
        .scrollDismissesKeyboard(.interactively)
    }

    private func line(_ title: String, _ subtitle: String?, _ symbol: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 14) {
                PocketGlyph(symbol, 22).frame(width: 22).foregroundStyle(.tint)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.body).lineLimit(1)
                    if let subtitle, !subtitle.isEmpty {
                        Text(subtitle).font(.caption).foregroundStyle(Glass.inkSoft).lineLimit(1)
                    }
                }
                Spacer()
                PocketGlyph("arrow.up.right", 22).font(.caption.weight(.medium)).foregroundStyle(Glass.inkSoft)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .frame(minHeight: 52)
            .contentShape(.rect)
        }
        .buttonStyle(Jelly(down: 0.96))
    }
}
