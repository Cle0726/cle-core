import Foundation

/// A calendar day as a number, so weeks are plain arithmetic whatever the phone's calendar settings.
struct Day: Hashable, Comparable, Sendable {
    let number: Int

    init(number: Int) { self.number = number }

    init?(year: Int, month: Int, day: Int) {
        guard (1...12).contains(month), (1...31).contains(day),
              let date = Self.utc.date(from: DateComponents(year: year, month: month, day: day)),
              Self.utc.component(.day, from: date) == day else { return nil }
        self.number = Int((date.timeIntervalSince1970 / 86400).rounded(.down))
    }

    /// Accepts 2027-02-22, 2027/2/22 and 2027年2月22日.
    init?(_ text: String?) {
        guard let match = text?.firstMatch(of: #/(\d{4})\D(\d{1,2})\D(\d{1,2})/#),
              let year = Int(match.1), let month = Int(match.2), let day = Int(match.3) else { return nil }
        self.init(year: year, month: month, day: day)
    }

    init(_ date: Date, in calendar: Calendar = .gregorian) {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        self = Day(year: parts.year!, month: parts.month!, day: parts.day!)!
    }

    private static let utc: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        return calendar
    }()

    var parts: DateComponents { Self.utc.dateComponents([.year, .month, .day], from: Date(timeIntervalSince1970: Double(self.number) * 86400)) }
    /// 1 is Monday.
    var weekday: Int { ((self.number + 3) % 7 + 7) % 7 + 1 }
    var text: String { String(format: "%04d-%02d-%02d", self.parts.year!, self.parts.month!, self.parts.day!) }

    static func < (a: Day, b: Day) -> Bool { a.number < b.number }
    static func + (day: Day, days: Int) -> Day { Day(number: day.number + days) }
}

extension Calendar {
    static var gregorian: Calendar { Calendar(identifier: .gregorian) }
}

/// A minute of a day; differences are minutes.
struct Moment: Hashable, Comparable, Sendable {
    let day: Day
    /// May lie outside the day after arithmetic; the total is what counts.
    let minute: Int

    init(_ day: Day, _ minute: Int) {
        let total = day.number * 1440 + minute
        self.day = Day(number: Int((Double(total) / 1440).rounded(.down)))
        self.minute = total - self.day.number * 1440
    }

    init(_ date: Date, in calendar: Calendar = .gregorian) {
        let parts = calendar.dateComponents([.hour, .minute], from: date)
        self.init(Day(date, in: calendar), parts.hour! * 60 + parts.minute!)
    }

    static func < (a: Moment, b: Moment) -> Bool { (a.day.number, a.minute) < (b.day.number, b.minute) }
    static func - (moment: Moment, minutes: Int) -> Moment { Moment(moment.day, moment.minute - minutes) }
}

