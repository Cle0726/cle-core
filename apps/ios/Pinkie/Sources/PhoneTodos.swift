import Foundation
import Observation
import UserNotifications

struct TodoFields: Codable, Equatable, Sendable {
    var title: String
    var note: String = ""
    var due: Int64 = 0
    var timed = false
    var remind: [Int64] = []
    var doneAt: Int64 = 0
    var done: Bool { self.doneAt > 0 }
}

@dynamicMemberLookup
struct Todo: Codable, Equatable, Identifiable, Sendable {
    var id = UUID().uuidString
    var fields: TodoFields
    var createdAt: Int64
    var remoteId: String?
    var base: TodoFields?
    var deleted = false
    subscript<T>(dynamicMember path: KeyPath<TodoFields, T>) -> T { self.fields[keyPath: path] }
}

struct TodoReceipt: Equatable {
    let before: Todo?
    let after: Todo
}

enum TodoTime {
    static func now() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

    static func date(_ ms: Int64) -> Date { Date(timeIntervalSince1970: Double(ms) / 1000) }

    static func formatter(_ timed: Bool, _ calendar: Calendar) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = calendar
        f.timeZone = calendar.timeZone
        f.dateFormat = timed ? "yyyy-MM-dd HH:mm" : "yyyy-MM-dd"
        f.isLenient = false
        return f
    }

    static func parse(_ text: String, calendar: Calendar = .gregorian) throws -> (Int64, Bool) {
        if text.isEmpty { return (0, false) }
        let timed = text.count > 10
        let value = timed ? text.replacingOccurrences(of: "T", with: " ") : text + " 23:59"
        let f = self.formatter(true, calendar)
        guard let parsed = f.date(from: value), f.string(from: parsed) == value else { throw PinkieProblem(text: "请核对日期。") }
        let first = calendar.date(bySettingHour: calendar.component(.hour, from: parsed), minute: calendar.component(.minute, from: parsed), second: 0, of: parsed, matchingPolicy: .strict, repeatedTimePolicy: .first) ?? parsed
        return (Int64(first.timeIntervalSince1970 * 1000), timed)
    }

    static func format(_ due: Int64, _ timed: Bool) -> String {
        due == 0 ? "" : self.formatter(timed, .gregorian).string(from: self.date(due))
    }

    static func reminders(_ due: Int64, _ timed: Bool, _ now: Int64, calendar: Calendar = .gregorian) -> [Int64] {
        guard due > now else { return [] }
        func clock(_ offset: Int, _ hour: Int) -> Int64 {
            guard let day = calendar.date(byAdding: .day, value: offset, to: self.date(due)),
                  let date = calendar.date(bySettingHour: hour, minute: 0, second: 0, of: day) else { return 0 }
            return Int64(date.timeIntervalSince1970 * 1000)
        }
        let next = (timed ? [due - 86400000, due - 7200000] : [clock(-1, 20), clock(0, 9)]).filter { $0 > now }
        return next.isEmpty && due - now > 600000 ? [now + (due - now) / 2] : next
    }
}

private struct RemoteTodo: Decodable {
    let id: String
    let title: String
    let note: String
    let due: Int64
    let timed: Bool
    let remind: [Int64]
    let doneAt: Int64
    var fields: TodoFields { TodoFields(title: title, note: note, due: due, timed: timed, remind: remind, doneAt: doneAt) }
}

@MainActor
@Observable
final class PhoneTodos {
    private var rows: [Todo] = []
    private(set) var lastSaved: [TodoReceipt] = []
    @ObservationIgnored private var file: URL?
    @ObservationIgnored private var removed: Set<String> = []
    @ObservationIgnored private(set) var generation = 0
    @ObservationIgnored private var syncing = false
    @ObservationIgnored private let now: () -> Int64
    @ObservationIgnored var onChange: ([Todo]) -> Void = { _ in }

    init(now: @escaping () -> Int64 = TodoTime.now) { self.now = now }

    var items: [Todo] {
        self.rows.filter { !$0.deleted }.sorted {
            if $0.done != $1.done { return !$0.done }
            if $0.done { return $0.doneAt > $1.doneAt }
            if $0.due == $1.due { return $0.createdAt < $1.createdAt }
            return $1.due == 0 || ($0.due != 0 && $0.due < $1.due)
        }
    }

    func bind(_ directory: URL?) {
        self.generation += 1
        self.removed = []
        self.lastSaved = []
        self.file = directory?.appending(path: "todos.json")
        self.rows = []
        if let file, FileManager.default.fileExists(atPath: file.path) {
            do { self.rows = try JSONDecoder().decode([Todo].self, from: Data(contentsOf: file)) }
            catch { self.file = nil }
        }
        self.onChange(self.items)
    }

