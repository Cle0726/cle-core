import Foundation
import Observation

/// One isolated memory record kept on the connected computer solely for the phone.
struct PhoneMemoryRecord: Codable, Equatable, Identifiable, Sendable {
    var id: String
    var kind: String?
    var text: String
    var tags: [String]?
    var pinned: Bool?
    var updatedAt: Int64?
    var createdAt: Int64?

    var kindKey: String { self.kind ?? "fact" }
    var isPinned: Bool { self.pinned == true }
}

/// One built-in or computer-saved reusable computer operation playbook.
struct PhonePlaybook: Codable, Equatable, Identifiable, Sendable {
    var id: String
    var kind: String?
    var title: String
    var subtitle: String?
    var icon: String?
    var draft: String
    var vars: [String]?
    var runs: Int?
}

struct UsageHistory: Codable, Equatable, Sendable {
    let turns: Int?
    let calls: Int?
    let errors: Int?
    let computerTurns: Int?
    let computerCalls: Int?
}

struct TaskPart: Codable, Equatable, Sendable {
    let phase: String?
    let totalTokens: Int?
    let knownTokens: Int?

    var caption: String {
        let title = switch self.phase {
        case "phone": "手机处理"
        case "consult": "专业咨询"
        case "project": "电脑执行"
        case "retry": "重试"
        case "summary": "整理结果"
        default: "其他步骤"
        }
        let amount = self.totalTokens.map { "\($0) tokens" }
            ?? self.knownTokens.map { "已记录 \($0) tokens（部分统计）" }
            ?? "用量待补齐"
        return "\(title) · \(amount)"
    }
}

struct TaskUsage: Codable, Equatable, Sendable {
    let complete: Bool?
    let totalTokens: Int?
    let knownTokens: Int?
    let missing: Int?
    let parts: [TaskPart]?

    var caption: String {
        if self.complete == true, let total = self.totalTokens { return "\(total) tokens" }
        if let known = self.knownTokens { return "已记录 \(known) tokens（部分统计）" }
        return self.missing == 0 ? "暂无记录" : "用量待补齐"
    }
}

struct PhoneUsage: Codable, Equatable, Sendable {
    let calls: Int?
    let peak60s: Int?
    let errors: Int?
    let unfinished: Int?
    let tools: Int?
    let computer: Int?
    let reads: Int?
    let repeats: Int?
    let commands: Int?
    let batchSteps: Int?
    let batches: Int?
    let unconfirmed: Int?
    let toolErrors: Int?
    let inputTokens: Int?
    let outputTokens: Int?
    let cachedTokens: Int?
    let totalTokens: Int?
    let tokenSource: String?
    let recent: UsageHistory?
    var taskUsage: TaskUsage?
    var today: TaskUsage?
    var last7Days: TaskUsage?
}

/// Formats reported token counts without ever inventing zeros for unreported fields.
func formatTokenUsage(_ usage: PhoneUsage) -> String? {
    var details: [String] = []
    if let input = usage.inputTokens { details.append("输入 \(input)") }
    if let output = usage.outputTokens { details.append("输出 \(output)") }
    if let cached = usage.cachedTokens, cached > 0 { details.append("缓存 \(cached)") }
    if let total = usage.totalTokens {
        return details.isEmpty ? "模型报告用量 · \(total) tokens" : "模型报告用量 · \(total) tokens（\(details.joined(separator: " · "))）"
    }
    return details.isEmpty ? nil : "模型报告用量 · \(details.joined(separator: " · "))"
}

struct DesktopProfile: Codable, Equatable, Sendable {
    var displayName: String
    var callName: String
    var bio: String
    var avatar: String
    var accent: String
    var style: String
    let revision: String
    var updatedAt: Int64?
    var latestUsage: PhoneUsage?

    init(
        displayName: String,
        callName: String = "",
        bio: String = "",
        avatar: String,
        accent: String = "rose",
        style: String,
        revision: String,
        updatedAt: Int64? = nil,
        latestUsage: PhoneUsage? = nil
    ) {
        self.displayName = displayName
        self.callName = callName
        self.bio = bio
        self.avatar = avatar
        self.accent = accent
        self.style = style
        self.revision = revision
        self.updatedAt = updatedAt
        self.latestUsage = latestUsage
    }

    enum CodingKeys: String, CodingKey {
        case displayName, callName, bio, avatar, accent, style, revision, updatedAt, latestUsage
    }

    init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        self.displayName = try fields.decode(String.self, forKey: .displayName)
        self.callName = try fields.decodeIfPresent(String.self, forKey: .callName) ?? ""
        self.bio = try fields.decodeIfPresent(String.self, forKey: .bio) ?? ""
        self.avatar = try fields.decodeIfPresent(String.self, forKey: .avatar) ?? ""
        self.accent = try fields.decodeIfPresent(String.self, forKey: .accent) ?? "rose"
        self.style = try fields.decodeIfPresent(String.self, forKey: .style) ?? "auto"
        self.revision = try fields.decode(String.self, forKey: .revision)
        self.updatedAt = try fields.decodeIfPresent(Int64.self, forKey: .updatedAt)
        self.latestUsage = try fields.decodeIfPresent(PhoneUsage.self, forKey: .latestUsage)
    }
}