func minutes(_ text: String?) -> Int? {
    guard let match = text?.firstMatch(of: #/^\s*(\d{1,2})[:：](\d{2})/#), let hour = Int(match.1), let minute = Int(match.2), hour < 24, minute < 60 else { return nil }
    return hour * 60 + minute
}

func clock(_ minutes: Int) -> String { String(format: "%02d:%02d", minutes / 60, minutes % 60) }

/// One section of the school day.
struct TimeSlot: Codable, Hashable, Sendable {
    var number: Int
    var start: String
    var end: String
}

/// Section times that hold only for part of the year, such as a summer timetable.
struct SeasonSlots: Codable, Hashable, Sendable {
    var from: String
    var to: String
    var slots: [TimeSlot]
}

struct Course: Codable, Hashable, Sendable {
    var id: String
    var name: String
    var teacher = ""
    var room = ""
    /// 1 is Monday.
    var day: Int
    var from: Int?
    var to: Int?
    /// Set when the class does not follow the sections.
    var start: String?
    var end: String?
    /// Empty means every week.
    var weeks: [Int] = []
    /// Added by hand, so an import leaves it alone.
    var mine = false

    func isIn(_ week: Int) -> Bool { self.weeks.isEmpty || self.weeks.contains(week) }
}

/// One class on one date that is off, or takes place another time.
struct DayChange: Codable, Hashable, Sendable {
    var course: String
    var date: String
    /// Nil when the class is off.
    var newDate: String?
    var from: Int?
    var to: Int?
    var room: String?
}

/// One class on one date.
struct Lesson: Hashable, Identifiable, Sendable {
    var course: Course
    var day: Day
    /// The date it stands on in the timetable; differs from `day` once moved.
    var planned: Day
    var start: Int?
    var end: Int?
    var room: String
    var from: Int?
    var to: Int?

    var id: String { "\(self.course.id)@\(self.planned.text)" }
    var startsAt: Moment? { self.start.map { Moment(self.day, $0) } }
    var endsAt: Moment? { self.end.map { Moment(self.day, $0) } }
    var reminderTitle: String { [self.start.map(clock), self.room.isEmpty ? nil : self.room].compactMap(\.self).joined(separator: " · ") }
    var reminderText: String { [self.course.name, self.course.teacher].filter { !$0.isEmpty }.joined(separator: " · ") }
}

/// A class and the minute its reminder is due.
struct Reminder: Hashable, Sendable {
    var at: Moment
    var lesson: Lesson
}

struct Timetable: Codable, Hashable, Sendable {
    var school = ""
    /// Any day of the first week.
    var semesterStart: String?
    var totalWeeks = 20
    /// 1 when weeks begin on Monday, 7 when they begin on Sunday.
    var firstDay = 1
    var slots: [TimeSlot] = []
    var seasons: [SeasonSlots] = []
    var courses: [Course] = []
    var changes: [DayChange] = []
    /// Minutes before class; 0 turns reminders off.
    var remindBefore = 20

    private func weekStart(_ day: Day) -> Day { day + -(self.firstDay == 7 ? day.weekday % 7 : day.weekday - 1) }

    /// 1 is the first week; below 1 before the semester. Nil until the first week is known.
    func week(of day: Day) -> Int? {
        guard let first = Day(self.semesterStart) else { return nil }
        return (self.weekStart(day).number - self.weekStart(first).number) / 7 + 1
    }

    func days(of week: Int) -> [Day] {
        guard let first = Day(self.semesterStart) else { return [] }
        return (0..<7).map { self.weekStart(first) + ((week - 1) * 7 + $0) }
    }

    /// The same timetable, with `week` as the week that holds `today`.
    func starting(so week: Int, today: Day) -> Timetable {
        var next = self
        next.semesterStart = (self.weekStart(today) + -(week - 1) * 7).text
        return next
    }

    func slots(on day: Day) -> [TimeSlot] {
        self.seasons.first { season in
            guard let from = Day(season.from), let to = Day(season.to) else { return false }
            return from <= day && day <= to
        }?.slots ?? self.slots
    }

    func lessons(on day: Day) -> [Lesson] {
        guard let week = self.week(of: day) else { return [] }
        let text = day.text
        let changed = Set(self.changes.filter { $0.date == text }.map(\.course))
        let inTerm = week >= 1 && week <= self.totalWeeks
        let planned = self.courses.filter { inTerm && $0.day == day.weekday && $0.isIn(week) && !changed.contains($0.id) }.map { self.lesson($0, day) }
        let moved = self.changes.filter { $0.newDate == text }.compactMap { change in self.courses.first { $0.id == change.course }.map { self.lesson($0, day, change) } }
        return (planned + moved).sorted { ($0.start ?? .max, $0.id) < ($1.start ?? .max, $1.id) }
    }

    /// Classes that are off on `day`, kept visible so they can be brought back.
    func cancelled(on day: Day) -> [Lesson] {
        self.changes.filter { $0.newDate == nil && $0.date == day.text }.compactMap { change in self.courses.first { $0.id == change.course }.map { self.lesson($0, day) } }
    }

    private func lesson(_ course: Course, _ day: Day, _ change: DayChange? = nil) -> Lesson {
        let slots = self.slots(on: day)
        let from = change?.from ?? course.from, to = change?.to ?? course.to
        let own = change?.from == nil
        return Lesson(
            course: course,
            day: day,
            planned: Day(change?.date) ?? day,
            start: minutes((own ? course.start : nil) ?? slots.first { $0.number == from }?.start),
            end: minutes((own ? course.end : nil) ?? slots.first { $0.number == to }?.end),
            room: change?.room ?? course.room,
            from: from,
            to: to)
    }

    /// The class under way, or the next one within a week.
    func next(_ now: Moment) -> Lesson? {
        for ahead in 0...7 {
            if let lesson = self.lessons(on: now.day + ahead).first(where: { ($0.endsAt ?? $0.startsAt).map { $0 > now } ?? false }) { return lesson }
        }
        return nil
    }

    /// The next reminders in order, each with the minute it is due.
    func reminders(after now: Moment, limit: Int) -> [Reminder] {
        guard self.remindBefore > 0, !self.courses.isEmpty, let first = self.days(of: 1).first, let last = self.days(of: self.totalWeeks).last else { return [] }
        var found: [Reminder] = []
        // The semester may begin months from now, after the holidays; a moved class may follow its end.
        var day = max(now.day, first)
        while day <= last + 14, found.count < limit {
            for lesson in self.lessons(on: day) {
                guard let starts = lesson.startsAt else { continue }
                let at = starts - self.remindBefore
                if at > now { found.append(Reminder(at: at, lesson: lesson)) }
            }
            day = day + 1
        }
        return Array(found.prefix(limit))
    }

    func isChanged(_ lesson: Lesson) -> Bool { self.changes.contains { $0.course == lesson.course.id && $0.date == lesson.planned.text } }

    mutating func change(_ change: DayChange) {
        self.restore(change.course, change.date)
        self.changes.append(change)
    }

    mutating func restore(_ course: String, _ date: String) { self.changes.removeAll { $0.course == course && $0.date == date } }

    /// Some class follows sections whose times nobody has given.
    var needsSlots: Bool { self.courses.contains { course in course.start == nil && !self.slots.contains { $0.number == course.from } } }
    var lastSection: Int { max((self.slots.isEmpty ? usualSlots : self.slots).map(\.number).max() ?? 1, self.courses.compactMap(\.to).max() ?? 1) }
}

/// "1-8,10,11-15单" as weeks; nil when it cannot be read.
func parseWeeks(_ text: String) -> [Int]? {
    var weeks = Set<Int>()
    for part in text.split(whereSeparator: { ",，、 ".contains($0) }) {
        guard let match = part.wholeMatch(of: #/(\d{1,2})(?:[\-–~～](\d{1,2}))?周?\(?([单双]?)\)?周?/#), let from = Int(match.1) else { return nil }
        let to = match.2.flatMap { Int($0) } ?? from
        guard from >= 1, to >= from, to <= 60 else { return nil }
        weeks.formUnion((from...to).filter { match.3.isEmpty || $0 % 2 == (match.3 == "单" ? 1 : 0) })
    }
    return weeks.isEmpty ? nil : weeks.sorted()
}

func weeksText(_ weeks: [Int]) -> String {
    let sorted = Set(weeks).sorted()
    if sorted.count > 2, zip(sorted, sorted.dropFirst()).allSatisfy({ $1 - $0 == 2 }) { return "\(sorted[0])-\(sorted.last!)\(sorted[0] % 2 == 1 ? "单" : "双")" }
    var runs: [ClosedRange<Int>] = []
    for week in sorted {
        if let last = runs.last, last.upperBound + 1 == week { runs[runs.count - 1] = last.lowerBound...week } else { runs.append(week...week) }
    }
    return runs.map { $0.count == 1 ? "\($0.lowerBound)" : "\($0.lowerBound)-\($0.upperBound)" }.joined(separator: ",")
}

/// A common school day, offered for checking when the school's page does not say.
let usualSlots: [TimeSlot] = [
    ("8:00", "8:45"), ("8:55", "9:40"), ("10:00", "10:45"), ("10:55", "11:40"), ("14:00", "14:45"), ("14:55", "15:40"),
    ("16:00", "16:45"), ("16:55", "17:40"), ("19:00", "19:45"), ("19:55", "20:40"), ("20:50", "21:35"),
].enumerated().map { TimeSlot(number: $0.offset + 1, start: $0.element.0, end: $0.element.1) }
