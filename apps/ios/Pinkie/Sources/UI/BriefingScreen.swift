import SwiftUI

/// When the computer sends each letter, and where it writes them.
struct DeliveryTimes: Decodable, Equatable {
    var morning = ""
    var evening = ""
    /// The day each was last sent, as yyyy-MM-dd.
    var sent: [String: String] = [:]
    var session = ""

    private enum Keys: String, CodingKey { case morning, evening, sent, session }

    init(morning: String = "", evening: String = "", sent: [String: String] = [:], session: String = "") {
        self.morning = morning
        self.evening = evening
        self.sent = sent
        self.session = session
    }

    init(from decoder: Decoder) throws {
        let box = try decoder.container(keyedBy: Keys.self)
        self.morning = try box.decodeIfPresent(String.self, forKey: .morning) ?? ""
        self.evening = try box.decodeIfPresent(String.self, forKey: .evening) ?? ""
        self.sent = try box.decodeIfPresent([String: String].self, forKey: .sent) ?? [:]
        self.session = try box.decodeIfPresent(String.self, forKey: .session) ?? ""
    }
}

/// The newest answer to 【每日早报】 or 【每日晚报】 in that chat.
func letterFromHistory(_ raw: Data) -> DailyLetter? {
    guard let root = try? JSONSerialization.jsonObject(with: raw) as? [String: Any], let rows = root["messages"] as? [[String: Any]] else { return nil }
    var pending: String?
    var latest: DailyLetter?
    for row in rows {
        let text: String = if let plain = row["content"] as? String {
            plain
        } else {
            ((row["content"] as? [[String: Any]]) ?? [])
                .compactMap { $0["type"] as? String == "text" ? $0["text"] as? String : nil }
                .joined(separator: "\n")
        }
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        switch row["role"] as? String {
        case "user":
            // The computer may set the time in front of what it wrote.
            var said = Substring(words)
            if said.hasPrefix("["), let end = said.range(of: "] ") { said = said[end.upperBound...] }
            pending = said.hasPrefix("【每日早报】") ? "早报" : said.hasPrefix("【每日晚报】") ? "晚报" : nil
        case "assistant":
            guard let title = pending, !words.isEmpty else { continue }
            latest = DailyLetter(title: title, body: words, time: (row["timestamp"] as? NSNumber)?.int64Value)
            pending = nil
        default:
            continue
        }
    }
    return latest
}

/// "8" and "5" make 08:05; anything else makes nothing.
func deliveryClock(_ hour: String, _ minute: String) -> String? {
    guard (1...2).contains(hour.count), (1...2).contains(minute.count),
          (hour + minute).allSatisfy({ $0.isASCII && $0.isNumber }),
          let h = Int(hour), let m = Int(minute), h <= 23, m <= 59 else { return nil }
    return String(format: "%02d:%02d", h, m)
}

/// Kept by the home page for one computer, so the letter is there at once the next time.
@MainActor
@Observable
final class Postbox {
    var times: DeliveryTimes?
    var letter: DailyLetter?
}

private struct Editing: Identifiable {
    let id = UUID()
    let slot: String
    let from: GrowFrom
}

/// 早晚报: the latest letter in its envelope, when each is sent, and one seal to send one now.
struct BriefingScreen: View {
    let model: PinkieModel
    let box: Postbox
    let pull: PagePull
    let onClose: @MainActor () -> Void
    let onConnect: @MainActor () -> Void

    @State private var doing = Doing()
    @State private var attempt = 0
    @State private var reading = true
    @State private var failed = false
    @State private var notice = ""
    @State private var choosing = false
    /// The letter just asked for, until it shows up.
    @State private var awaiting: String?
    @State private var editing: Editing?
    @Environment(\.accessibilityReduceMotion) private var still

    private var connected: Bool { self.model.connection == .on }

