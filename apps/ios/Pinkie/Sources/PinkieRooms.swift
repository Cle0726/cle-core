import Foundation
import Observation

/// A side chat of the one main conversation, as the computer lists it.
struct PinkieRoom: Decodable, Equatable, Identifiable, Sendable {
    let key: String
    var title = ""
    var about = ""
    /// "idle", "working", "waiting" or "failed".
    var state = "idle"
    var last = ""
    var unread = false
    var archived = false
    var createdAt: Int64 = 0
    var updatedAt: Int64 = 0

    var id: String { self.key }
    var working: Bool { self.state == "working" }
    var waiting: Bool { self.state == "waiting" }
    var failed: Bool { self.state == "failed" }

    /// The one word a row shows for what a chat is doing.
    var stateLabel: String? {
        if self.waiting { return "等你确认" }
        if self.working { return "在干活" }
        return self.failed ? "没做成" : nil
    }

    init(key: String, title: String = "") {
        self.key = key
        self.title = title
    }

    private enum CodingKeys: String, CodingKey { case key, title, about, state, last, unread, archived, createdAt, updatedAt }

    init(from decoder: Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        self.key = try box.decode(String.self, forKey: .key)
        self.title = try box.decodeIfPresent(String.self, forKey: .title) ?? ""
        self.about = try box.decodeIfPresent(String.self, forKey: .about) ?? ""
        self.state = try box.decodeIfPresent(String.self, forKey: .state) ?? "idle"
        self.last = try box.decodeIfPresent(String.self, forKey: .last) ?? ""
        self.unread = try box.decodeIfPresent(Bool.self, forKey: .unread) ?? false
        self.archived = try box.decodeIfPresent(Bool.self, forKey: .archived) ?? false
        self.createdAt = try box.decodeIfPresent(Int64.self, forKey: .createdAt) ?? 0
        self.updatedAt = try box.decodeIfPresent(Int64.self, forKey: .updatedAt) ?? 0
    }
}

/// Whether the connected computer knows side chats at all.
enum RoomSupport: Equatable, Sendable { case unknown, yes, no }

/// The longest title the computer takes.
let roomTitleMax = 24

/// The `pinkie.rooms.*` methods on the connected computer.
@MainActor
@Observable
final class PinkieRooms {
    /// Current and archived side chats; most recently busy first.
    private(set) var rooms: [PinkieRoom] = []
    private(set) var support = RoomSupport.unknown

    @ObservationIgnored private let request: PinkieRequest
    /// Changes with every computer, so a late answer from the last one is dropped.
    @ObservationIgnored private var owner = 0

    init(request: @escaping PinkieRequest) { self.request = request }

    var current: [PinkieRoom] { self.rooms.filter { !$0.archived } }
    var archived: [PinkieRoom] { self.rooms.filter(\.archived) }
    func room(_ key: String) -> PinkieRoom? { self.rooms.first { $0.key == key } }

    /// Another computer: nothing from the last one carries over.
    func reset() {
        self.owner += 1
        self.rooms = []
        self.support = .unknown
    }

    /// Asks again; an old computer without side chats is remembered as `.no` and is not an error.
    func refresh() async throws {
        let asked = self.owner
        do {
            let current = try await self.list(archived: false)
            let archived = try await self.list(archived: true)
            guard asked == self.owner else { return }
            var seen = Set<String>()
            let all = (current + archived).filter { seen.insert($0.key).inserted }.sorted { $0.updatedAt > $1.updatedAt }
            if all != self.rooms { self.rooms = all }
            self.support = .yes
        } catch let problem as PinkieProblem where problem.code != nil && problem.text.lowercased().contains("unknown method") {
            guard asked == self.owner else { return }
            self.rooms = []
            self.support = .no
        }
    }

    /// Only an explicit refusal by an older computer can fall back to the original new-chat path.
    func createForTopic(phoneMain: String) async throws -> PinkieRoom {
        let asked = self.owner
        let room: PinkieRoom
        do {
            guard let made = try await self.one("pinkie.rooms.create", ["autoTitle": true]) else {
                throw PinkieProblem(text: "没有建成，请再试一次。")
            }
            room = made
        } catch let error as PinkieProblem where error.text == "给子聊天起个名字。" {
            room = PinkieRoom(key: phoneMain + "-" + UUID().uuidString.lowercased(), title: "新对话")
        }
        guard asked == self.owner else { throw PinkieProblem(text: "电脑已经切换。") }
        self.put(room)
        return room
    }

    /// Only update the name, never unrelated state or a newer edit.
    func refreshTopic(_ key: String) async throws {
        let asked = self.owner
        guard self.room(key)?.title == "新对话" else { return }
        let current = try await self.list(archived: false)
        guard asked == self.owner, let next = current.first(where: { $0.key == key }),
              !next.title.isEmpty, next.title != "新对话",
              let index = self.rooms.firstIndex(where: { $0.key == key && $0.title == "新对话" }) else { return }
        self.rooms[index].title = next.title
    }

