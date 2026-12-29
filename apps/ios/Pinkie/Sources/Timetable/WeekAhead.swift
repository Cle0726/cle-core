import Foundation

/// A class the school moved, added or called off, kept to be said again the week before.
struct Move: Codable, Hashable, Sendable {
    var date: String
    var line: String
}

/// What to say about the coming week, and from when. `week` is that week's first day: one reminder for each.
struct WeekAhead: Hashable, Sendable {
    var week: String
    var at: Moment
    var title: String
    var text: String

    /// `sent` is the last week the user was told about: a clock set back, or another time zone, says nothing twice.
    func due(_ now: Moment, after sent: String) -> Bool { self.at <= now && self.week > sent }
}

extension Timetable {
    /// The reminder for the week after the one that holds `today`. It is due once this week's last class is over; a
    /// week without classes, on its last day at noon. Nil when the coming week has nothing to say.
    func weekAhead(_ today: Day, moves: [Move] = [], exams: [String] = []) -> WeekAhead? {
        guard let week = self.week(of: today) else { return nil }
        let now = self.days(of: week), next = self.days(of: week + 1)
        guard let start = next.first, let end = now.last else { return nil }
        let lessons = next.flatMap { self.lessons(on: $0) }
        let off = next.flatMap { self.cancelled(on: $0) }
        let days = Set(next.map(\.text))
        var seen = Set<String>()
        let moved = moves.filter { days.contains($0.date) }.map(\.line).filter { seen.insert($0).inserted }
        let tested = exams.filter { speaks(of: week + 1, next, $0) }
        if lessons.isEmpty, off.isEmpty, moved.isEmpty, tested.isEmpty { return nil }
        let over = now.flatMap { self.lessons(on: $0) }.compactMap { $0.endsAt ?? $0.startsAt }.max() ?? Moment(end, 12 * 60)
        let first = lessons.first.map { lesson in
            [dayName(lesson.day), lesson.start.map(clock) ?? "", lesson.course.name, lesson.room].filter { !$0.isEmpty }.joined(separator: " ") + "，共 \(lessons.count) 节"
        } ?? "没有课"
        let lines = [first] + moved + off.map { "停课：\($0.course.name) \(dayName($0.day))" } + tested.map { "考试：\($0.prefix(60))" }
        return WeekAhead(week: start.text, at: over, title: "下周课表 · 第 \(week + 1) 周", text: lines.prefix(6).joined(separator: "\n"))
    }
}

/// Whether a message of the school names that week, or a day in it.
private func speaks(of week: Int, _ days: [Day], _ text: String) -> Bool {
    if text.range(of: "第\\s*\(week)\\s*周", options: .regularExpression) != nil { return true }
    return days.contains { day in text.range(of: "(?<!\\d)\(day.parts.month!)月\(day.parts.day!)日", options: .regularExpression) != nil }
}