    var body: some View {
        let enabled = self.model.cards.briefing ?? self.model.briefing.enabled
        let times = self.box.times ?? self.model.briefing.deliveryTimes
        let letter = self.box.letter ?? self.model.briefing.latestLetter
        ZStack {
            Glass.base.ignoresSafeArea()
            HomePaper(charm: false)
            VStack(spacing: 0) {
                LetterHeader(title: "早晚报", english: "Post", pull: self.pull, onClose: self.onClose)
                ScrollView {
                    VStack(alignment: .leading, spacing: Glass.Space.xl) {
                        if let letter { LetterEnvelope(letter: letter).id(letter.time) }
                        if self.reading, self.connected, self.box.times == nil { PageSkeleton() }
                        self.settings(enabled, times)
                        if !self.connected {
                            Text("未连接电脑时，手机会自动调用你的官方模型额度按时写早晚报并提醒。")
                                .font(.footnote)
                                .foregroundStyle(Glass.inkSoft)
                        } else if self.failed {
                            Button { self.attempt += 1 } label: { Text("没读到早晚报 · 重试").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
                        }
                        Problem(text: self.doing.problem)
                        if !self.notice.isEmpty { Text(self.notice).foregroundStyle(Glass.inkSoft) }
                        if enabled { self.send }
                    }
                    .padding(Glass.Space.l)
                    .animation(self.still ? Motion.fade : Motion.travel, value: self.choosing)
                    .animation(self.still ? Motion.fade : Motion.travel, value: letter)
                }
                .onScrollGeometryChange(for: CGFloat.self, of: { max(0, -($0.contentOffset.y + $0.contentInsets.top)) }) { _, over in
                    self.pull.overscrolled(over)
                }
                .onScrollPhaseChange { old, new in if old == .interacting, new != .interacting { self.pull.letGo() } }
            }
            .accessibilityHidden(self.editing != nil)
            if let editing {
                GrowingLetter(from: editing.from, onClosed: { self.editing = nil }) { close in
                    ClockEditor(slot: editing.slot, times: times, connected: true, onClose: close) { value in
                        if self.connected {
                            self.box.times = try await self.model.cards.setBriefingTime(editing.slot, value)
                        } else {
                            try self.model.briefing.setTime(editing.slot, value)
                            self.box.times = self.model.briefing.deliveryTimes
                        }
                    }
                }
                .id(editing.id)
            }
        }
        .task(id: "\(self.connected)-\(self.attempt)") { await self.read() }
        .task(id: self.awaiting) { await self.waitForLetter() }
    }

    private func settings(_ enabled: Bool?, _ times: DeliveryTimes?) -> some View {
        VStack(spacing: 0) {
            HStack {
                Text("每日早晚报").accessibilityHidden(enabled != nil)
                Spacer()
                if self.doing.busy { ProgressView().controlSize(.small).padding(.trailing, 6) }
                if let enabled {
                    Toggle("每日早晚报", isOn: Binding(get: { enabled }, set: { wanted in
                        self.doing.run { try await self.model.cards.setBriefing(wanted) }
                    }))
                    .labelsHidden()
                    .tint(Glass.accent)
                    .disabled(self.doing.busy || self.reading)
                    .sensoryFeedback(.selection, trigger: enabled)
                }
            }
            .padding(.horizontal, Glass.Space.l)
            .frame(minHeight: 64)
            if enabled == true, let times {
                ForEach(["morning", "evening"], id: \.self) { slot in
                    StitchLine().padding(.horizontal, Glass.Space.l)
                    DeliveryRow(
                        slot: slot, clock: slot == "morning" ? times.morning : times.evening,
                        sentToday: times.sent[slot] == Day(Date()).text,
                        editable: !self.doing.busy) { self.editing = Editing(slot: slot, from: $0) }
                }
            }
        }
        .letterPaper()
    }

    @ViewBuilder private var send: some View {
        SealButton(text: "送信", label: "现在送", enabled: !self.doing.busy && self.awaiting == nil) { self.choosing.toggle() }
            .frame(maxWidth: .infinity, alignment: .trailing)
        if self.choosing {
            HStack(spacing: Glass.Space.m) {
                ForEach(["morning", "evening"], id: \.self) { slot in
                    let label = slot == "morning" ? "早报" : "晚报"
                    StampChip(words: "送" + label, on: false) {
                        self.choosing = false
                        self.notice = ""
                        self.doing.run {
                            if self.connected {
                                try await self.model.cards.runBriefing(slot)
                                self.notice = "已请 Pinkie 写" + label
                                self.awaiting = label
                            } else {
                                self.notice = "碧琪正在写" + label + "…"
                                let written = try await self.model.briefing.compose(slot) { [model = self.model] in try await model.ask($0, $1) }
                                self.box.letter = written
                                self.box.times = self.model.briefing.deliveryTimes
                                self.notice = ""
                            }
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .padding(Glass.Space.m)
            .frame(maxWidth: .infinity)
            .letterPaper()
            .transition(self.still ? .opacity : .opacity.combined(with: .move(edge: .top)))
        }
    }

    private func read() async {
        self.reading = true
        self.failed = false
        defer { self.reading = false }
        try? await self.model.cards.refreshBriefing()
        guard self.connected else {
            self.box.times = self.model.briefing.deliveryTimes
            if self.box.letter == nil { self.box.letter = self.model.briefing.latestLetter }
            return
        }
        do {
            let times = try await self.model.cards.briefingTimes()
            if self.box.times?.session != times.session { self.box.letter = nil }
            self.box.times = times
            self.reading = false
            if !times.session.isEmpty { self.box.letter = letterFromHistory(try await self.model.cards.chatHistory(times.session)) }
        } catch is CancellationError {
        } catch {
            self.failed = true
        }
    }

    /// The computer takes a while to write it: ask a few times, then leave it.
    private func waitForLetter() async {
        guard let title = self.awaiting, let session = self.box.times?.session, !session.isEmpty, self.connected else { return }
        let before = self.box.letter
        for _ in 0..<8 {
            try? await Task.sleep(for: .milliseconds(2500))
            if Task.isCancelled { return }
            guard let data = try? await self.model.cards.chatHistory(session), let delivered = letterFromHistory(data) else { continue }
            if delivered.title == title, delivered != before {
                self.box.letter = delivered
                self.notice = ""
                self.awaiting = nil
                return
            }
        }
        self.notice = "还没收到，稍后再看"
        self.awaiting = nil
    }
}

private struct DeliveryRow: View {
    let slot: String
    let clock: String
    let sentToday: Bool
    let editable: Bool
    let onEdit: (GrowFrom) -> Void
    @State private var place = CGRect.zero

    var body: some View {
        Button { self.onEdit(GrowFrom(rect: self.place)) } label: {
            HStack(spacing: 0) {
                Text(self.slot == "morning" ? "早报" : "晚报").font(.song(17, .bold)).foregroundStyle(Glass.ink)
                Text(self.clock.isEmpty ? "不送" : self.clock).font(.song(24, .regular, relativeTo: .title2)).foregroundStyle(Glass.ink)
                    .padding(.horizontal, Glass.Space.m)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if self.sentToday {
                    Text("今天已送").font(.footnote).foregroundStyle(Glass.accent).padding(Glass.Space.xs)
                        .overlay(RoundedRectangle(cornerRadius: Glass.Radius.paper).stroke(Glass.accent, lineWidth: 1))
                        .rotationEffect(.degrees(-7))
                } else if self.editable {
                    Text("修改 ›").font(.subheadline.weight(.medium)).foregroundStyle(Glass.accent)
                }
            }
            .padding(Glass.Space.l)
            .contentShape(.rect)
        }
        .buttonStyle(Jelly(down: 0.97))
        .disabled(!self.editable)
        .accessibilityIdentifier("brief-" + self.slot)
        .place(self.$place)
    }
}

/// The hour and minute a letter is sent, written large.
private struct ClockEditor: View {
    let slot: String
    let times: DeliveryTimes
    let connected: Bool
    let onClose: @MainActor () -> Void
    let save: @MainActor (String) async throws -> Void
    @State private var hour: String
    @State private var minute: String
    @State private var doing = Doing()

    init(slot: String, times: DeliveryTimes, connected: Bool, onClose: @escaping @MainActor () -> Void, save: @escaping @MainActor (String) async throws -> Void) {
        self.slot = slot
        self.times = times
        self.connected = connected
        self.onClose = onClose
        self.save = save
        let set = slot == "morning" ? times.morning : times.evening
        let initial = (set.isEmpty ? (slot == "morning" ? "08:30" : "21:30") : set).split(separator: ":").map(String.init)
        self._hour = State(initialValue: initial.first ?? "")
        self._minute = State(initialValue: initial.count > 1 ? initial[1] : "")
    }

    var body: some View {
        let morning = self.slot == "morning"
        let at = deliveryClock(self.hour, self.minute)
        let time = morning ? self.times.morning : self.times.evening
        VStack(spacing: Glass.Space.m) {
            Text(morning ? "早报几点" : "晚报几点").font(.song(15, .semibold, relativeTo: .subheadline)).foregroundStyle(Glass.accent)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityAddTraits(.isHeader)
            HStack(spacing: 0) {
                self.digits("小时", self.$hour)
                Text(":").font(.song(56, .regular, relativeTo: .largeTitle)).foregroundStyle(Glass.accent)
                self.digits("分钟", self.$minute)
            }
            // The last one that still sends cannot be switched off.
            if !time.isEmpty, !self.times.morning.isEmpty, !self.times.evening.isEmpty {
                Button { self.keep("") } label: { Text(morning ? "不送早报" : "不送晚报").frame(maxWidth: .infinity) }
                    .buttonStyle(QuietPill())
                    .disabled(!self.connected || self.doing.busy)
            }
            Problem(text: self.doing.problem)
            HStack(spacing: Glass.Space.m) {
                Button { self.onClose() } label: { Text("取消").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
                Button { if let at { self.keep(at) } } label: { PillFace(text: "好", busy: self.doing.busy).frame(maxWidth: .infinity) }
                    .buttonStyle(MainPill(working: self.doing.busy))
                    .disabled(!self.connected || at == nil || self.doing.busy)
            }
        }
        .padding(18)
        .foregroundStyle(Glass.ink)
    }

    private func digits(_ label: String, _ text: Binding<String>) -> some View {
        TextField(label, text: text)
            .keyboardType(.numberPad)
            .multilineTextAlignment(.center)
            .font(.song(56, .bold, relativeTo: .largeTitle))
            .foregroundStyle(Glass.primary)
            .frame(width: 128)
            .padding(.vertical, Glass.Space.s)
            .onChange(of: text.wrappedValue) { _, now in
                let digits = String(now.filter { $0.isASCII && $0.isNumber }.prefix(2))
                if digits != now { text.wrappedValue = digits }
            }
            .accessibilityLabel(label)
    }

    private func keep(_ value: String) {
        self.doing.run {
            try await self.save(value)
            self.onClose()
        }
    }
}

/// The letter in its envelope; a tap draws it out or lets it back.
private struct LetterEnvelope: View {
    let letter: DailyLetter
    @State private var open = false
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        let sent = self.letter.time.map { TodoTime.date($0) }
        let calendar = Calendar.gregorian
        let prefix: String = if let sent {
            calendar.isDateInToday(sent) ? "今天的" : calendar.isDateInYesterday(sent) ? "昨天的" : "\(calendar.component(.month, from: sent)) 月 \(calendar.component(.day, from: sent)) 日的"
        } else {
            ""
        }
        Button {
            withAnimation(self.still ? Motion.fade : Motion.travel) { self.open.toggle() }
        } label: {
            VStack(spacing: -54) {
                VStack(alignment: .leading, spacing: Glass.Space.m) {
                    HStack {
                        Text(prefix + self.letter.title).font(.song(17, .bold)).foregroundStyle(Glass.ink)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if let sent {
                            Text(String(format: "%02d:%02d", calendar.component(.hour, from: sent), calendar.component(.minute, from: sent)))
                                .font(.footnote).foregroundStyle(Glass.inkSoft)
                        }
                    }
                    Text(self.letter.body).songLine(self.letter.body, 16).lineSpacing(7)
                        .foregroundStyle(Glass.ink).multilineTextAlignment(.leading)
                        .lineLimit(self.open ? nil : 3)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Color.clear.frame(height: 40)
                }
                .padding(20)
                .letterPaper()
                .padding(.horizontal, Glass.Space.m)
                EnvelopeFront()
                    .overlay(alignment: .bottom) {
                        Text(self.open ? "收起" : "看全文 ›").font(.song(15)).foregroundStyle(Glass.accent).padding(.bottom, Glass.Space.m)
                    }
                    .frame(height: 104)
            }
            .contentShape(.rect)
        }
        .buttonStyle(Jelly(down: 0.98))
    }
}

private struct EnvelopeFront: View {
    var body: some View {
        Canvas { context, size in
            let flap = CGPoint(x: size.width / 2, y: size.height * 0.55)
            var paper = Path()
            paper.move(to: .zero)
            paper.addLine(to: flap)
            paper.addLine(to: CGPoint(x: size.width, y: 0))
            paper.addLine(to: CGPoint(x: size.width, y: size.height))
            paper.addLine(to: CGPoint(x: 0, y: size.height))
            paper.closeSubpath()
            context.fill(paper, with: .color(Glass.paper.mix(with: Glass.gold, by: 0.12)))
            var folds = Path()
            folds.move(to: .zero)
            folds.addLine(to: flap)
            folds.addLine(to: CGPoint(x: size.width, y: 0))
            folds.move(to: CGPoint(x: 0, y: size.height))
            folds.addLine(to: CGPoint(x: size.width * 0.42, y: size.height * 0.46))
            folds.move(to: CGPoint(x: size.width, y: size.height))
            folds.addLine(to: CGPoint(x: size.width * 0.58, y: size.height * 0.46))
            context.stroke(folds, with: .color(Glass.gold), lineWidth: 1)
        }
        .accessibilityHidden(true)
    }
}
