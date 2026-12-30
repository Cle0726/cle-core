import Foundation
import Observation
import UserNotifications

struct DailyLetter: Codable, Equatable, Sendable {
    let title: String
    let body: String
    let time: Int64?
}

struct BriefingPlan: Codable, Equatable {
    var enabled = false
    var morning = "08:30"
    var evening = "21:30"
    var sent: [String: String] = [:]

    func upcoming(_ day: Day) -> [(String, Moment)] {
        guard self.enabled else { return [] }
        return [("morning", self.morning), ("evening", self.evening)].compactMap { slot, time in
            guard self.sent[slot] != day.text, let minute = minutes(time) else { return nil }
            return (slot, Moment(day, minute))
        }
    }

    static func text(_ slot: String, today: Day, table: Timetable, todos: [Todo]) -> String {
        let evening = slot == "evening"
        let day = today + (evening ? 1 : 0)
        let classes = table.lessons(on: day)
        let label = evening ? "明天" : "今天"
        let lessons = classes.prefix(4).map { lesson in
            [lesson.start.map(clock) ?? "", lesson.course.name, lesson.room].filter { !$0.isEmpty }.joined(separator: " ")
        }.joined(separator: "、")
        let open = todos.filter { !$0.deleted && !$0.fields.done && $0.fields.due > 0 && Day(TodoTime.date($0.fields.due)) <= day }.sorted { $0.fields.due < $1.fields.due }
        let tasks = open.prefix(4).map { $0.fields.title + " " + TodoTime.format($0.fields.due, $0.fields.timed).dropFirst(5) }.joined(separator: "、")
        let first = classes.isEmpty ? label + "没课" : label + " " + lessons
        let second = open.isEmpty ? "暂无到期待办" : "待办（\(open.count)）" + tasks
        return String((first + "\n" + second).prefix(480))
    }
}

@MainActor
@Observable
final class PhoneBriefing {
    private struct State: Codable, Equatable {
        var plan = BriefingPlan()
        var dirty = false
        var latestLetter: DailyLetter? = nil
    }

    private var state = State()
    @ObservationIgnored private var file: URL?
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var connected = false
    @ObservationIgnored private var desktopEnabled = false
    @ObservationIgnored private var working: Task<Void, Never>?
    @ObservationIgnored weak var table: TimetableStore?
    @ObservationIgnored weak var todos: PhoneTodos?
    @ObservationIgnored weak var memories: LocalMemory?
    @ObservationIgnored var onChange: (Bool) -> Void = { _ in }
    var enabled: Bool { self.state.plan.enabled }
    var plan: BriefingPlan { self.state.plan }
    var latestLetter: DailyLetter? { self.state.latestLetter }
    var deliveryTimes: DeliveryTimes {
        DeliveryTimes(morning: self.state.plan.morning, evening: self.state.plan.evening, sent: self.state.plan.sent, session: "")
    }

    func bind(_ directory: URL?) {
        self.generation += 1
        self.desktopEnabled = false
        let next = directory?.appending(path: "briefing.json")
        let switched = self.file != nil && self.file != next
        self.file = next
        self.state = State()
        if let next, FileManager.default.fileExists(atPath: next.path) {
            do { self.state = try JSONDecoder().decode(State.self, from: Data(contentsOf: next)) }
            catch { self.file = nil }
        }
        self.onChange(self.enabled)
        self.schedule(switched: switched)
    }

    func connection(_ connected: Bool) {
        self.connected = connected
        self.schedule()
    }

    private func save(_ next: State) throws {
        guard let file else { throw PinkieProblem(text: "早晚报没有保存成功。") }
        if next == self.state { return }
        try PhoneLocal.save(next, to: file)
        self.state = next
        self.onChange(self.enabled)
        self.schedule()
    }

    func set(_ enabled: Bool) throws {
        self.generation += 1
        var next = self.state
        next.plan.enabled = enabled
        next.dirty = true
        try self.save(next)
    }

    /// Updates morning or evening delivery clock locally (empty disables that slot); syncs when a computer connects.
    func setTime(_ slot: String, _ value: String) throws {
        guard slot == "morning" || slot == "evening" else { return }
        self.generation += 1
        var next = self.state
        if slot == "morning" { next.plan.morning = value } else { next.plan.evening = value }
        if next.plan.morning.isEmpty && next.plan.evening.isEmpty {
            throw PinkieProblem(text: "早报和晚报至少保留一个。")
        }
        next.dirty = true
        try self.save(next)
    }

