import Foundation
import Observation

/// One way to read one school's timetable page.
struct SchoolAdapter: Codable, Hashable, Sendable {
    var name: String
    var script: String
    var url: String
    var note: String
    var by: String
    /// Pinkie's own scripts ask the system itself; the others read the page that is open.
    var readsAnywhere: Bool { self.script.hasPrefix("PINKIE-") }
}

struct School: Codable, Hashable, Identifiable, Sendable {
    var id: String
    var name: String
    var initial: String
    var adapters: [SchoolAdapter]
}

/// The scripts that ship with the app: from ShiGuangSchedule/shiguang_warehouse, and Pinkie's own.
enum SchoolScripts {
    private struct Index: Codable { var schools: [School] }

    static func schools() throws -> [School] { try JSONDecoder().decode(Index.self, from: Data(self.read("schools.json").utf8)).schools }

    /// The script in a scope of its own; the bridge can look up its check functions by name.
    static func runnable(_ adapter: SchoolAdapter) throws -> String {
        try [
            self.read("bridge.js"),
            "(function () {",
            "try {",
            "window.pinkieTimetableScope = function (name) { return eval(name); };",
            self.read("scripts/\(adapter.script)"),
            "} catch (err) { window.shiguangBridge.showToast('导入出错：' + err.message); }",
            "})();",
        ].joined(separator: "\n")
    }

    /// Runs in every page of a school's site.
    static func signIn() throws -> String { try self.read("signin.js") }

    /// Schools whose name or id contains what was typed; for a school that is not there, the general systems.
    static func matching(_ schools: [School], _ typed: String) -> [School] {
        let wanted = typed.trimmingCharacters(in: .whitespaces)
        if wanted.isEmpty { return schools }
        let found = schools.filter { $0.name.localizedCaseInsensitiveContains(wanted) || $0.id.localizedCaseInsensitiveContains(wanted) }
        return found.isEmpty ? schools.filter { $0.id.hasSuffix("_jiaowu") } : found
    }

    private static func read(_ path: String) throws -> String {
        try String(contentsOf: Bundle.main.bundleURL.appending(path: "kebiao/\(path)"), encoding: .utf8)
    }
}

/// Something the school's script asks the user.
struct ImportQuestion: Identifiable, Equatable {
    enum Kind: Equatable {
        case say(confirm: String)
        case type(value: String, problem: String)
        case pick(items: [String], selected: Int)
    }

    var id: String
    var title: String
    var text: String
    var kind: Kind
}

/// Answers the school's script and keeps what it finds. `answer` runs JavaScript in the page.
@MainActor
@Observable
final class TimetableImport {
    /// How much of what the script asks reaches the user.
    enum Asking { case everything, onlyNew, nothing }

    private(set) var running = false
    private(set) var question: ImportQuestion?
    private(set) var message: String?
    /// Set once classes were saved and the script is finished: whether the start of the semester or the hours are still missing.
    private(set) var needsSetup: Bool?
    /// What the user chose, by question.
    @ObservationIgnored private(set) var answers: [String: String]
    /// What the school told its students, newest first.
    @ObservationIgnored private(set) var notices: [String] = []
    @ObservationIgnored private var asking = Asking.everything
    @ObservationIgnored var answer: (String) -> Void = { _ in }
    @ObservationIgnored private let school: String
    @ObservationIgnored private let store: TimetableStore
    @ObservationIgnored private var courses = 0
    @ObservationIgnored private var knowsStart = false
    @ObservationIgnored private var knowsSlots = false

    private struct Unreadable: Error {}

    init(school: String, store: TimetableStore, answers: [String: String] = [:]) {
        self.school = school
        self.store = store
        self.answers = answers
    }

    func begin(_ asking: Asking = .everything) {
        self.asking = asking
        self.notices = []
        self.running = true
        self.question = nil
        self.message = nil
        self.needsSetup = nil
        self.courses = 0
        self.knowsStart = false
        self.knowsSlots = false
    }

