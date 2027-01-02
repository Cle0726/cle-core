import CryptoKit
import Foundation
import Observation

/// One way to read one school's timetable page.
struct SchoolAdapter: Codable, Hashable, Sendable {
    var name: String
    var script: String
    var url: String
    var note: String
    var by: String
    /// Optional school-published SSO entry, opened only at the student's request.
    var portal: String? = nil
    /// Pinkie's own scripts ask the system itself; the others read the page that is open.
    var readsAnywhere: Bool { self.script.hasPrefix("PINKIE-") }
    /// The script for schools Pinkie does not know: the phone's model reads the page.
    var readsByModel: Bool { self.script == "PINKIE-any.js" }
}

struct School: Codable, Hashable, Identifiable, Sendable {
    var id: String
    var name: String
    var initial: String
    var adapters: [SchoolAdapter]
}

/// Pre-indexed lookup from webpage host or unique institutional root domain to a dedicated school script.
struct SchoolAdapterIndex: Sendable {
    private struct Match: Sendable {
        let school: School
        let adapter: SchoolAdapter
    }

    private let byHost: [String: Match]
    private let byRoot: [String: Match]

    init(schools: [School]) {
        var hosts: [String: Match] = [:]
        var roots: [String: [Match]] = [:]
        for school in schools where !school.id.hasSuffix("_jiaowu") {
            var rootAdapters: [String: [SchoolAdapter]] = [:]
            for adapter in school.adapters where !adapter.url.isEmpty {
                guard let adapterHost = URL(string: adapter.url)?.host?.lowercased(), !adapterHost.isEmpty else { continue }
                if hosts[adapterHost] == nil {
                    hosts[adapterHost] = Match(school: school, adapter: adapter)
                }
                if let adapterRoot = SchoolSite.rootDomain(of: adapterHost) {
                    rootAdapters[adapterRoot, default: []].append(adapter)
                }
            }
            for (root, matchingAdapters) in rootAdapters {
                let preferred = matchingAdapters.first { $0.readsAnywhere && !$0.readsByModel } ?? matchingAdapters[0]
                roots[root, default: []].append(Match(school: school, adapter: preferred))
            }
        }
        self.byHost = hosts
        var uniqueRoots: [String: Match] = [:]
        for (root, matches) in roots where matches.count == 1 {
            uniqueRoots[root] = matches[0]
        }
        self.byRoot = uniqueRoots
    }

    func match(for urlString: String) -> (school: School, adapter: SchoolAdapter)? {
        guard let host = URL(string: urlString)?.host?.lowercased(), !host.isEmpty else { return nil }
        if let exact = self.byHost[host] { return (exact.school, exact.adapter) }
        guard let root = SchoolSite.rootDomain(of: host), let hit = self.byRoot[root] else { return nil }
        return (hit.school, hit.adapter)
    }
}

/// The scripts that ship with the app: from ShiGuangSchedule/shiguang_warehouse, and Pinkie's own.
enum SchoolScripts {
    private struct Index: Codable { var schools: [School] }

    private static let cachedSchools: [School]? = try? JSONDecoder().decode(Index.self, from: Data(Self.read("schools.json").utf8)).schools
    private static let cachedAdapterIndex: SchoolAdapterIndex = SchoolAdapterIndex(schools: Self.cachedSchools ?? [])

    static func schools() throws -> [School] {
        if let cached = Self.cachedSchools { return cached }
        return try JSONDecoder().decode(Index.self, from: Data(self.read("schools.json").utf8)).schools
    }

    static func bundledAdapterIndex() -> SchoolAdapterIndex { Self.cachedAdapterIndex }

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

    /// The rules for the model. They ship with the app; nothing a page says is added to them.
    static func tableRules() throws -> String { try self.read("read-table.txt") }

    /// Runs in every page of a school's site.
    static func signIn(browser: Bool = false) throws -> String { try self.read(browser ? "portal-session.js" : "signin.js") }

    /// Schools whose name or id contains what was typed; for a school that is not there, the general systems.
    static func matching(_ schools: [School], _ typed: String) -> [School] {
        let wanted = typed.trimmingCharacters(in: .whitespaces)
        if wanted.isEmpty { return schools }
        let found = schools.filter { $0.name.localizedCaseInsensitiveContains(wanted) || $0.id.localizedCaseInsensitiveContains(wanted) }
        return found.isEmpty ? schools.filter { $0.id.hasSuffix("_jiaowu") } : found
    }