enum MemoryLoadState: Equatable, Sendable {
    case idle, loading, ready, unsupported, failed
}

/// Manages the phone's own isolated memory store and saved playbooks on the connected computer.
@MainActor
@Observable
final class PinkieMemory {
    private static let clearConfirm = "CLEAR_PHONE_MEMORY"

    private(set) var records: [PhoneMemoryRecord] = []
    private(set) var playbooks: [PhonePlaybook] = []
    private(set) var loadState = MemoryLoadState.idle
    @ObservationIgnored private var epoch = 0
    private let request: PinkieRequest

    var savedPlaybooks: [PhonePlaybook] {
        self.playbooks.filter { $0.kind == "saved" }
    }

    init(request: @escaping PinkieRequest) {
        self.request = request
    }

    private(set) var routing = MemoryLoadState.idle
    private static let liteMain = "agent:phone:pinkie-phone"
    private var liteReady = false

    // Consult only when starting a chat. Existing keys and drafts are never rewritten.
    func newPhoneMain(fallback: String) -> String {
        self.liteReady && self.routing == .ready ? Self.liteMain : fallback
    }

    @ObservationIgnored private var generation = 0

    private(set) var profile: DesktopProfile?
    @ObservationIgnored private var profileEpoch = 0

    func syncProfile(_ changes: DesktopProfile? = nil) async throws {
        self.profileEpoch += 1
        let ticket = self.profileEpoch
        let data: Data
        if let changes {
            guard changes.revision == self.profile?.revision else { throw CocoaError(.fileWriteUnknown) }
            var profileOnly = changes
            profileOnly.latestUsage = nil
            let params = String(decoding: try JSONEncoder().encode(profileOnly), as: UTF8.self)
            data = try await self.request("pinkie.official.profile.save", params, 20)
        } else {
            data = try await self.request("pinkie.official.profile", "{}", 15)
        }
        guard ticket == self.profileEpoch, !Task.isCancelled else { throw CancellationError() }
        self.profile = try JSONDecoder().decode(DesktopProfile.self, from: data)
    }

    /// Cloud-backed account profile sync that works even when no computer is connected, while keeping
    /// a connected computer (and its usage telemetry) in sync best-effort.
    func syncCloudProfile(
        _ changes: DesktopProfile? = nil,
        connected: Bool,
        fetchCloud: @MainActor () async throws -> DesktopProfile,
        saveCloud: @MainActor (DesktopProfile) async throws -> DesktopProfile
    ) async throws {
        self.profileEpoch += 1
        let ticket = self.profileEpoch
        let previousUsage = connected ? self.profile?.latestUsage : nil
        var result: DesktopProfile
        if let changes {
            if let current = self.profile, !current.revision.isEmpty, changes.revision != current.revision {
                throw PinkieProblem(text: "资料已在其他设备上更新，请刷新后再保存。")
            }
            var clean = changes
            clean.latestUsage = nil
            result = try await saveCloud(clean)
            if connected {
                var push = result
                push.latestUsage = nil
                struct ForceSave: Encodable {
                    var displayName: String
                    var callName: String
                    var bio: String
                    var avatar: String
                    var accent: String
                    var style: String
                    var revision: String
                    var force: Bool
                }
                if let encoded = try? JSONEncoder().encode(ForceSave(
                    displayName: push.displayName,
                    callName: push.callName,
                    bio: push.bio,
                    avatar: push.avatar,
                    accent: push.accent,
                    style: push.style,
                    revision: push.revision,
                    force: true
                )) {
                    let params = String(decoding: encoded, as: UTF8.self)
                    _ = try? await self.request("pinkie.official.profile.save", params, 15)
                }
            }
            result.latestUsage = previousUsage
        } else {
            let cloud = try? await fetchCloud()
            let desktop: DesktopProfile? = connected
                ? (try? await self.request("pinkie.official.profile", "{}", 15))
                    .flatMap { try? JSONDecoder().decode(DesktopProfile.self, from: $0) }
                : nil
            if let cloud {
                result = cloud
                if let desktop {
                    if (desktop.updatedAt ?? 0) > (cloud.updatedAt ?? 0) {
                        result = desktop
                    }
                    result.latestUsage = desktop.latestUsage
                }
            } else if let desktop {
                result = desktop
            } else {
                result = try await fetchCloud()
            }
        }
        guard ticket == self.profileEpoch, !Task.isCancelled else { throw CancellationError() }
        self.profile = result
    }

