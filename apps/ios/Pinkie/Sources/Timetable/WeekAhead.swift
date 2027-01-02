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

/// Morning wake-up summary for a day that has classes, arriving before the student heads out.
struct MorningClass: Hashable, Sendable {
    var date: String
    var at: Moment
    var title: String
    var text: String

    func due(_ now: Moment, after sent: String) -> Bool { self.at <= now && self.date > sent }
}

extension Timetable {
    /// Morning wake-up reminder for `today`: arrives 45 minutes before the first class (capped at 07:30, no earlier
    /// than 06:30) so the student sees their upcoming class right after waking up.
    func morningClass(_ today: Day) -> MorningClass? {
        guard self.remindBefore > 0 else { return nil }
        let lessons = self.lessons(on: today).filter { $0.start != nil }
        guard let first = lessons.first, let start = first.start else { return nil }
        let earliest = 6 * 60 + 30
        guard start > earliest else { return nil }
        let lead = max(45, self.remindBefore + 15)
        let target = max(earliest, min(start - lead, 7 * 60 + 30))
        guard target < start else { return nil }
        let title = ["今日首课", clock(start), first.room].filter { !$0.isEmpty }.joined(separator: " · ")
        let intro = start >= 12 * 60
            ? "上午没课，第一节 \(first.course.name)，今天共 \(lessons.count) 节"
            : "马上要上 \(first.course.name)，今天共 \(lessons.count) 节"
        let rest = lessons.dropFirst().prefix(3).map { lesson in
            [lesson.start.map(clock) ?? "", lesson.course.name, lesson.room].filter { !$0.isEmpty }.joined(separator: " ")
        }.joined(separator: "、")
        let text = rest.isEmpty ? intro : "\(intro)\n随后：\(rest)"
        return MorningClass(date: today.text, at: Moment(today, target), title: title, text: text)
    }

    /// Upcoming morning wake-up reminders in order, each with the minute it is due.
    func morningClasses(after now: Moment, limit: Int) -> [MorningClass] {
        guard self.remindBefore > 0, !self.courses.isEmpty, let first = self.days(of: 1).first, let last = self.days(of: self.totalWeeks).last else { return [] }
        var found: [MorningClass] = []
        var day = max(now.day, first)
        while day <= last + 14, found.count < limit {
            if let wake = self.morningClass(day), wake.at > now { found.append(wake) }
            day = day + 1
        }
        return found
    }

    /// Which week number a weekly background refresh should ask a week-by-week school portal for.
    func weeklyRefreshTarget(at now: Moment) -> Int? {
        guard let week = self.week(of: now.day), week >= 1, week <= self.totalWeeks else { return nil }
        let thisDays = self.days(of: week)
        guard !thisDays.isEmpty else { return nil }
        if thisDays.allSatisfy({ self.lessons(on: $0).isEmpty }) { return week }
        let nextWeek = week + 1
        if nextWeek > self.totalWeeks { return week }
        let lastClassEnd = thisDays.flatMap { self.lessons(on: $0) }.compactMap { $0.endsAt ?? $0.startsAt }.max()
        let afterClasses = lastClassEnd.map { now >= $0 } ?? false
        let dayIndex = thisDays.firstIndex(of: now.day) ?? 0
        return (afterClasses || dayIndex >= 4) ? nextWeek : week
    }

    /// Daily proactive school-check times (07:00 before morning classes and 20:00 in the evening).
    func nextDailyCheck(after now: Moment) -> Moment {
        let morning = Moment(now.day, 7 * 60)
        if morning > now { return morning }
        let evening = Moment(now.day, 20 * 60)
        if evening > now { return evening }
        return Moment(now.day + 1, 7 * 60)
    }

    /// Weekly proactive pre-fetch moment ahead of the coming week (last day of the current week at 20:00).
    func nextWeekPrefetch(after now: Moment) -> Moment? {
        if let week = self.week(of: now.day) {
            guard week < self.totalWeeks, let end = self.days(of: week).last else { return nil }
            let candidate = Moment(end, 20 * 60)
            if candidate > now { return candidate }
            guard week + 1 < self.totalWeeks, let nextEnd = self.days(of: week + 1).last else { return nil }
            return Moment(nextEnd, 20 * 60)
        }
        let targetWeekday = self.firstDay == 7 ? 6 : 7
        let delta = (targetWeekday - now.day.weekday + 7) % 7
        let candidate = Moment(now.day + delta, 20 * 60)
        return candidate > now ? candidate : Moment(now.day + delta + 7, 20 * 60)
    }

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