    private func save(_ next: [Todo]) throws {
        guard let file else { throw PinkieProblem(text: "没记上。") }
        if self.rows == next { return }
        try PhoneLocal.save(next, to: file)
        self.rows = next
        self.onChange(self.items)
    }

    private func commit(_ before: Todo?, _ after: Todo) throws -> TodoReceipt {
        try self.save(self.rows.filter { $0.id != after.id } + [after])
        return TodoReceipt(before: before, after: after)
    }

    private func fields(_ title: String, _ due: Int64, _ timed: Bool, _ note: String, _ remind: [Int64]?, before: Todo? = nil) throws -> TodoFields {
        let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let now = self.now()
        let moved = before?.due != due || before?.timed != timed
        guard !title.isEmpty, title.utf16.count <= 80, note.utf16.count <= 500,
              !moved || due == 0 || due > now, (remind?.count ?? 0) <= 3, remind?.allSatisfy({ $0 > now }) != false else { throw PinkieProblem(text: "请核对待办。") }
        let times = remind.map { Set($0).sorted() } ?? (moved ? TodoTime.reminders(due, timed, now) : before?.remind ?? [])
        return TodoFields(title: title, note: note, due: due, timed: timed, remind: times, doneAt: before?.doneAt ?? 0)
    }

    @discardableResult
    func add(_ title: String, due: Int64 = 0, timed: Bool = false, note: String = "", remind: [Int64]? = nil) throws -> TodoReceipt {
        let fields = try self.fields(title, due, timed, note, remind)
        return try self.append([fields])[0]
    }

    private func append(_ batch: [TodoFields]) throws -> [TodoReceipt] {
        var next = self.rows
        let receipts = batch.map { fields -> TodoReceipt in
            if let row = next.first(where: { !$0.deleted && !$0.done && $0.title == fields.title && $0.due == fields.due }) {
                return TodoReceipt(before: row, after: row)
            }
            let todo = Todo(fields: fields, createdAt: self.now())
            next.append(todo)
            return TodoReceipt(before: nil, after: todo)
        }
        try self.save(next)
        return receipts
    }

    @discardableResult
    func edit(_ id: String, title: String, due: Int64, timed: Bool, note: String, remind: [Int64]? = nil) throws -> TodoReceipt? {
        guard let row = self.items.first(where: { $0.id == id }) else { return nil }
        var next = row
        next.fields = try self.fields(title, due, timed, note, remind, before: row)
        return try self.commit(row, next)
    }

    @discardableResult
    func setDone(_ id: String, _ done: Bool) throws -> TodoReceipt? {
        guard let row = self.items.first(where: { $0.id == id }) else { return nil }
        var next = row
        next.fields.doneAt = done ? (row.done ? row.doneAt : self.now()) : 0
        return try self.commit(row, next)
    }

    @discardableResult
    func remove(_ id: String) throws -> TodoReceipt? {
        guard let row = self.items.first(where: { $0.id == id }) else { return nil }
        var next = row
        next.deleted = true
        return try self.commit(row, next)
    }

    @discardableResult
    func undo(_ receipt: TodoReceipt) throws -> Bool {
        let id = receipt.after.id
        let current = self.rows.first { $0.id == id }
        guard receipt.before != receipt.after else { return false }
        if let current {
            guard current.fields == receipt.after.fields, current.deleted == receipt.after.deleted else { return false }
        } else if !receipt.after.deleted || !self.removed.contains(id) { return false }
        var back = receipt.before ?? receipt.after
        back.remoteId = current?.remoteId
        back.base = current?.base
        back.deleted = receipt.before == nil
        _ = try self.commit(current, back)
        self.removed.remove(id)
        return true
    }

    func keepFrom(_ reply: String) -> String {
        struct Asked: Decodable { let title: String; let note: String?; let due: String?; let remind: [String]? }
        self.lastSaved = []
        let body = PhoneLocal.visible(reply)
        if body == reply { return PhoneLocal.visible(body, streaming: true) == body ? body : PhoneLocal.unsavedReply(body) }
        let tail = reply.dropFirst(body.count)
        guard body.isEmpty || tail.hasPrefix("\n") else { return PhoneLocal.unsavedReply(body) }
        do {
            let parsed = try tail.split(separator: "\n").map { line -> TodoFields in
                guard line.hasPrefix("<todo>"), line.hasSuffix("</todo>"), line.count > 13 else { throw PinkieProblem(text: "没记上。") }
                let raw = line.dropFirst(6).dropLast(7)
                guard !raw.contains("<"), !raw.contains(">") else { throw PinkieProblem(text: "没记上。") }
                let asked = try JSONDecoder().decode(Asked.self, from: Data(raw.utf8))
                let (due, timed) = try TodoTime.parse(asked.due ?? "")
                let times = try asked.remind?.map { value -> Int64 in
                    let (at, exact) = try TodoTime.parse(value)
                    guard exact else { throw PinkieProblem(text: "没记上。") }
                    return at
                }
                return try self.fields(asked.title, due, timed, asked.note ?? "", times)
            }
            guard !parsed.isEmpty else { return PhoneLocal.unsavedReply(body) }
            self.lastSaved = try self.append(parsed)
            return body.isEmpty ? "记下了。" : body
        } catch { return PhoneLocal.unsavedReply(body) }
    }