    /// Only a fresh answer for the visible side chat can extend the remote activity light.
    func confirmWorking(_ key: String) async throws -> Bool {
        let asked = self.owner
        guard let before = self.room(key), before.working, !before.archived else { return false }
        let current = try await self.list(archived: false)
        guard asked == self.owner, let next = current.first(where: { $0.key == key }),
              next.updatedAt >= before.updatedAt, let index = self.rooms.firstIndex(of: before) else { return false }
        if !next.working { self.rooms[index].state = next.state }
        return next.working
    }

    /// A new side chat, or the one already open under this name.
    func create(title: String, about: String = "") async throws -> PinkieRoom {
        var params: [String: Any] = ["title": String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(roomTitleMax))]
        let why = about.trimmingCharacters(in: .whitespacesAndNewlines)
        if !why.isEmpty { params["about"] = why }
        guard let room = try await self.one("pinkie.rooms.create", params) else { throw PinkieProblem(text: "没有建成，请再试一次。") }
        self.put(room)
        return room
    }

    func rename(_ key: String, to title: String) async throws {
        try await self.change(key, "rename", title: String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(roomTitleMax)))
    }

    func archive(_ key: String) async throws { try await self.change(key, "archive") }

    func restore(_ key: String) async throws { try await self.change(key, "restore") }

    /// Takes the chat off the list only; deleting the conversation itself is `PinkieChats.delete`.
    func remove(_ key: String) async throws {
        try await self.change(key, "remove")
        self.rooms.removeAll { $0.key == key }
    }

    /// The dot goes at once; the computer is told after.
    func read(_ key: String) async throws {
        guard let index = self.rooms.firstIndex(where: { $0.key == key }), self.rooms[index].unread || self.rooms[index].failed else { return }
        self.rooms[index].unread = false
        if self.rooms[index].failed { self.rooms[index].state = "idle" }
        try await self.change(key, "read")
    }

    private func change(_ key: String, _ action: String, title: String? = nil) async throws {
        var params: [String: Any] = ["key": key, "action": action]
        if let title { params["title"] = title }
        if let room = try await self.one("pinkie.rooms.change", params) { self.put(room) }
    }

    private func put(_ room: PinkieRoom) {
        self.rooms = (self.rooms.filter { $0.key != room.key } + [room]).sorted { $0.updatedAt > $1.updatedAt }
    }

    private func list(archived: Bool) async throws -> [PinkieRoom] {
        struct Listed: Decodable { var rooms: [PinkieRoom] }
        let data = try await self.request("pinkie.rooms.list", jsonText(archived ? ["archived": true] : [:]), 20)
        return try JSONDecoder().decode(Listed.self, from: data).rooms.filter { $0.archived == archived }
    }

    private func one(_ method: String, _ params: [String: Any]) async throws -> PinkieRoom? {
        struct One: Decodable { var room: PinkieRoom? }
        let data = try await self.request(method, jsonText(params), 20)
        return try JSONDecoder().decode(One.self, from: data).room
    }
}

private let roomLinkPrefix = "pinkie://room/"
private let roomMarkdownLink = try! NSRegularExpression(pattern: #"\[([^\[\]\n]*)\]\((pinkie://room/[^\s)]*)\)"#)

/// The chat a link points at, or nil for any other link.
func roomKey(of destination: String) -> String? {
    guard destination.hasPrefix(roomLinkPrefix) else { return nil }
    let rest = String(destination.dropFirst(roomLinkPrefix.count))
    let key = rest.removingPercentEncoding ?? rest
    return key.isEmpty ? nil : key
}

private func roomLinks(in text: String) -> [(range: Range<String.Index>, label: String, key: String?)] {
    guard text.contains(roomLinkPrefix) else { return [] }
    return roomMarkdownLink.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { found in
        guard let whole = Range(found.range, in: text), let label = Range(found.range(at: 1), in: text), let link = Range(found.range(at: 2), in: text) else { return nil }
        return (whole, String(text[label]), roomKey(of: String(text[link])))
    }
}

/// A link to a chat that is not on the list reads as plain words.
func plainUnknownRooms(_ text: String, rooms: [PinkieRoom]) -> String {
    var result = text
    for link in roomLinks(in: text).reversed() where !rooms.contains(where: { $0.key == link.key }) {
        result.replaceSubrange(link.range, with: link.label)
    }
    return result
}

/// "刚刚", "5 分钟", "3 小时", "昨天", then the date.
func roomTime(_ at: Int64, now: Date = .now, calendar: Calendar = .current) -> String {
    guard at > 0 else { return "" }
    let then = Date(timeIntervalSince1970: Double(at) / 1000)
    let gone = max(0, now.timeIntervalSince(then))
    if gone < 60 { return "刚刚" }
    if gone < 3600 { return "\(Int(gone / 60)) 分钟" }
    if calendar.isDate(then, inSameDayAs: now) { return "\(Int(gone / 3600)) 小时" }
    if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(then, inSameDayAs: yesterday) { return "昨天" }
    let parts = calendar.dateComponents([.month, .day], from: then)
    return "\(parts.month ?? 0)月\(parts.day ?? 0)日"
}