    /// True when the user typed a web address or domain directly rather than a school name.
    static func looksLikeURL(_ typed: String) -> Bool {
        let text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !text.contains(where: \.isWhitespace) else { return false }
        let lower = text.lowercased()
        if lower.hasPrefix("http://") || lower.hasPrefix("https://") { return true }
        return lower.range(of: #"^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:/.*)?$"#, options: .regularExpression) != nil
            || lower.range(of: #"^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:/.*)?$"#, options: .regularExpression) != nil
    }

    /// Finds a dedicated school script whose configured host (or unique institutional root domain)
    /// matches the currently open webpage, so logging into a school's `authserver.*` SSO still
    /// discovers the school's academic system URL and adapter.
    static func matchAdapter(for urlString: String, in schools: [School]) -> (school: School, adapter: SchoolAdapter)? {
        SchoolAdapterIndex(schools: schools).match(for: urlString)
    }

    static func fallbackAnySchool(in schools: [School]) -> (school: School, adapter: SchoolAdapter) {
        if let found = schools.first(where: { $0.id == "any_jiaowu" }), let adapter = found.adapters.first {
            return (found, adapter)
        }
        let adapter = SchoolAdapter(name: "自动找课表", script: "PINKIE-any.js", url: "", note: "", by: "Pinkie")
        return (School(id: "any_jiaowu", name: "其他学校", initial: "Q", adapters: [adapter]), adapter)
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
        /// What the model read off the page; nothing is kept until the user says so.
        case review(confirm: String)
    }

    var id: String
    var title: String
    var text: String
    var kind: Kind
}

/// The model that reads a timetable for schools Pinkie has no script for.
typealias TableModel = @Sendable (_ table: String) async throws -> String

/// A look by itself: whether a page needs reading at all, and what was made of it. Nothing is saved.
struct TableWatch {
    /// True when the model need not or should not read this page now.
    var skip: @MainActor (_ table: String) -> Bool
    var failed: @MainActor () -> Void
    var proposed: @MainActor (_ table: String, _ timetable: Timetable) -> Void
}

/// What to say instead when a script or the system passes on an English error; nil when `said` can be shown.
func plainTrouble(_ said: String) -> String? {
    func has(_ pattern: String) -> Bool { said.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil }
    if has("failed to fetch|load failed|networkerror|network request failed|network connection was lost|appears to be offline|timed out|could not connect") { return "网络不通，没有读到课表" }
    // Three words in a row: a sentence of the browser's, not a menu's name or an address inside a Chinese one.
    if has("[A-Za-z']+( +[A-Za-z']+){2,}") { return "这一页没读出来，换到课表页再试" }
    return nil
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
    /// The model is reading the page.
    private(set) var reading = false
    /// Why the page could not be read; the user may try again.
    private(set) var trouble: String?
    /// The page the classes came from, as a fingerprint: the same page later needs no model.
    @ObservationIgnored private(set) var table: String?
    @ObservationIgnored private let model: TableModel?
    @ObservationIgnored private let watch: TableWatch?
    @ObservationIgnored private var pending: (id: String, work: Task<Void, Never>)?
    @ObservationIgnored private var reads = 0
    @ObservationIgnored private var menus = 0
    @ObservationIgnored private var proposedStart: String?
    @ObservationIgnored private var proposedSlots: [TimeSlot] = []
    @ObservationIgnored private var confirmed = false
    @ObservationIgnored private let readLimit: Duration
    /// A week of classes is a few thousand characters; more is not a timetable.
    static let mostText = 24_000
    static let mostReads = 6
    /// What the user chose, by question.
    @ObservationIgnored private(set) var answers: [String: String]
    /// What the school told its students, newest first.
    @ObservationIgnored private(set) var notices: [String] = []
    @ObservationIgnored private var asking = Asking.everything
    @ObservationIgnored var answer: (String) -> Void = { _ in }
    @ObservationIgnored private var school: String
    @ObservationIgnored private var usesModel: Bool
    @ObservationIgnored private let store: TimetableStore
    @ObservationIgnored private var courses = 0
    @ObservationIgnored private var knowsStart = false
    @ObservationIgnored private var knowsSlots = false

    private struct Unreadable: Error {}

    init(school: String, store: TimetableStore, answers: [String: String] = [:], model: TableModel? = nil, watch: TableWatch? = nil, readLimit: Duration = .seconds(75)) {
        self.school = school
        self.usesModel = model != nil
        self.store = store
        self.answers = answers
        self.model = model
        self.watch = watch
        self.readLimit = readLimit
    }

    func begin(_ asking: Asking = .everything, school: String? = nil, usesModel: Bool? = nil) {
        self.cancel()
        if let school { self.school = school }
        self.usesModel = (usesModel ?? (self.model != nil)) && self.model != nil
        self.trouble = nil
        self.confirmed = false
        self.asking = asking
        self.table = nil
        self.proposedStart = nil
        self.proposedSlots = []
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
        if self.usesModel, !["toast", "done", "menu", "read", "check", "courses", "slots"].contains(action) { return }
        switch (action, id) {
        case ("toast", _): self.tell(said)
        case ("done", _): self.finish()
        case let ("alert", id?):
            guard self.asking == .everything, plainTrouble(said) == nil else {
                // Nearly always "sign in first, then go on"; when it is a complaint, the user can read it.
                self.tell(said)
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
        case let ("menu", id?): self.menu(id, said)
        case let ("read", id?): self.read(id, said)
        case let ("check", id?): self.check(id, data)
        case ("notices", _): self.notices = (Self.parse(Self.text(data["json"])) as? [[String: Any]] ?? []).map { Self.text($0["text"]) }.filter { !$0.isEmpty }
        case let ("courses", id?): self.save(id) { try self.keepCourses(Self.text(data["json"])) }
        case let ("slots", id?): self.save(id) { try self.keepSlots(Self.text(data["json"])) }
        case let ("config", id?): self.save(id) { try self.keepConfig(Self.text(data["json"])) }
        case let ("seasons", id?): self.save(id) { try self.keepSeasons(Self.text(data["json"])) }
        default: break
        }
    }

    func confirm(_ question: ImportQuestion) {
        if case .review = question.kind { self.confirmed = true }
        self.reply(question, "true")
    }

    /// Stops waiting for the model.
    func cancel(_ why: String? = nil) {
        guard let pending = self.pending else { return }
        self.pending = nil
        pending.work.cancel()
        self.reading = false
        self.trouble = why
        self.resolve(pending.id, true, "null")
    }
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
        switch question.kind {
        case .say: self.reply(question, "false")
        case .review: self.decline(question)
        default: self.reply(question, "null")
        }
    }

    func decline(_ question: ImportQuestion) {
        self.trouble = "没有保存"
        self.reply(question, "false")
    }

    /// The rules the model follows are the app's own; all the page gives is the text to read.
    private func menu(_ id: String, _ labels: String) {
        let choices = labels.components(separatedBy: "|")
        guard self.usesModel, (2...8).contains(choices.count), choices.allSatisfy(LastSchool.menuNames.contains) else { return self.resolve(id, true, "null") }
        let key = "菜单：" + labels
        if let known = self.answers[key], choices.contains(known) { return self.resolve(id, true, Self.quoted(known)) }
        guard self.menus < 2, self.pending == nil else { return self.resolve(id, true, "null") }
        self.menus += 1
        self.read(id, key, choices: choices)
    }

    private func read(_ id: String, _ text: String, choices: [String]? = nil) {
        guard let model else { return self.resolve(id, true, "null") }
        let print = SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
        if choices == nil, self.watch?.skip(print) == true { return self.resolve(id, true, "null") }
        let refused: String? = self.pending != nil ? "正在读上一页"
            : text.utf16.count > Self.mostText ? "这一页内容太多，打开只有课表的那一页"
            : self.reads >= Self.mostReads ? "读了太多次，退出后再试" : nil
        if let refused {
            self.trouble = refused
            return self.resolve(id, true, "null")
        }
        self.reads += 1
        self.confirmed = false
        self.table = choices == nil ? print : nil
        self.trouble = nil
        self.message = choices == nil ? "找到课表，正在读…" : "正在找课表…"
        self.reading = true
        let limit = choices == nil ? self.readLimit : .seconds(8)
        let work = Task { [weak self] in
            let result: Result<String, Error>
            do {
                result = .success(try await withThrowingTaskGroup(of: String.self) { group in
                    group.addTask { try await model(text) }
                    group.addTask {
                        try await Task.sleep(for: limit)
                        throw TooSlow()
                    }
                    defer { group.cancelAll() }
                    return try await group.next()!
                })
            } catch {
                result = .failure(error)
            }
            guard !Task.isCancelled, let self else { return }
            self.pending = nil
            self.reading = false
            if let choices {
                guard case let .success(answer) = result, let object = Self.parse(answer) as? [String: Any],
                      let choice = object["menu"] as? String, choices.contains(choice) else { return self.resolve(id, true, "null") }
                self.answers[text] = choice
                return self.resolve(id, true, Self.quoted(choice))
            }
            switch result {
            case let .success(said): self.resolve(id, true, Self.quoted(said))
            case let .failure(error):
                let why = error is TooSlow ? "等了太久，没有读出来" : error.localizedDescription
                self.trouble = plainTrouble(why) ?? why
                self.watch?.failed()
                self.resolve(id, true, "null")
            }
        }
        self.pending = (id, work)
    }

    private struct TooSlow: Error {}

    private func check(_ id: String, _ data: [String: Any]) {
        guard self.model != nil else { return self.resolve(id, true, "false") }
        self.proposedStart = Day(data["semesterStart"] as? String)?.text
        let slots = Self.slots(Self.parse(Self.text(data["slots"])) as? [[String: Any]] ?? [])
        let valid = slots.count <= 20 && slots.enumerated().allSatisfy { index, slot in
            slot.number == index + 1 && slot.start < slot.end && (index == 0 || slots[index - 1].end <= slot.start)
        }
        self.proposedSlots = valid ? slots : []
        let print = self.table ?? SHA256.hash(data: Data("\(Self.text(data["semesterStart"]))|\(Self.text(data["slots"]))|\(Self.text(data["courses"]))".utf8)).map { String(format: "%02x", $0) }.joined()
        self.table = print
        let parsed = (Self.parse(Self.text(data["courses"])) as? [[String: Any]]).map(Self.courses) ?? []
        // Background refresh hands the validated timetable directly to SchoolWatch.
        if self.asking == .nothing {
            if self.watch?.skip(print) == true { return self.resolve(id, true, "false") }
            if !parsed.isEmpty {
                var proposed = self.store.timetable
                if self.merge(parsed, into: &proposed) { self.watch?.proposed(print, proposed) }
            }
            return self.resolve(id, true, "false")
        }
        // End-to-end import: save validated schedules directly without forcing a manual review tap.
        guard !parsed.isEmpty else { return self.resolve(id, true, "false") }
        self.confirmed = true
        self.message = nil
        self.resolve(id, true, "true")
    }

    /// What the script says; a failure in the browser's own words becomes a state the user can try again from.
    private func tell(_ said: String) {
        guard let trouble = plainTrouble(said) else {
            self.message = said
            return
        }
        NSLog("PinkieTimetable: %@", said)
        self.trouble = trouble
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
        let startMissing = !self.knowsStart && (!self.usesModel || self.store.timetable.semesterStart == nil)
        if self.courses > 0 { self.needsSetup = startMissing || (!self.knowsSlots && self.store.timetable.needsSlots) }
    }

    private func resolve(_ id: String, _ ok: Bool, _ value: String) { self.answer("window.pinkieTimetableAnswer(\(Self.quoted(id)), \(ok), \(value))") }

    private static func courses(_ found: [[String: Any]]) -> [Course] {
        var used = Set<String>(), seen = Set<Course>(), kept: [Course] = []
        for var course in found.compactMap(Self.course) where seen.insert(course).inserted {
            // Same class, same time, two rooms: both stay, each with an id of its own.
            while !used.insert(course.id).inserted { course.id += "+" }
            kept.append(course)
        }
        return kept
    }

    private func merge(_ kept: [Course], into table: inout Timetable) -> Bool {
        guard !kept.isEmpty else { return false }
        let all = kept + table.courses.filter(\.mine)
        table.school = self.school
        if let start = self.proposedStart { table.semesterStart = start }
        if table.seasons.isEmpty, self.proposedSlots.count >= (kept.compactMap(\.to).max() ?? 0) {
            table.slots = self.proposedSlots
        }
        table.courses = all
        table.changes.removeAll { change in !all.contains { $0.id == change.course } }
        table.totalWeeks = max(table.totalWeeks, all.flatMap(\.weeks).max() ?? 0)
        return true
    }

    private func keepCourses(_ text: String) throws {
        guard let found = Self.parse(text) as? [[String: Any]] else { throw Unreadable() }
        // A page the model read is kept only after the user looked at it.
        if self.usesModel, !self.confirmed { return }
        let kept = Self.courses(found)
        guard !kept.isEmpty else { return }
        try self.store.update { _ = self.merge(kept, into: &$0) }
        self.courses = kept.count
    }

    private func keepSlots(_ text: String) throws {
        if self.usesModel { return } // Saved together with the reviewed courses.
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
