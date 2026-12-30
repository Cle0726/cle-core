import Foundation
import Observation

/// Something Pinkie wants a yes for, wants to ask, or wants the user to know. Lives on the computer.
struct PinkieCard: Codable, Equatable, Identifiable, Sendable {
    struct Detail: Codable, Equatable, Sendable {
        var label: String
        var value: String
    }

    struct Option: Codable, Equatable, Sendable {
        var label: String
        var description: String?
    }

    enum Kind { case confirm, notice, ask }

    var id: String
    var kind: String?
    var title: String
    var body: String
    var details: [Detail]?
    /// The user may change the body before agreeing.
    var editable: Bool?
    /// Label of the agree button, e.g. "发送".
    var action: String?
    var options: [Option]?
    var multiSelect: Bool?
    var state: String?
    var session: String?
    var at: Int64? = nil

    var what: Kind {
        switch self.kind {
        case "notice": .notice
        case "ask": .ask
        default: .confirm
        }
    }
}

/// A command the computer will not run without a yes.
struct PinkieCommand: Equatable, Identifiable, Sendable {
    var id: String
    var text: String
}

typealias PinkieRequest = @Sendable (_ method: String, _ paramsJSON: String, _ timeoutSeconds: Int) async throws -> Data

func jsonText(_ value: [String: Any]) -> String {
    (try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
}

@MainActor
@Observable
final class PinkieCards {
    private(set) var waiting: [PinkieCard] = []
    private(set) var commands: [PinkieCommand] = []
    /// Pinkie finishes things without asking. Nil until the computer has said.
    private(set) var fullTrust: Bool?
    @ObservationIgnored private var trustEpoch = 0
    /// The daily morning and evening report. Nil until the computer has said.
    private(set) var briefing: Bool?
    @ObservationIgnored weak var todos: PhoneTodos?
    private let request: PinkieRequest
    @ObservationIgnored private var pushedTimetable: Timetable?
    @ObservationIgnored private var hadClasses = false
    // Answered from this phone. A list that was already on its way must not bring one back.
    @ObservationIgnored private var answered: Set<String> = []

    init(request: @escaping PinkieRequest) { self.request = request }

    func refresh() async throws {
        struct Listed: Decodable { var cards: [PinkieCard] }
        let epoch = self.trustEpoch
        let data = try await self.request("pinkie.cards.list", "{}", 20)
        let delivered = self.todos == nil ? Set<String>() : await TodoNotifications.delivered()
        guard epoch == self.trustEpoch else { return }
        let cards = try JSONDecoder().decode(Listed.self, from: data).cards.compactMap { TodoNotifications.filter($0, items: self.todos?.items ?? [], delivered: delivered) }.filter { ($0.state ?? "waiting") == "waiting" && !self.answered.contains($0.id) }
        if cards != self.waiting { self.waiting = cards }
        try await self.refreshCommands()
    }

    func refreshTrust() async throws { try await self.readTrust(nil) }

    func setFullTrust(_ on: Bool) async throws { try await self.readTrust(on) }

    // Switching computers invalidates any replies from the previous one, not its saved preference.
    private func readTrust(_ wanted: Bool?) async throws {
        self.trustEpoch += 1
        let epoch = self.trustEpoch
        let current: Bool
        do {
            if let wanted {
                current = try await self.trust("set", jsonText(["full": wanted]))
            } else {
                current = try await self.trust("status", "{}")
            }
        } catch {
            guard self.trustEpoch == epoch else { return }
            self.fullTrust = nil
            throw PinkieProblem(text: "未能确认这台电脑的访问设置，请重新读取。")
        }
        guard self.trustEpoch == epoch else { return }
        self.fullTrust = current
        if let wanted, current != wanted { throw PinkieProblem(text: "电脑没有应用这次更改，请重试。") }
    }

    @ObservationIgnored weak var localBriefing: PhoneBriefing?

    func localStatus(_ on: Bool) { self.briefing = on }

    func refreshBriefing() async throws {
        if let localBriefing { self.briefing = localBriefing.enabled; return }
        self.briefing = try await self.briefing("status", "{}")
    }

    func setBriefing(_ on: Bool) async throws {
        if let localBriefing { try localBriefing.set(on); return }
        self.briefing = try await self.briefing("set", jsonText(["enabled": on]))
    }

    /// The delivery times are the computer's: they are read and set only while it is connected.
    func briefingTimes() async throws -> DeliveryTimes {
        try await JSONDecoder().decode(DeliveryTimes.self, from: self.request("pinkie.briefing.status", "{}", 12))
    }

    /// An empty value stops that one.
    func setBriefingTime(_ slot: String, _ value: String) async throws -> DeliveryTimes {
        try await JSONDecoder().decode(DeliveryTimes.self, from: self.request("pinkie.briefing.set", jsonText([slot: value]), 12))
    }

    func runBriefing(_ slot: String) async throws {
        _ = try await self.request("pinkie.briefing.run", jsonText(["slot": slot]), 12)
    }

    func chatHistory(_ session: String) async throws -> Data {
        try await self.request("chat.history", jsonText(["sessionKey": session, "limit": 100]), 12)
    }

    private func briefing(_ method: String, _ params: String) async throws -> Bool {
        struct Reply: Decodable { var enabled: Bool }
        return try await JSONDecoder().decode(Reply.self, from: self.request("pinkie.briefing.\(method)", params, 20)).enabled
    }

    private func trust(_ method: String, _ params: String) async throws -> Bool {
        struct Reply: Decodable { var full: Bool }
        return try await JSONDecoder().decode(Reply.self, from: self.request("pinkie.trust.\(method)", params, 20)).full
    }

    func clear() {
        self.waiting = []
        self.commands = []
        self.trustEpoch += 1
        self.fullTrust = nil
        self.briefing = self.localBriefing?.enabled
        self.pushedTimetable = nil
    }

    /// Sends the phone's timetable to the computer, or null once the user clears it.
    func syncTimetable(_ timetable: Timetable) async throws {
        if timetable == self.pushedTimetable { return }
        if timetable.courses.isEmpty, !self.hadClasses { return }
        let params: String
        if timetable.courses.isEmpty {
            params = #"{"timetable":null}"#
        } else {
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.sortedKeys]
            let body = try encoder.encode(timetable)
            params = #"{"timetable":\#(String(decoding: body, as: UTF8.self))}"#
        }
        _ = try await self.request("pinkie.timetable.set", params, 20)
        self.pushedTimetable = timetable
        if !timetable.courses.isEmpty { self.hadClasses = true }
    }

    func agree(_ card: PinkieCard, body: String) async throws {
        var extra: [String: Any] = [:]
        if card.editable == true, body != card.body { extra["body"] = body }
        try await self.decide(card, "approve", extra)
    }

    func refuse(_ card: PinkieCard, note: String) async throws { try await self.decide(card, "reject", self.note(note)) }

    func seen(_ card: PinkieCard) async throws { try await self.decide(card, "seen", [:]) }

    func answer(_ card: PinkieCard, picks: [String], note: String) async throws {
        try await self.decide(card, "answer", ["picks": picks].merging(self.note(note)) { $1 })
    }

    func resolve(_ command: PinkieCommand, allow: Bool) async throws {
        _ = try await self.request("exec.approval.resolve", jsonText(["id": command.id, "decision": allow ? "allow-once" : "deny"]), 20)
        self.answered.insert(command.id)
        self.commands.removeAll { $0.id == command.id }
    }

    private func note(_ text: String) -> [String: Any] {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? [:] : ["note": text]
    }

    private func decide(_ card: PinkieCard, _ decision: String, _ extra: [String: Any]) async throws {
        _ = try await self.request("pinkie.cards.decide", jsonText(["id": card.id, "decision": decision].merging(extra) { $1 }), 20)
        self.answered.insert(card.id)
        self.waiting.removeAll { $0.id == card.id }
    }

    private func refreshCommands() async throws {
        let data = try await self.request("exec.approval.list", "{}", 20)
        let rows = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] ?? []
        let commands = rows.compactMap { row -> PinkieCommand? in
            guard let id = row["id"] as? String, !self.answered.contains(id) else { return nil }
            let request = row["request"] as? [String: Any]
            return PinkieCommand(id: id, text: (row["commandText"] ?? request?["command"]) as? String ?? "")
        }
        if commands != self.commands { self.commands = commands }
    }
}