    func checkRouting() async {
        struct Summary: Decodable {
            let routing: String?
            let liteSession: String?
        }
        self.generation += 1
        let host = self.generation
        self.liteReady = false
        self.routing = .loading
        do {
            let data = try await self.request("pinkie.phone.memory.list", jsonText(["summaryOnly": true]), 10)
            guard host == self.generation else { return }
            let reply = try JSONDecoder().decode(Summary.self, from: data)
            self.routing = reply.routing == "pinkie-phone" ? .ready : .unsupported
            self.liteReady = self.routing == .ready && reply.liteSession == Self.liteMain
        } catch {
            guard host == self.generation else { return }
            self.routing = Self.isUnsupported(error.localizedDescription) ? .unsupported : .failed
        }
    }

    /// Clears computer-scoped data when the desktop link drops, preserving the account's cloud profile.
    func clearComputer() {
        self.generation += 1
        self.profile?.latestUsage = nil
        self.liteReady = false
        self.routing = .idle
        self.epoch += 1
        self.records = []
        self.playbooks = []
        self.loadState = .idle
    }

    func clear() {
        self.clearComputer()
        self.profileEpoch += 1
        self.profile = nil
    }

    func refresh(query: String = "") async throws {
        struct Listed: Decodable { var records: [PhoneMemoryRecord]? }
        self.epoch += 1
        let current = self.epoch
        self.loadState = .loading
        let clean = query.trimmingCharacters(in: .whitespacesAndNewlines)
        var params: [String: Any] = ["limit": 200]
        if !clean.isEmpty { params["query"] = clean }
        let rows: [PhoneMemoryRecord]
        do {
            let data = try await self.request("pinkie.phone.memory.list", jsonText(params), 20)
            rows = try JSONDecoder().decode(Listed.self, from: data).records ?? []
        } catch is CancellationError {
            throw CancellationError()
        } catch let problem as PinkieProblem {
            guard self.epoch == current else { return }
            if Self.isUnsupported(problem.text) {
                self.loadState = .unsupported
                throw PinkieProblem(text: "这台电脑还没有升级独立手机记忆功能，升级电脑端后即可使用。")
            }
            self.loadState = .failed
            throw problem
        } catch {
            guard self.epoch == current else { return }
            self.loadState = .failed
            throw PinkieProblem(text: "未能读取手机记忆，请重试。")
        }
        guard self.epoch == current else { return }
        self.records = Self.sort(rows)
        self.loadState = .ready
    }

    @discardableResult
    func save(text: String, kind: String = "fact", pinned: Bool = false, id: String? = nil) async throws -> PhoneMemoryRecord {
        struct Saved: Decodable { var record: PhoneMemoryRecord }
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { throw PinkieProblem(text: "记忆内容不能为空。") }
        let current = self.epoch
        var params: [String: Any] = ["text": clean, "kind": kind, "pinned": pinned]
        if let id, !id.isEmpty { params["id"] = id }
        let saved: PhoneMemoryRecord
        do {
            let data = try await self.request("pinkie.phone.memory.remember", jsonText(params), 20)
            saved = try JSONDecoder().decode(Saved.self, from: data).record
        } catch is CancellationError {
            throw CancellationError()
        } catch let problem as PinkieProblem {
            if Self.isUnsupported(problem.text) {
                throw PinkieProblem(text: "这台电脑还没有升级独立手机记忆功能，升级电脑端后即可使用。")
            }
            throw problem
        } catch {
            throw PinkieProblem(text: "没有保存这条手机记忆，请重试。")
        }
        guard self.epoch == current else { return saved }
        var next = self.records.filter { $0.id != saved.id }
        next.append(saved)
        self.records = Self.sort(next)
        self.loadState = .ready
        return saved
    }

    func forget(id: String) async throws {
        let current = self.epoch
        _ = try await self.request("pinkie.phone.memory.forget", jsonText(["id": id]), 20)
        guard self.epoch == current else { return }
        self.records.removeAll { $0.id == id }
    }

    func clearAll() async throws {
        let current = self.epoch
        _ = try await self.request("pinkie.phone.memory.clear", jsonText(["confirm": Self.clearConfirm]), 20)
        guard self.epoch == current else { return }
        self.records = []
        self.loadState = .ready
    }

    func refreshPlaybooks() async {
        struct Listed: Decodable { var playbooks: [PhonePlaybook]? }
        let current = self.epoch
        guard let data = try? await self.request("pinkie.phone.playbooks.list", "{}", 20),
              let rows = try? JSONDecoder().decode(Listed.self, from: data).playbooks
        else { return }
        guard self.epoch == current else { return }
        self.playbooks = rows
    }

    private static func sort(_ rows: [PhoneMemoryRecord]) -> [PhoneMemoryRecord] {
        rows.sorted { lhs, rhs in
            if lhs.isPinned != rhs.isPinned { return lhs.isPinned }
            return (lhs.updatedAt ?? 0) > (rhs.updatedAt ?? 0)
        }
    }

    private static func isUnsupported(_ message: String) -> Bool {
        let lower = message.lowercased()
        return lower.contains("unknown method") || lower.contains("not found") || lower.contains("unsupported")
    }
}
