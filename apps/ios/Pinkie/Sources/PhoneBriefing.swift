import Foundation
import UserNotifications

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
final class PhoneBriefing {
    private struct State: Codable, Equatable {
        var plan = BriefingPlan()
        var dirty = false
    }

    private var state = State()
    private var file: URL?
    private var generation = 0
    private var connected = false
    private var desktopEnabled = false
    private var working: Task<Void, Never>?
    weak var table: TimetableStore?
    weak var todos: PhoneTodos?
    var onChange: (Bool) -> Void = { _ in }
    var enabled: Bool { self.state.plan.enabled }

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

    func sync(_ request: PinkieRequest) async throws {
        let epoch = self.generation
        let data = self.state.dirty
            ? try await request("pinkie.briefing.set", jsonText(["enabled": self.enabled]), 15)
            : try await request("pinkie.briefing.status", "{}", 15)
        guard self.generation == epoch, !Task.isCancelled else { return }
        var plan = try JSONDecoder().decode(BriefingPlan.self, from: data)
        let changed = plan.enabled != self.desktopEnabled
        self.desktopEnabled = plan.enabled
        plan.sent.merge(self.state.plan.sent, uniquingKeysWith: max)
        try self.save(State(plan: plan))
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