    /// Pages may only speak while the user is importing.
    func receive(_ text: String) {
        guard self.running, let message = Self.parse(text) as? [String: Any], let action = message["action"] as? String, let data = message["data"] as? [String: Any] else { return }
        let id = message["id"] as? String
        let title = Self.text(data["title"]), said = Self.text(data["text"])
        switch (action, id) {
        case ("toast", _): self.message = said
        case ("done", _): self.finish()
        case let ("alert", id?):
            guard self.asking == .everything else {
                // Nearly always "sign in first, then go on"; when it is a complaint, the user can read it.
                self.message = said
                return self.resolve(id, true, "true")
            }
            let confirm = Self.text(data["confirm"])
            self.question = ImportQuestion(id: id, title: title, text: said, kind: .say(confirm: confirm.isEmpty ? "确定" : confirm))
        case let ("prompt", id?):
            let problem = Self.text(data["problem"])
            if self.asking != .everything, problem.isEmpty, let known = self.answers[title] { return self.resolve(id, true, Self.quoted(known)) }
            if self.asking == .nothing { return self.resolve(id, true, "null") }
            self.question = ImportQuestion(id: id, title: title, text: said, kind: .type(value: Self.text(data["value"]), problem: problem))
        case let ("select", id?):
            guard let items = Self.parse(Self.text(data["items"])) as? [Any] else { return self.resolve(id, false, "\"items\"") }
            let names = items.map(Self.text)
            if self.asking != .everything, let known = self.answers[title], let index = names.firstIndex(of: known) { return self.resolve(id, true, "\(index)") }
            if self.asking == .nothing { return self.resolve(id, true, "null") }
            self.question = ImportQuestion(id: id, title: title, text: "", kind: .pick(items: names, selected: Self.int(data["selected"]) ?? -1))
        case ("notices", _): self.notices = (Self.parse(Self.text(data["json"])) as? [[String: Any]] ?? []).map { Self.text($0["text"]) }.filter { !$0.isEmpty }
        case let ("courses", id?): self.save(id) { try self.keepCourses(Self.text(data["json"])) }
        case let ("slots", id?): self.save(id) { try self.keepSlots(Self.text(data["json"])) }
        case let ("config", id?): self.save(id) { try self.keepConfig(Self.text(data["json"])) }
        case let ("seasons", id?): self.save(id) { try self.keepSeasons(Self.text(data["json"])) }
        default: break
        }
    }

    func confirm(_ question: ImportQuestion) { self.reply(question, "true") }
    func type(_ text: String, for question: ImportQuestion) {
        self.answers[question.title] = text
        self.reply(question, Self.quoted(text))
    }

    func pick(_ index: Int, for question: ImportQuestion) {
        if case let .pick(items, _) = question.kind, items.indices.contains(index) { self.answers[question.title] = items[index] }
        self.reply(question, "\(index)")
    }

    /// What each question means when it is waved away.
    func dismiss(_ question: ImportQuestion) {
        if case .say = question.kind { self.reply(question, "false") } else { self.reply(question, "null") }
    }

    private func reply(_ question: ImportQuestion, _ value: String) {
        guard self.question?.id == question.id else { return }
        self.question = nil
        self.resolve(question.id, true, value)
    }

    private func save(_ id: String, _ work: () throws -> Void) {
        do {
            try work()
            self.resolve(id, true, "true")
        } catch {
            self.message = "没有保存成功，请再试一次。"
            self.resolve(id, false, Self.quoted("\(error)"))
        }
    }

    private func finish() {
        self.running = false
        self.question = nil
        if self.courses > 0 { self.needsSetup = !self.knowsStart || (!self.knowsSlots && self.store.timetable.needsSlots) }
    }

    private func resolve(_ id: String, _ ok: Bool, _ value: String) { self.answer("window.pinkieTimetableAnswer(\(Self.quoted(id)), \(ok), \(value))") }

    private func keepCourses(_ text: String) throws {
        guard let found = Self.parse(text) as? [[String: Any]] else { throw Unreadable() }
        var used = Set<String>(), seen = Set<Course>(), kept: [Course] = []
        for var course in found.compactMap(Self.course) where seen.insert(course).inserted {
            // Same class, same time, two rooms: both stay, each with an id of its own.
            while !used.insert(course.id).inserted { course.id += "+" }
            kept.append(course)
        }
        guard !kept.isEmpty else { return }
        try self.store.update { table in
            let all = kept + table.courses.filter(\.mine)
            table.school = self.school
            table.courses = all
            table.changes.removeAll { change in !all.contains { $0.id == change.course } }
            table.totalWeeks = max(table.totalWeeks, all.flatMap(\.weeks).max() ?? 0)
        }
        self.courses = kept.count
    }

