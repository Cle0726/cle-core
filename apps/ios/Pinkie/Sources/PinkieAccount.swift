import Foundation

/// A failure whose message is already written for the user.
struct PinkieProblem: LocalizedError, Equatable {
    var text: String
    var signedOut = false
    /// The service's own name for a refusal, such as EMAIL_TAKEN.
    var code: String?
    var errorDescription: String? { self.text }

    /// The words are what the user meets; the service's name for them does not make two problems differ.
    static func == (a: PinkieProblem, b: PinkieProblem) -> Bool { a.text == b.text && a.signedOut == b.signedOut }

    static let incomplete = PinkieProblem(text: "官方服务返回的内容不完整，请稍后再试。")
    static let unavailable = PinkieProblem(text: "官方服务暂时不可用，请稍后再试。")
    static let signInFirst = PinkieProblem(text: "请先登录。", signedOut: true)
    static let offline = PinkieProblem(text: "没有连上电脑，请确认电脑开着，Pinkie 正在运行。")
    static let hostIdentityChanged = PinkieProblem(
        text: "这台电脑的安全身份已变更（如重装或更换了电脑端），请点「重新信任并连接」。",
        code: "E2E_IDENTITY_MISMATCH")
}

/// One turn sent to the official model directly from the phone.
struct DirectChatTurn: Codable, Hashable, Sendable {
    var role: String
    var content: String
}

/// What this phone keeps after signing in. Never holds the account password or the account's own token.
struct PinkieSession: Codable, Equatable, Sendable {
    var username: String
    var deviceId: String
    /// Reaches the link service as this phone only; revoked when the phone is removed.
    var linkToken: String
    /// Model key issued to this phone only.
    var modelKey: String
}

struct PinkieDevice: Codable, Equatable, Identifiable, Sendable {
    var id: String
    var name: String
    var platform: String
    /// Only computers report whether they are online.
    var online: Bool?
}

struct PinkieEvent: Codable, Equatable, Sendable {
    var seq: Int64
    var kind: String
    var title: String
    var body: String?
    var session: String?
    var hostID: String? = nil
    var createdAt: Int64? = nil

    enum CodingKeys: String, CodingKey {
        case seq, kind, title, body, session
        case hostID = "host_id"
        case createdAt = "created_at"
    }
}

/// One membership tier as the service describes it.
struct PinkiePlan: Codable, Equatable, Identifiable, Sendable {
    var id: String
    var name: String
    var times: Int
    var models: [String]
}

struct PinkieGift: Codable, Equatable, Identifiable, Sendable {
    var id: String
    var title: String
    var message: String
    var sender: String
    var createdAt: Int64
    var seenAt: Int64?
    var dismissedAt: Int64?
    var pending: Bool?
    var unread: Bool { self.seenAt == nil && self.dismissedAt == nil }

    enum CodingKeys: String, CodingKey {
        case id, title, message, sender, pending
        case createdAt = "created_at", seenAt = "seen_at", dismissedAt = "dismissed_at"
    }
}

struct PinkieGiftAck: Decodable, Sendable {
    let id: String
    let first: Bool?
    let seenAt: Int64
    let dismissedAt: Int64?

    enum CodingKeys: String, CodingKey {
        case id, first, seenAt = "seen_at", dismissedAt = "dismissed_at"
    }
}

struct PinkiePaymentMethod: Codable, Equatable, Sendable {
    let name: String
    let qr: String

    private enum CodingKeys: String, CodingKey { case name, qr }

    init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        let name = try fields.decode(String.self, forKey: .name).trimmingCharacters(in: .whitespacesAndNewlines)
        let qr = try fields.decode(String.self, forKey: .qr)
        guard !name.isEmpty, qr.utf8.count <= 500_000,
              qr.range(of: #"\Adata:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}\z"#, options: .regularExpression) != nil
        else { throw DecodingError.dataCorruptedError(forKey: .qr, in: fields, debugDescription: "Invalid payment method") }
        self.name = String(name.prefix(20))
        self.qr = qr
    }
}