    /// Composes a morning or evening briefing letter using the user's upstream model & quota (falling back to local summary if offline).
    func compose(
        _ slot: String,
        ask: @Sendable @escaping (_ system: String, _ user: String) async throws -> String,
        today: Day = Day(Date()),
        notify: Bool = true
    ) async throws -> DailyLetter {
        let title = slot == "evening" ? "晚报" : "早报"
        let table = self.table?.timetable ?? Timetable()
        let todos = self.todos?.items ?? []
        let fallback = BriefingPlan.text(slot, today: today, table: table, todos: todos)
        let notes = (self.memories?.records ?? []).prefix(6).map(\.text).joined(separator: "\n- ")
        let system = """
        你是手机里的超级碧琪，正在给用户写一封简短温暖的每日\(title)。
        根据下面提供的课程、待办与记忆，用 3 到 5 句自然的中文提醒用户重点事项、时间与准备建议。
        不要编造没有提供的课程或待办，不要使用 Markdown 标题，总字数控制在 220 字以内。
        """
        var prompt = "日期：\(today.text)\n时段：\(title)\n日程与待办摘要：\n\(fallback)"
        if !notes.isEmpty { prompt += "\n用户记住的事项：\n- \(notes)" }
        let body: String
        if let said = try? await ask(system, prompt) {
            let clean = PhoneLocal.visible(said).trimmingCharacters(in: .whitespacesAndNewlines)
            body = clean.isEmpty ? fallback : String(clean.prefix(480))
        } else {
            body = fallback
        }
        let letter = DailyLetter(title: title, body: body, time: TodoTime.now())
        var next = self.state
        next.plan.sent[slot] = today.text
        next.latestLetter = letter
        try? self.save(next)
        if notify {
            let center = UNUserNotificationCenter.current()
            let id = "brief-\(slot)-\(today.text)"
            center.removePendingNotificationRequests(withIdentifiers: [id])
            let content = UNMutableNotificationContent()
            content.title = title
            content.body = body
            content.sound = .default
            try? await center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
        }
        return letter
    }

    /// Runs scheduled standalone AI briefings during background refresh or app wake when a slot is due.
    func deliverDueIfNeeded(
        ask: @Sendable @escaping (_ system: String, _ user: String) async throws -> String,
        now: Moment = Moment(Date()),
        notify: Bool = true
    ) async {
        guard self.file != nil, self.state.plan.enabled, !(self.connected && self.desktopEnabled) else { return }
        for (slot, due) in self.state.plan.upcoming(now.day) where due <= now && now.minute - due.minute <= 180 {
            _ = try? await self.compose(slot, ask: ask, today: now.day, notify: notify)
        }
    }

    func sync(_ request: PinkieRequest) async throws {
        let epoch = self.generation
        let data = self.state.dirty
            ? try await request("pinkie.briefing.set", jsonText([
                "enabled": self.enabled,
                "morning": self.state.plan.morning,
                "evening": self.state.plan.evening,
            ]), 15)
            : try await request("pinkie.briefing.status", "{}", 15)
        guard self.generation == epoch, !Task.isCancelled else { return }
        var plan = try JSONDecoder().decode(BriefingPlan.self, from: data)
        let changed = plan.enabled != self.desktopEnabled
        self.desktopEnabled = plan.enabled
        plan.sent.merge(self.state.plan.sent, uniquingKeysWith: max)
        try self.save(State(plan: plan, dirty: false, latestLetter: self.state.latestLetter))
        if changed { self.schedule() }
    }

    func accept(_ event: PinkieEvent, computer: String?, delivered: Set<String>) -> Bool {
        guard event.kind == "done", let host = event.hostID, host == computer, let at = event.createdAt else { return true }
        let slot: String
        switch event.title {
        case "早报到了": slot = "morning"
        case "晚报到了": slot = "evening"
        default: return true
        }
        let day = Day(TodoTime.date(at)).text
        var next = self.state
        next.plan.sent[slot] = max(day, next.plan.sent[slot] ?? "")
        try? self.save(next)
        return !delivered.contains("brief-\(slot)-\(day)")
    }

    func schedule(switched: Bool = false) {
        let previous = self.working
        let plan = self.state.plan
        let table = self.table?.timetable ?? Timetable()
        let todos = self.todos?.items ?? []
        let skip = self.file == nil || (self.connected && self.desktopEnabled)
        self.working = Task {
            await previous?.value
            let center = UNUserNotificationCenter.current()
            let pending = await withCheckedContinuation { reply in
                center.getPendingNotificationRequests { reply.resume(returning: $0.map(\.identifier)) }
            }
            center.removePendingNotificationRequests(withIdentifiers: pending.filter { $0.hasPrefix("brief-") })
            if switched {
                let delivered = await TodoNotifications.delivered()
                center.removeDeliveredNotifications(withIdentifiers: delivered.filter { $0.hasPrefix("brief-") })
            }
            guard !skip, plan.enabled else { return }
            let now = Moment(Date())
            var count = 0
            for offset in 0...4 {
                let day = now.day + offset
                for (slot, time) in plan.upcoming(day) where time > now && count < 8 {
                    let content = UNMutableNotificationContent()
                    content.title = slot == "morning" ? "早报" : "晚报"
                    content.body = BriefingPlan.text(slot, today: day, table: table, todos: todos)
                    content.sound = .default
                    let trigger = UNCalendarNotificationTrigger(dateMatching: ClassReminders.date(time), repeats: false)
                    try? await center.add(UNNotificationRequest(identifier: "brief-\(slot)-\(day.text)", content: content, trigger: trigger))
                    count += 1
                }
            }
        }
    }
}