    private func keepSlots(_ text: String) throws {
        guard let found = Self.parse(text) as? [[String: Any]] else { throw Unreadable() }
        let slots = Self.slots(found)
        guard !slots.isEmpty else { return }
        try self.store.update { table in
            table.slots = slots
            table.seasons = []
        }
        self.knowsSlots = true
    }

    private func keepConfig(_ text: String) throws {
        guard let config = Self.parse(text) as? [String: Any] else { throw Unreadable() }
        let start = Day(config["semesterStartDate"] as? String)
        try self.store.update { table in
            if let start { table.semesterStart = start.text }
            table.totalWeeks = min(max(Self.int(config["semesterTotalWeeks"]) ?? 20, 1), 60)
            table.firstDay = Self.int(config["firstDayOfWeek"]) ?? 1
        }
        if start != nil { self.knowsStart = true }
    }

    private func keepSeasons(_ text: String) throws {
        guard let combo = Self.parse(text) as? [String: Any] else { throw Unreadable() }
        let seasons = combo["publicSchedules"] as? [[String: Any]] ?? []
        try self.store.update { table in
            table.seasons = seasons.map { season in
                let own = Dictionary(uniqueKeysWithValues: Self.slots(season["timeSlots"] as? [[String: Any]] ?? []).map { ($0.number, $0) })
                return SeasonSlots(from: Self.text(season["startDate"]), to: Self.text(season["endDate"]), slots: table.slots.map { own[$0.number] ?? $0 })
            }
        }
    }

    // MARK: What the school scripts hand over

    private static func course(_ found: [String: Any]) -> Course? {
        let trimmed = { (key: String) in Self.text(found[key]).trimmingCharacters(in: .whitespacesAndNewlines) }
        let name = trimmed("name")
        guard !name.isEmpty, let day = Self.int(found["day"]), (1...7).contains(day) else { return nil }
        let start = found["customStartTime"] as? String, end = found["customEndTime"] as? String
        let ownTime = (found["isCustomTime"] as? Bool ?? false) && minutes(start) != nil
        let from = Self.int(found["startSection"]), to = Self.int(found["endSection"]) ?? from
        let weeks = Set((found["weeks"] as? [Any] ?? []).compactMap(Self.int)).sorted()
        let at = ownTime ? "\(start ?? "")-\(end ?? "")" : "\(from ?? 0)-\(to ?? 0)"
        return Course(
            // The room may change between imports; a change made for one day must still find its class.
            id: "\(name)|\(day)|\(at)|\(weeksText(weeks))",
            name: name,
            teacher: trimmed("teacher"),
            room: trimmed("position"),
            day: day,
            from: from,
            to: to,
            start: ownTime ? start : nil,
            end: ownTime ? end : nil,
            weeks: weeks)
    }

    private static func slots(_ found: [[String: Any]]) -> [TimeSlot] {
        var seen = Set<Int>()
        return found.compactMap { slot in
            let start = Self.text(slot["startTime"]), end = Self.text(slot["endTime"])
            guard let number = Self.int(slot["number"]), minutes(start) != nil, minutes(end) != nil, seen.insert(number).inserted else { return nil }
            return TimeSlot(number: number, start: start, end: end)
        }.sorted { $0.number < $1.number }
    }

    private static func parse(_ text: String) -> Any? { try? JSONSerialization.jsonObject(with: Data(text.utf8)) }
    private static func int(_ value: Any?) -> Int? { (value as? NSNumber)?.intValue ?? (value as? String).flatMap { Int($0) } }

    private static func text(_ value: Any?) -> String {
        switch value {
        case let text as String: text
        case let number as NSNumber: number.stringValue
        default: ""
        }
    }

    static func quoted(_ text: String) -> String { String(decoding: (try? JSONEncoder().encode(text)) ?? Data("\"\"".utf8), as: UTF8.self) }
}