/// The account's tier and this week's use of it. Tiers are opened with codes, never bought here.
struct PinkieMembership: Codable, Equatable, Sendable {
    var plan: String
    var name: String
    var usedPercent: Int
    var resetsAt: Int64?
    var expiresAt: Int64?
    var plans: [PinkiePlan]
    var resetApplied: Bool?
    var gifts: [PinkieGift]?
    var payment: [PinkiePaymentMethod] = []
    var giftId: String?
    var redeemedKind: String?

    enum CodingKeys: String, CodingKey {
        case plan, name, plans, gifts, payment, resetApplied = "reset_applied"
        case giftId = "gift_id", redeemedKind = "redeemed_kind"
        case usedPercent = "used_percent", resetsAt = "resets_at", expiresAt = "expires_at"
    }
}

extension PinkieMembership {
    init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        self.plan = try fields.decode(String.self, forKey: .plan)
        self.name = try fields.decode(String.self, forKey: .name)
        self.usedPercent = try fields.decode(Int.self, forKey: .usedPercent)
        self.resetsAt = try fields.decodeIfPresent(Int64.self, forKey: .resetsAt)
        self.expiresAt = try fields.decodeIfPresent(Int64.self, forKey: .expiresAt)
        self.plans = try fields.decode([PinkiePlan].self, forKey: .plans)
        self.resetApplied = try fields.decodeIfPresent(Bool.self, forKey: .resetApplied)
        self.gifts = try fields.decodeIfPresent([PinkieGift].self, forKey: .gifts)
        self.giftId = try fields.decodeIfPresent(String.self, forKey: .giftId)
        self.redeemedKind = try fields.decodeIfPresent(String.self, forKey: .redeemedKind)
        // Decode entries independently: a malformed or legacy payment must not hide valid neighbours.
        if var items = try? fields.nestedUnkeyedContainer(forKey: .payment) {
            while !items.isAtEnd, self.payment.count < 4 {
                guard let entry = try? items.superDecoder() else { break }
                if let method = try? PinkiePaymentMethod(from: entry) { self.payment.append(method) }
            }
        }
    }
}

struct PinkieCodePreview: Decodable, Equatable, Sendable {
    enum Kind: String, Decodable, Sendable {
        case membership
        case weeklyReset = "weekly_reset"
    }

    var kind: Kind
    var planName: String
    var usedPercent: Int
    var alreadyFull: Bool
    var pending: Bool?

    enum CodingKeys: String, CodingKey {
        case kind, pending
        case planName = "plan_name", usedPercent = "used_percent", alreadyFull = "already_full"
    }
}

/// Account service (sign-in) and link service (devices, reminders, membership), which share one host.
struct PinkieAccountAPI: Sendable {
    static let tokenHeader = "X-Pinkie-Link"
    static let computerHeader = "X-Pinkie-Host"

    /// Strictly lightweight-only multi-provider chain for standalone phone chat & fallback (never heavy/paid flagships).
    static let phoneLightModels: [String] = [
        "hy4-flash",
        "deepseek-v4-flash",
        "qwen3.7-flash",
        "gemini-3-flash-preview",
        "flash",
        "@cf/zai-org/glm-4.7-flash",
        "qwen3.8-flash",
        "deepseek-flash",
        "glm-5.3-flash",
        "minimax-m3.1-flash",
        "minimax-m3",
        "deepseek-v4.1-flash",
        "glm-4.5-flash",
        "auto-fast",
        "spark-x2.6",
    ]

    private static let streamTimeout: TimeInterval = 45
    private static let primaryNetworkRetries = 1
    private static let maxConsecutiveNetworkDrops = 4
    private static let modelCacheTTL: TimeInterval = 600
    private static let nonChatModelTokens: [String] = [
        "embedding", "rerank", "whisper", "tts", "dall-e", "imagen", "flux",
        "veo", "sora", "kling", "video", "image", "audio", "speech",
        "transcribe", "moderation", "midjourney", "seedream", "seedance",
        "wanx", "vidu", "cogview", "jimeng", "recraft", "ideogram", "sdxl",
    ]
    private static let lightModelTokens: [String] = [
        "flash", "mini", "fast", "lite", "nano", "haiku", "turbo", "air", "spark",
    ]

