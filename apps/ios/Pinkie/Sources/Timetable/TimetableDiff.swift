/// What the school did to one class on one date.
struct LessonChange: Hashable, Sendable {
    var before: Lesson?
    var after: Lesson?

    var course: String { (self.after ?? self.before)?.course.name ?? "" }
    private var sameTime: Bool { self.before?.day == self.after?.day && self.before?.start == self.after?.start }

    var title: String {
        if self.after == nil { return "停课 · \(self.course)" }
        if self.before == nil { return "加课 · \(self.course)" }
        return (self.sameTime ? "换教室 · " : "调课 · ") + self.course
    }

    var text: String {
        guard let after else { return self.before?.whenText ?? "" }
        guard let before else { return after.whereText }
        if self.sameTime { return "\(after.whenText) · \(before.room.isEmpty ? "未定" : before.room) → \(after.room.isEmpty ? "未定" : after.room)" }
        return "改到 \(after.whereText)（原 \(before.whenText)）"
    }
}

private extension Lesson {
    var whenText: String {
        let parts = self.day.parts
        return ["\(parts.month!)月\(parts.day!)日", dayName(self.day), self.start.map(clock)].compactMap(\.self).joined(separator: " ")
    }

    var whereText: String { self.room.isEmpty ? self.whenText : "\(self.whenText) · \(self.room)" }
}

/// Compares date by date, from `today` to the end of the semester: a class moved for one week shows up as that one
/// class, however the school wrote it down. Empty when the two do not speak of the same semester.
func changes(from old: Timetable, to new: Timetable, today: Day) -> [LessonChange] {
    struct Key: Hashable {
        var name: String
        var day: Day
        var start: Int?
        var end: Int?
        var room: String
    }
    guard old.courses.contains(where: { !$0.mine }), let week = old.week(of: today), week == new.week(of: today),
          let last = [old.days(of: old.totalWeeks).last, new.days(of: new.totalWeeks).last].compactMap(\.self).max(), today <= last else { return [] }

    func lessons(_ table: Timetable) -> [(Key, Lesson)] {
        (today.number...last.number).flatMap { table.lessons(on: Day(number: $0)) }.filter { !$0.course.mine }.map { lesson in
            (Key(name: lesson.course.name, day: lesson.day, start: lesson.start ?? lesson.from, end: lesson.end ?? lesson.to, room: lesson.room), lesson)
        }
    }
    let before = lessons(old), after = lessons(new)
    let hadKeys = Set(before.map(\.0)), hasKeys = Set(after.map(\.0))
    let gone = before.filter { !hasKeys.contains($0.0) }.map(\.1)
    var come = after.filter { !hadKeys.contains($0.0) }.map(\.1)
    var pairs = gone.map { LessonChange(before: $0, after: nil) }

    func take(_ index: Int?) -> Lesson? { index.map { come.remove(at: $0) } }
    // The same hour first (another room), then the nearest day.
    for i in pairs.indices {
        let lesson = gone[i]
        pairs[i].after = take(come.firstIndex { $0.course.name == lesson.course.name && $0.day == lesson.day && $0.start == lesson.start })
    }
    for i in pairs.indices where pairs[i].after == nil {
        let lesson = gone[i]
        let near = come.indices.filter { come[$0].course.name == lesson.course.name }.min { abs(come[$0].day.number - lesson.day.number) < abs(come[$1].day.number - lesson.day.number) }
        pairs[i].after = take(near)
    }
    pairs += come.map { LessonChange(before: nil, after: $0) }
    return pairs.sorted { first, second in
        func day(_ change: LessonChange) -> Int { min(change.before?.day.number ?? .max, change.after?.day.number ?? .max) }
        return day(first) < day(second)
    }
}