    private func apply(_ seen: Todo, _ next: Todo?) throws {
        guard let current = self.rows.first(where: { $0.id == seen.id }) else { return }
        if current != seen {
            var merged = current
            merged.remoteId = next?.remoteId
            merged.base = next?.base
            _ = try self.commit(current, merged)
        } else if let next {
            if next != seen { _ = try self.commit(seen, next) }
        } else {
            try self.save(self.rows.filter { $0.id != seen.id })
            if seen.deleted { self.removed.insert(seen.id) }
        }
    }

    func sync(_ request: PinkieRequest) async {
        struct ListReply: Decodable { let items: [RemoteTodo]; let done: [RemoteTodo] }
        struct Added: Decodable { let item: RemoteTodo }
        guard self.file != nil, !self.syncing else { return }
        self.syncing = true
        defer { self.syncing = false }
        let epoch = self.generation
        @MainActor func call(_ method: String, _ args: [String: Any]) async throws -> Data {
            guard self.generation == epoch, !Task.isCancelled else { throw CancellationError() }
            let data = try await request("pinkie.todos." + method, jsonText(args), 15)
            guard self.generation == epoch, !Task.isCancelled else { throw CancellationError() }
            return data
        }
        func params(_ fields: TodoFields, from: TodoFields?) -> [String: Any] {
            var args: [String: Any] = ["title": fields.title, "note": fields.note]
            if fields.due != from?.due || fields.timed != from?.timed { args["due"] = TodoTime.format(fields.due, fields.timed) }
            if args["due"] != nil || fields.remind != from?.remind {
                args["remind"] = fields.remind.filter { $0 / 60000 > self.now() / 60000 }.map { TodoTime.format($0, true) }
            }
            return args
        }
        guard let data = try? await call("list", ["done": true]), let list = try? JSONDecoder().decode(ListReply.self, from: data) else { return }
        let remote = list.items + list.done
        var claimed = Set(self.rows.compactMap(\.remoteId))
        for local in self.rows {
            guard self.generation == epoch, !Task.isCancelled else { return }
            do {
                var other = remote.first { $0.id == local.remoteId }
                if local.deleted {
                    if let id = local.remoteId, other != nil || (local.fields.done && list.done.count >= 30) {
                        _ = try await call("change", ["id": id, "action": "remove"])
                    }
                    try self.apply(local, nil)
                    continue
                }
                var linked = local
                if local.remoteId == nil {
                    if local.due != 0 && local.due <= self.now() { continue }
                    other = list.items.first { $0.title == local.title && $0.due == local.due }
                    if other == nil {
                        let added = try await call("add", params(local.fields, from: nil))
                        other = try JSONDecoder().decode(Added.self, from: added).item
                    }
                    guard let other else { continue }
                    if !other.note.isEmpty && !local.note.isEmpty && other.note != local.note { continue }
                    guard claimed.insert(other.id).inserted else { continue }
                    linked.remoteId = other.id
                    linked.base = other.fields
                    linked.fields = other.fields
                    if linked.note.isEmpty { linked.fields.note = local.note }
                    if local.done { linked.fields.doneAt = local.doneAt }
                    try self.apply(local, linked)
                }
                guard let other else {
                    if !local.done && local.fields == local.base { try self.apply(local, nil) }
                    continue
                }
                var agreed = linked.fields
                if linked.fields == linked.base { agreed = other.fields }
                else if other.fields != linked.base && other.fields.done { agreed.doneAt = other.doneAt }
                if agreed.title != other.title || agreed.note != other.note || agreed.due != other.due || agreed.timed != other.timed || agreed.remind != other.remind {
                    var args = params(agreed, from: other.fields)
                    args["id"] = other.id
                    args["action"] = "edit"
                    _ = try await call("change", args)
                }
                if agreed.done != other.fields.done {
                    _ = try await call("change", ["id": other.id, "action": agreed.done ? "done" : "reopen"])
                }
                var result = linked
                result.fields = agreed
                result.base = agreed
                try self.apply(linked, result)
            } catch is CancellationError { return } catch { continue }
        }
        guard self.generation == epoch, !Task.isCancelled else { return }
        let fresh = remote.filter { claimed.insert($0.id).inserted }.map { Todo(fields: $0.fields, createdAt: self.now(), remoteId: $0.id, base: $0.fields) }
        try? self.save(self.rows + fresh)
    }
}