    let base: URL
    private let session: URLSession
    private let retryDelayNs: UInt64
    private let modelCache = UpstreamModelCache()

    private static func defaultSession() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 35
        config.timeoutIntervalForResource = 180
        return URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
    }

    init(
        base: URL = PinkieAccountAPI.configuredBase,
        session: URLSession? = nil,
        retryDelayNs: UInt64 = 600_000_000
    ) {
        self.base = base
        self.session = session ?? Self.defaultSession()
        self.retryDelayNs = retryDelayNs
    }

    static var configuredBase: URL {
        let text = Bundle.main.object(forInfoDictionaryKey: "PinkieBaseURL") as? String
        return text.flatMap(URL.init(string:)) ?? URL(string: "https://api.cle0726.cv")!
    }

    /// Where the phone reaches a computer: the same host, upgraded to a socket.
    var socketURL: URL {
        var parts = URLComponents(url: self.base, resolvingAgainstBaseURL: false)!
        parts.scheme = parts.scheme == "http" ? "ws" : "wss"
        parts.path = "/"
        return parts.url!
    }

    static func headers(_ session: PinkieSession, computer: String? = nil) -> [String: String] {
        var headers = [self.tokenHeader: session.linkToken]
        headers[self.computerHeader] = computer
        return headers
    }

    /// Exchanges the password for credentials that belong to this phone alone, then drops the account session.
    func signIn(username: String, password: String, deviceName: String, version: String) async throws -> PinkieSession {
        let name = username.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, !password.isEmpty else { throw PinkieProblem(text: "请填写账号和密码。") }
        struct Login: Decodable {
            struct Account: Decodable {
                var access_token: String?
                var require_2fa: Bool?
                var user: User?
            }

            struct User: Decodable {
                var id: Int
                var username: String?
            }

            var success: Bool?
            var data: Account?
        }
        let (status, body) = try await self.call("/api/user/login", body: ["username": name, "password": password])
        if status == 429 { throw PinkieProblem(text: "尝试太频繁，请稍后再试。") }
        if status >= 500 { throw PinkieProblem.unavailable }
        let login = try? JSONDecoder().decode(Login.self, from: body)
        guard login?.success == true else { throw PinkieProblem(text: "账号或密码不对，或者账号已停用。") }
        if login?.data?.require_2fa == true { throw PinkieProblem(text: "这个账号开了两步验证，暂时不能在手机上登录。") }
        guard let token = login?.data?.access_token, let user = login?.data?.user else { throw PinkieProblem.incomplete }
        let account = ["Authorization": "Bearer \(token)", "New-Api-User": String(user.id)]
        struct Registered: Decodable {
            var device: PinkieDevice
            var key: String
            var link_token: String
        }
        let made: Result<Registered, any Error>
        do {
            made = try await .success(self.read(Registered.self, "/pinkie/v1/devices", headers: account, body: ["name": deviceName, "platform": "ios", "version": version]))
        } catch {
            made = .failure(error)
        }
        _ = try? await self.call("/api/user/auth/logout", headers: account, body: [:])
        let phone = try made.get()
        return PinkieSession(username: user.username ?? name, deviceId: phone.device.id, linkToken: phone.link_token, modelKey: phone.key)
    }

    func computers(_ session: PinkieSession) async throws -> [PinkieDevice] {
        struct Devices: Decodable { var devices: [PinkieDevice] }
        return try await self.read(Devices.self, "/pinkie/v1/devices", headers: Self.headers(session)).devices.filter { $0.online != nil }
    }

    func events(_ session: PinkieSession, after: Int64) async throws -> [PinkieEvent] {
        struct Events: Decodable { var events: [PinkieEvent] }
        return try await self.read(Events.self, "/pinkie/v1/events", query: [URLQueryItem(name: "after", value: String(after))], headers: Self.headers(session)).events
    }

    func membership(_ session: PinkieSession) async throws -> PinkieMembership {
        try await self.read(PinkieMembership.self, "/pinkie/v1/membership", headers: Self.headers(session))
    }

    func profile(_ session: PinkieSession) async throws -> DesktopProfile {
        try await self.read(DesktopProfile.self, "/pinkie/v1/profile", headers: Self.headers(session))
    }

    func saveProfile(_ session: PinkieSession, _ profile: DesktopProfile, force: Bool = false) async throws -> DesktopProfile {
        struct Payload: Encodable {
            var displayName: String
            var callName: String
            var bio: String
            var avatar: String
            var accent: String
            var style: String
            var revision: String?
            var force: Bool?
        }
        let body = try JSONEncoder().encode(Payload(
            displayName: profile.displayName,
            callName: profile.callName,
            bio: profile.bio,
            avatar: profile.avatar,
            accent: profile.accent,
            style: profile.style,
            revision: profile.revision.isEmpty ? nil : profile.revision,
            force: force ? true : nil))
        let (status, data) = try await self.callData("/pinkie/v1/profile", method: "PUT", headers: Self.headers(session), rawBody: body, timeout: 35)
        return try self.decode(DesktopProfile.self, status: status, data: data)
    }

    private func giftRequest<T: Decodable>(_ session: PinkieSession, id: String, route: String, body: [String: String]) async throws -> T {
        guard id.range(of: "^[a-zA-Z0-9_-]{1,80}$", options: .regularExpression) != nil else {
            throw PinkieProblem(text: "重置卡编号无效。")
        }
        let (status, data) = try await self.call(
            "/pinkie/v1/membership/gifts/\(id)/\(route)", headers: Self.headers(session), body: body, timeout: 45)
        if status == 404, (try? JSONDecoder().decode(ServiceFailure.self, from: data))?.error?.code != "GIFT_UNAVAILABLE" {
            throw PinkieProblem(text: "当前会员服务还不支持赠卡，请稍后再试。")
        }
        return try self.decode(T.self, status: status, data: data)
    }

    func ackGift(_ session: PinkieSession, id: String, dismiss: Bool = false) async throws -> PinkieGiftAck {
        try await self.giftRequest(session, id: id, route: "ack", body: ["action": dismiss ? "dismiss" : "seen"])
    }

    func useGift(_ session: PinkieSession, id: String) async throws -> PinkieMembership {
        let member: PinkieMembership = try await self.giftRequest(session, id: id, route: "use", body: [:])
        guard member.giftId == id, member.resetApplied == true, member.redeemedKind == "weekly_reset", member.usedPercent == 0 else {
            throw PinkieProblem(text: "重置结果待核实，请稍后在卡包中查看。")
        }
        return member
    }

    /// Only a missing route means the old service. BAD_CODE also uses 404, and pre-preview cloud-link
    /// servers fall through to Bearer auth (401 UNAUTHORIZED "请先登录。") on unknown routes with X-Pinkie-Link.
    func previewCode(_ session: PinkieSession, code: String) async throws -> PinkieCodePreview? {
        let (status, data) = try await self.call(
            "/pinkie/v1/membership/code/preview", headers: Self.headers(session), body: ["code": code])
        if status == 404 {
            let detail = (try? JSONDecoder().decode(ServiceFailure.self, from: data))?.error
            if detail == nil || detail?.code == "NOT_FOUND" { return nil }
        }
        if status == 401 {
            let detail = (try? JSONDecoder().decode(ServiceFailure.self, from: data))?.error
            if detail?.code == "UNAUTHORIZED", detail?.message == "请先登录。" { return nil }
        }
        return try self.decode(PinkieCodePreview.self, status: status, data: data)
    }

    /// Redeems either kind of code via the original endpoint.
    func redeem(_ session: PinkieSession, code: String) async throws -> PinkieMembership {
        // Opening a tier asks the account service several times; a short limit would report a failure that did not happen.
        try await self.read(PinkieMembership.self, "/pinkie/v1/membership/redeem", headers: Self.headers(session), body: ["code": code], timeout: 45)
    }

    /// The model answers as a stream only; the pieces are put together here.
    func ask(_ session: PinkieSession, system: String, user: String) async throws -> String {
        try await self.chatStream(
            session,
            messages: [
                DirectChatTurn(role: "system", content: system),
                DirectChatTurn(role: "user", content: user),
            ],
            temperature: 0,
            onDelta: { _ in })
    }

    private enum StreamOutcome {
        case ok(String)
        case retryableHTTP(PinkieProblem)
        case networkDrop(PinkieProblem)
        case emptyReply
    }

    /// Ranks live upstream `/v1/models` IDs for phone automation & chat: filters out media/utility models,
    /// prioritizes live lightweight models first, then falls back to any remaining live chat models on the user's quota.
    static func rankUpstreamModels(_ discovered: [String], preferred: [String] = PinkieAccountAPI.phoneLightModels) -> [String] {
        var unique: [String] = []
        var seen: Set<String> = []
        for raw in discovered {
            let id = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !id.isEmpty, seen.insert(id).inserted else { continue }
            let lower = id.lowercased()
            if Self.nonChatModelTokens.contains(where: { lower.contains($0) }) { continue }
            unique.append(id)
        }
        guard !unique.isEmpty else { return preferred }
        let liveSet = Set(unique)
        var ordered: [String] = []
        var used: Set<String> = []
        for model in preferred where liveSet.contains(model) && used.insert(model).inserted {
            ordered.append(model)
        }
        for model in unique where Self.lightModelTokens.contains(where: { model.lowercased().contains($0) }) && used.insert(model).inserted {
            ordered.append(model)
        }
        for model in unique where used.insert(model).inserted {
            ordered.append(model)
        }
        return ordered
    }

    /// Queries the upstream `/v1/models` catalog using the user's own official model key (billed to their account quota).
    func discoverUpstreamModels(_ session: PinkieSession, force: Bool = false) async -> [String] {
        let keyTag = String(session.modelKey.prefix(12))
        if !force, let cached = self.modelCache.get(keyTag: keyTag, ttl: Self.modelCacheTTL) {
            return cached
        }
        struct ModelsReply: Decodable {
            struct Entry: Decodable { var id: String }
            var data: [Entry]?
        }
        let headers = ["Authorization": "Bearer \(session.modelKey)"]
        guard let (status, data) = try? await self.call("/v1/models", method: "GET", headers: headers, timeout: 10),
              (200..<300).contains(status),
              let reply = try? JSONDecoder().decode(ModelsReply.self, from: data) else {
            return []
        }
        let ids = (reply.data ?? []).map(\.id)
        if !ids.isEmpty { self.modelCache.set(keyTag: keyTag, models: ids) }
        return ids
    }

    /// Multi-turn streaming chat with the official phone model chain, dynamically falling back to live upstream `/v1/models`.
    func chatStream(
        _ session: PinkieSession,
        messages: [DirectChatTurn],
        temperature: Double? = nil,
        onDelta: @Sendable (String) async -> Void
    ) async throws -> String {
        var lastError: PinkieProblem?
        var consecutiveNetworkDrops = 0
        let keyTag = String(session.modelKey.prefix(12))
        let cached = self.modelCache.get(keyTag: keyTag, ttl: Self.modelCacheTTL) ?? []
        let hadCached = !cached.isEmpty
        var queue = hadCached ? Self.rankUpstreamModels(cached) : Self.phoneLightModels
        var discoveredOnce = false
        var tried: Set<String> = []
        var index = 0

        while index < queue.count {
            let model = queue[index]
            index += 1
            guard tried.insert(model).inserted else { continue }
            let maxModelTries = index == 1 ? 1 + Self.primaryNetworkRetries : 1
            var modelTry = 0
            while modelTry < maxModelTries {
                modelTry += 1
                let outcome = try await self.streamOnce(
                    session,
                    model: model,
                    messages: messages,
                    temperature: temperature,
                    onDelta: onDelta)
                switch outcome {
                case let .ok(text):
                    return text
                case let .retryableHTTP(problem):
                    consecutiveNetworkDrops = 0
                    lastError = problem
                    modelTry = maxModelTries
                case .emptyReply:
                    consecutiveNetworkDrops = 0
                    lastError = PinkieProblem(text: "模型暂时没有回答。")
                    modelTry = maxModelTries
                case let .networkDrop(problem):
                    consecutiveNetworkDrops += 1
                    lastError = problem
                    if consecutiveNetworkDrops >= Self.maxConsecutiveNetworkDrops {
                        throw problem
                    }
                    let backoff = self.retryDelayNs * UInt64(consecutiveNetworkDrops)
                    if backoff > 0 {
                        try await Task.sleep(nanoseconds: backoff)
                    }
                }
            }
            if index == queue.count, !discoveredOnce, consecutiveNetworkDrops == 0 {
                discoveredOnce = true
                let live = await self.discoverUpstreamModels(session, force: hadCached)
                let ranked = Self.rankUpstreamModels(live)
                for extra in ranked where !tried.contains(extra) && !queue.contains(extra) {
                    queue.append(extra)
                }
            }
        }
        throw lastError ?? PinkieProblem(text: "模型暂时没有回答。")
    }

    private func streamOnce(
        _ session: PinkieSession,
        model: String,
        messages: [DirectChatTurn],
        temperature: Double?,
        onDelta: @Sendable (String) async -> Void
    ) async throws -> StreamOutcome {
        struct Question: Encodable {
            var model: String
            var stream = true
            var temperature: Double?
            var messages: [DirectChatTurn]
        }
        struct Piece: Decodable {
            struct Choice: Decodable {
                struct Delta: Decodable { var content: String? }
                var delta: Delta?
            }

            var choices: [Choice]?
        }
        struct ErrorEnvelope: Decodable {
            struct Detail: Decodable {
                var code: String?
                var message: String?
            }

            var error: Detail?
        }
        var request = URLRequest(url: self.base.appending(path: "v1/chat/completions"), timeoutInterval: Self.streamTimeout)
        request.httpMethod = "POST"
        request.setValue("Bearer \(session.modelKey)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(Question(model: model, temperature: temperature, messages: messages))
        let bytes: URLSession.AsyncBytes
        let response: URLResponse
        do {
            (bytes, response) = try await self.session.bytes(for: request)
        } catch {
            try Task.checkCancellation()
            return .networkDrop(PinkieProblem(text: "连不上官方服务，请检查网络后再试。"))
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 413 { throw PinkieProblem(text: "发送内容过长，请缩短消息或开启新对话。") }
        if status != 200 {
            var data = Data()
            do {
                for try await byte in bytes {
                    data.append(byte)
                    if data.count >= 16_384 { break }
                }
            } catch {
                try Task.checkCancellation()
            }
            let detail = (try? JSONDecoder().decode(ErrorEnvelope.self, from: data))?.error
            let fallback: String = switch status {
            case 401: "登录状态已失效，请重新登录。"
            case 429: "请求太频繁或本周额度已用完，请稍后再试。"
            default: "模型暂时没有回答。"
            }
            let rawMessage = detail?.message?.trimmingCharacters(in: .whitespacesAndNewlines)
            let message = rawMessage.flatMap { $0.isEmpty ? nil : $0 } ?? fallback
            let problem = PinkieProblem(text: message, signedOut: status == 401, code: detail?.code)
            if status == 401 || Self.isUserQuotaError(status: status, code: detail?.code, message: message) {
                throw problem
            }
            return .retryableHTTP(problem)
        }
        var answer = ""
        var finished = false
        do {
            for try await line in bytes.lines {
                try Task.checkCancellation()
                guard line.hasPrefix("data:") else { continue }
                let payload = line.dropFirst(5).trimmingCharacters(in: .whitespaces)
                if payload == "[DONE]" { finished = true; break }
                guard !payload.isEmpty else { continue }
                if let chunk = (try? JSONDecoder().decode(Piece.self, from: Data(payload.utf8)))?.choices?.first?.delta?.content, !chunk.isEmpty {
                    answer += chunk
                    await onDelta(chunk)
                }
            }
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            try Task.checkCancellation()
            if answer.isEmpty { return .networkDrop(PinkieProblem(text: "连不上官方服务，请检查网络后再试。")) }
        }
        if !finished && (answer.contains("<todo") || answer.contains("<remember")) { throw PinkieProblem(text: "回复中断，没记上。") }
        return answer.isEmpty ? .emptyReply : .ok(answer)
    }

    private static func isUserQuotaError(status: Int, code: String?, message: String) -> Bool {
        if status == 402 { return true }
        let lowerCode = (code ?? "").lowercased()
        if lowerCode == "insufficient_quota" || lowerCode == "insufficient_user_quota" { return true }
        let lowerMsg = message.lowercased()
        return message.contains("用户额度")
            || message.contains("余额不足")
            || message.contains("本周额度已用完")
            || lowerMsg.contains("insufficient_user_quota")
    }

    /// Removes this phone from the account. A missed call can be cleaned up from the computer.
    func signOut(_ session: PinkieSession) async {
        _ = try? await self.call("/pinkie/v1/self", method: "DELETE", headers: Self.headers(session))
    }

    /// Asks the user's own computer for one-time access over an end-to-end encrypted tunnel.
    func join(_ session: PinkieSession, computer: String, pinnedIdPk: String? = nil, onPin: @escaping @Sendable (String) -> Void = { _ in }) async throws -> String {
        var request = URLRequest(url: self.socketURL, timeoutInterval: 30)
        for (name, value) in Self.headers(session, computer: computer) { request.setValue(value, forHTTPHeaderField: name) }
        let raw = self.session.webSocketTask(with: request)
        let socket = PinkieE2EWebSocketTask(raw: raw, pinnedIdPk: pinnedIdPk, onPin: onPin)
        socket.resume()
        let deadline = Task {
            try await Task.sleep(for: .seconds(30))
            socket.cancel(with: .goingAway, reason: nil)
        }
        defer {
            deadline.cancel()
            socket.cancel(with: .normalClosure, reason: nil)
        }
        struct Answer: Decodable {
            var type: String
            var bootstrapToken: String?
        }
        do {
            try await socket.send(.string(#"{"type":"pinkie.join"}"#))
            while true {
                // The gateway behind the computer greets first; only the answer to the join counts.
                guard case let .string(text) = try await socket.receive() else { continue }
                guard let answer = try? JSONDecoder().decode(Answer.self, from: Data(text.utf8)), answer.type == "pinkie.join" else { continue }
                if let token = answer.bootstrapToken, !token.isEmpty { return token }
                throw PinkieProblem.offline
            }
        } catch let e2e as PinkieE2EError where e2e == .identityMismatch {
            throw PinkieProblem.hostIdentityChanged
        } catch let problem as PinkieProblem {
            throw problem
        } catch {
            try Task.checkCancellation()
            throw PinkieProblem.offline
        }
    }

    private struct Waiting: Decodable { var wait: Int? }

    /// Only an explicit answer opens or closes registration. An unknown state can be retried.
    func signupOpen() async -> Bool? {
        struct Door: Decodable { var open: Bool? }
        return (try? await self.read(Door.self, "/pinkie/v1/signup", headers: [:]))?.open
    }

    /// Mails a sign-up code; returns the seconds to wait before another can be asked for.
    func signupCode(email: String, invite: String) async throws -> Int {
        let body = ["email": email.trimmingCharacters(in: .whitespaces), "invite": invite.trimmingCharacters(in: .whitespaces)]
        return try await self.read(Waiting.self, "/pinkie/v1/signup/code", headers: [:], body: body).wait ?? 60
    }

    func signup(email: String, code: String, password: String, name: String, invite: String) async throws {
        struct Made: Decodable { var ok: Bool? }
        let body = ["email": email, "code": code, "password": password, "name": name.trimmingCharacters(in: .whitespaces), "invite": invite.trimmingCharacters(in: .whitespaces)]
        _ = try await self.read(Made.self, "/pinkie/v1/signup", headers: [:], body: body)
    }

    /// Mails a link that changes the password in the browser; answers the same whether the address is known or not.
    func passwordCode(email: String) async throws {
        _ = try await self.read(Waiting.self, "/pinkie/v1/password/code", headers: [:], body: ["email": email.trimmingCharacters(in: .whitespaces)])
    }

    private func read<T: Decodable>(_: T.Type, _ path: String, query: [URLQueryItem] = [], headers: [String: String], body: [String: String]? = nil, timeout: TimeInterval = 35) async throws -> T {
        let (status, data) = try await self.call(path, query: query, headers: headers, body: body, timeout: timeout)
        return try self.decode(T.self, status: status, data: data)
    }

    private func decode<T: Decodable>(_: T.Type, status: Int, data: Data) throws -> T {
        guard (200..<300).contains(status) else {
            let error = (try? JSONDecoder().decode(ServiceFailure.self, from: data))?.error
            throw PinkieProblem(text: error?.message ?? PinkieProblem.unavailable.text, signedOut: status == 401, code: error?.code)
        }
        guard let value = try? JSONDecoder().decode(T.self, from: data) else { throw PinkieProblem.incomplete }
        return value
    }

    private func call(_ path: String, method: String? = nil, query: [URLQueryItem] = [], headers: [String: String] = [:], body: [String: String]? = nil, timeout: TimeInterval = 35) async throws -> (Int, Data) {
        let encoded = try body.map { try JSONEncoder().encode($0) }
        return try await self.callData(path, method: method, query: query, headers: headers, rawBody: encoded, timeout: timeout)
    }

    private func callData(_ path: String, method: String? = nil, query: [URLQueryItem] = [], headers: [String: String] = [:], rawBody: Data? = nil, timeout: TimeInterval = 35) async throws -> (Int, Data) {
        var parts = URLComponents(url: self.base, resolvingAgainstBaseURL: false)!
        parts.path = path
        if !query.isEmpty { parts.queryItems = query }
        let httpMethod = method ?? (rawBody == nil ? "GET" : "POST")
        var request = URLRequest(url: parts.url!, timeoutInterval: timeout)
        request.httpMethod = httpMethod
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        if let rawBody {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = rawBody
        }
        let maxTries = httpMethod == "GET" ? 2 : 1
        var attempt = 0
        while true {
            attempt += 1
            do {
                let (data, response) = try await self.session.data(for: request)
                return ((response as? HTTPURLResponse)?.statusCode ?? 0, data)
            } catch {
                try Task.checkCancellation()
                if attempt >= maxTries {
                    throw PinkieProblem(text: "连不上官方服务，请检查网络后再试。")
                }
                if self.retryDelayNs > 0 {
                    try await Task.sleep(nanoseconds: self.retryDelayNs)
                }
            }
        }
    }
}

private struct ServiceFailure: Decodable {
    struct Detail: Decodable {
        var message: String?
        var code: String?
    }
    var error: Detail?
}

/// Credentials ride in headers, so a redirect must never carry them to another place.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_: URLSession, task _: URLSessionTask, willPerformHTTPRedirection _: HTTPURLResponse, newRequest _: URLRequest) async -> URLRequest? { nil }
}

private final class UpstreamModelCache: @unchecked Sendable {
    private let lock = NSLock()
    private var keyTag = ""
    private var fetchedAt = Date.distantPast
    private var models: [String] = []

    func get(keyTag: String, ttl: TimeInterval) -> [String]? {
        self.lock.lock()
        defer { self.lock.unlock() }
        guard self.keyTag == keyTag, !self.models.isEmpty, Date().timeIntervalSince(self.fetchedAt) < ttl else { return nil }
        return self.models
    }

    func set(keyTag: String, models: [String]) {
        self.lock.lock()
        defer { self.lock.unlock() }
        self.keyTag = keyTag
        self.fetchedAt = Date()
        self.models = models
    }
}
