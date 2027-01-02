import Foundation
import Observation
import OpenClawChatUI
import OpenClawKit

struct PinkieWorkPlanItem: Codable, Equatable, Identifiable, Sendable {
    var id: String
    var text: String
    /// "pending", "in_progress" or "completed".
    var status: String

    init(id: String, text: String, status: String = "pending") {
        self.id = id
        self.text = text
        self.status = Self.normalizedStatus(status)
    }

    private enum CodingKeys: String, CodingKey { case id, text, status }

    init(from decoder: Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        let text = (try box.decodeIfPresent(String.self, forKey: .text) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let rawId = (try box.decodeIfPresent(String.self, forKey: .id) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        self.id = rawId.isEmpty ? text : rawId
        self.text = text
        self.status = Self.normalizedStatus(try box.decodeIfPresent(String.self, forKey: .status))
    }

    static func normalizedStatus(_ raw: String?) -> String {
        switch (raw ?? "").trimmingCharacters(in: .whitespacesAndNewlines) {
        case "completed": "completed"
        case "in_progress": "in_progress"
        default: "pending"
        }
    }
}

struct PinkieWorkPlan: Codable, Equatable, Sendable {
    static let defaultTitle = "工作计划"

    var title: String
    var explanation: String
    var items: [PinkieWorkPlanItem]
    var sessionKey: String?
    var runId: String?
    var updatedAt: Int64?

    init(
        title: String = PinkieWorkPlan.defaultTitle,
        explanation: String = "",
        items: [PinkieWorkPlanItem],
        sessionKey: String? = nil,
        runId: String? = nil,
        updatedAt: Int64? = nil
    ) {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        self.title = trimmed.isEmpty ? Self.defaultTitle : trimmed
        self.explanation = explanation.trimmingCharacters(in: .whitespacesAndNewlines)
        self.items = items
        self.sessionKey = sessionKey
        self.runId = runId
        self.updatedAt = updatedAt
    }

    private enum CodingKeys: String, CodingKey { case title, explanation, items, sessionKey, runId, updatedAt }

    init(from decoder: Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        let rawTitle = (try box.decodeIfPresent(String.self, forKey: .title) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        self.title = rawTitle.isEmpty ? Self.defaultTitle : rawTitle
        self.explanation = (try box.decodeIfPresent(String.self, forKey: .explanation) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let rawItems = try box.decodeIfPresent([PinkieWorkPlanItem].self, forKey: .items) ?? []
        self.items = rawItems.enumerated().compactMap { index, item in
            guard !item.text.isEmpty else { return nil }
            var fixed = item
            if fixed.id.isEmpty { fixed.id = "\(index + 1)" }
            return fixed
        }
        self.sessionKey = try box.decodeIfPresent(String.self, forKey: .sessionKey)
        self.runId = try box.decodeIfPresent(String.self, forKey: .runId)
        self.updatedAt = try box.decodeIfPresent(Int64.self, forKey: .updatedAt)
    }

    var doneCount: Int { self.items.filter { $0.status == "completed" }.count }
    var totalCount: Int { self.items.count }
    var isFinished: Bool { !self.items.isEmpty && self.doneCount == self.totalCount }
    var activeItem: PinkieWorkPlanItem? { self.items.first { $0.status == "in_progress" } }
    var progressFraction: Double { self.totalCount > 0 ? Double(self.doneCount) / Double(self.totalCount) : 0 }

    var headline: String {
        let named = self.title != Self.defaultTitle ? self.title : ""
        if self.isFinished {
            return named.isEmpty ? "\(self.totalCount) 项都完成了" : "\(named) · \(self.totalCount) 项都完成了"
        }
        return named.isEmpty ? "这次要做的 \(self.totalCount) 件事" : named
    }

    /// Parses live `plan_update` tool call arguments so the card updates without waiting for an RPC round-trip.
    static func fromToolArgs(_ raw: Any?, sessionKey: String) -> PinkieWorkPlan? {
        let dict: [String: Any]
        if let codable = raw as? [String: AnyCodable] {
            dict = codable.mapValues(\.value)
        } else if let plain = raw as? [String: Any] {
            dict = plain
        } else {
            return nil
        }
        let rawList: [Any]
        if let list = dict["items"] as? [AnyCodable] {
            rawList = list.map(\.value)
        } else if let list = dict["items"] as? [Any] {
            rawList = list
        } else {
            return nil
        }
        let items: [PinkieWorkPlanItem] = rawList.enumerated().compactMap { index, entry in
            let row: [String: Any]
            if let c = entry as? [String: AnyCodable] { row = c.mapValues(\.value) }
            else if let p = entry as? [String: Any] { row = p }
            else { return nil }
            let text = (row["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty else { return nil }
            let id = (row["id"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            return PinkieWorkPlanItem(id: id.isEmpty ? "\(index + 1)" : id, text: text, status: row["status"] as? String ?? "pending")
        }
        guard !items.isEmpty else { return nil }
        return PinkieWorkPlan(
            title: dict["title"] as? String ?? Self.defaultTitle,
            explanation: dict["explanation"] as? String ?? "",
            items: items,
            sessionKey: sessionKey
        )
    }
}

/// Fetches and tracks the active conversation's work plan (`pinkie.plan.get` + live `plan_update` tool events).
@MainActor
@Observable
final class PinkieWorkPlanStore {
    private(set) var plan: PinkieWorkPlan?
    private(set) var sessionKey = ""
    private(set) var supported = true

    @ObservationIgnored private let request: PinkieRequest
    @ObservationIgnored private var epoch = 0

    // The gateway persists one plan per room, not per request. A new task can have no plan.
    private struct Dispatch {
        let id: String
        let startedAt: Int64
        let previous: PinkieWorkPlan?
    }

    private var dispatch: Dispatch?

    func beginDirectTask(sessionKey: String, id: String, startedAt: Int64) {
        self.select(sessionKey: sessionKey)
        self.epoch += 1
        self.dispatch = Dispatch(id: id, startedAt: startedAt, previous: self.plan)
    }

    func directPlan(taskKey: String?, settledAt: Int64? = nil) -> PinkieWorkPlan? {
        guard let task = self.dispatch, let taskKey,
              taskKey == task.id || taskKey.hasPrefix(task.id + ":"),
              let plan = self.plan, plan != task.previous else { return nil }
        if let room = plan.sessionKey, Self.canonicalSessionKey(room) != self.sessionKey { return nil }
        // Foundation prints uppercase UUIDs; the gateway gets lowercase run IDs.
        // Match the same UUID even when phone and computer clocks disagree.
        if let run = plan.runId, run == task.id || (UUID(uuidString: run) != nil && run.lowercased() == task.id.lowercased()) {
            return plan
        }
        guard let stamp = plan.updatedAt, stamp >= task.startedAt else { return nil }
        if let settledAt, stamp > settledAt { return nil }
        return plan
    }

    init(request: @escaping PinkieRequest) { self.request = request }

    static func canonicalSessionKey(_ key: String) -> String {
        let trimmed = key.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed == "main" ? "agent:main:main" : trimmed
    }

    func select(sessionKey: String) {
        let canonical = Self.canonicalSessionKey(sessionKey)
        guard canonical != self.sessionKey else { return }
        self.epoch += 1
        self.sessionKey = canonical
        self.dispatch = nil
        self.plan = nil
    }

    func clear() {
        self.epoch += 1
        self.sessionKey = ""
        self.dispatch = nil
        self.plan = nil
        self.supported = true
    }

    /// Immediately projects live `plan_update` tool arguments onto the current session's card.
    func applyLiveToolCalls(_ calls: [OpenClawChatPendingToolCall], sessionKey: String) {
        let canonical = Self.canonicalSessionKey(sessionKey)
        guard !canonical.isEmpty else { return }
        if canonical != self.sessionKey { self.select(sessionKey: canonical) }
        guard let latest = calls.last(where: { $0.name == "plan_update" }),
              var parsed = PinkieWorkPlan.fromToolArgs(latest.args?.value, sessionKey: canonical)
        else { return }
        if let stamp = latest.startedAt { parsed.updatedAt = Int64(exactly: stamp.rounded(.down)) }
        self.epoch += 1 // An older in-flight snapshot must not rewind this live update.
        if parsed != self.plan {
            self.plan = parsed
        }
    }

    func refresh(sessionKey: String) async {
        let canonical = Self.canonicalSessionKey(sessionKey)
        guard !canonical.isEmpty else { return }
        if canonical != self.sessionKey { self.select(sessionKey: canonical) }
        guard self.supported else { return }
        self.epoch += 1
        let askedEpoch = self.epoch
        do {
            struct Reply: Decodable { var plan: PinkieWorkPlan? }
            let data = try await self.request("pinkie.plan.get", jsonText(["sessionKey": canonical]), 12)
            guard self.epoch == askedEpoch, self.sessionKey == canonical else { return }
            let decoded = try JSONDecoder().decode(Reply.self, from: data).plan
            if let room = decoded?.sessionKey, Self.canonicalSessionKey(room) != canonical { return }
            if let stamp = decoded?.updatedAt, let current = self.plan?.updatedAt, stamp < current { return }
            let valid = decoded?.items.isEmpty == false ? decoded : nil
            if valid != self.plan {
                self.plan = valid
            }
        } catch let problem as PinkieProblem where problem.code != nil && problem.text.lowercased().contains("unknown method") {
            guard self.epoch == askedEpoch else { return }
            self.supported = false
            self.plan = nil
        } catch {
            // Best-effort: older gateways or brief drops never break chat.
        }
    }
}
