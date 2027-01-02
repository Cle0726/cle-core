import CryptoKit
import Foundation
import OpenClawChatUI
import Testing
@testable import Pinkie

/// Answers requests from a script and remembers what was asked.
final class FakeWeb: URLProtocol, @unchecked Sendable {
    struct Call: Sendable {
        var line: String
        var headers: [String: String]
    }

    nonisolated(unsafe) static var calls: [Call] = []
    nonisolated(unsafe) static var answers: [String: (Int, String)] = [:]
    nonisolated(unsafe) static var handler: (@Sendable (URLRequest, String) throws -> (Int, String))?

    static func api(_ answers: [String: (Int, String)]) -> PinkieAccountAPI {
        self.calls = []
        self.answers = answers
        self.handler = nil
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [FakeWeb.self]
        return PinkieAccountAPI(base: URL(string: "https://pinkie.test")!, session: URLSession(configuration: configuration), retryDelayNs: 10_000_000)
    }

    static func scripted(_ handler: @escaping @Sendable (URLRequest, String) throws -> (Int, String)) -> PinkieAccountAPI {
        self.calls = []
        self.answers = [:]
        self.handler = handler
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [FakeWeb.self]
        return PinkieAccountAPI(base: URL(string: "https://pinkie.test")!, session: URLSession(configuration: configuration), retryDelayNs: 10_000_000)
    }

    private static func readBody(of request: URLRequest) -> String {
        if let body = request.httpBody { return String(decoding: body, as: UTF8.self) }
        guard let stream = request.httpBodyStream else { return "" }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let read = stream.read(&buffer, maxLength: buffer.count)
            if read <= 0 { break }
            data.append(buffer, count: read)
        }
        return String(decoding: data, as: UTF8.self)
    }

    override class func canInit(with _: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let line = "\(self.request.httpMethod ?? "GET") \(self.request.url!.path())"
        Self.calls.append(Call(line: line, headers: self.request.allHTTPHeaderFields ?? [:]))
        do {
            let (status, text): (Int, String)
            if let handler = Self.handler {
                (status, text) = try handler(self.request, Self.readBody(of: self.request))
            } else {
                (status, text) = Self.answers[line] ?? (404, "{}")
            }
            self.client?.urlProtocol(self, didReceive: HTTPURLResponse(url: self.request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
            self.client?.urlProtocol(self, didLoad: Data(text.utf8))
            self.client?.urlProtocolDidFinishLoading(self)
        } catch {
            self.client?.urlProtocol(self, didFailWithError: error)
        }
    }
}

@Suite(.serialized)
struct AccountTests {
    private let login = (200, #"{"success":true,"data":{"access_token":"account-token","user":{"id":7,"username":"studio"}}}"#)
    private let session = PinkieSession(username: "studio", deviceId: "phone", linkToken: "link", modelKey: "key")

    @Test func signingInKeepsOnlyThisPhonesCredentialsAndDropsTheAccountSession() async throws {
        let api = FakeWeb.api([
            "POST /api/user/login": self.login,
            "POST /pinkie/v1/devices": (200, #"{"device":{"id":"phone","name":"iPhone","platform":"ios"},"key":"key","link_token":"link"}"#),
            "POST /api/user/auth/logout": (200, "{}"),
        ])
        #expect(try await api.signIn(username: " studio ", password: "x", deviceName: "iPhone", version: "1") == self.session)
        #expect(FakeWeb.calls.map(\.line) == ["POST /api/user/login", "POST /pinkie/v1/devices", "POST /api/user/auth/logout"])
        #expect(FakeWeb.calls[1].headers["Authorization"] == "Bearer account-token")
    }

    @MainActor @Test func whatWasOnScreenIsNotRemindedAgain() async throws {
        let api = FakeWeb.api(["GET /pinkie/v1/events": (200, #"{"events":[{"seq":4,"kind":"done","title":"任务做完了"}],"seq":4}"#)])
        let vault = PinkieVault(account: "test-reminders")
        vault.save(self.session)
        defer { vault.save(nil) }
        let defaults = try #require(UserDefaults(suiteName: "test-reminders"))
        defaults.removePersistentDomain(forName: "test-reminders")
        let model = PinkieModel(api: api, vault: vault, defaults: defaults)
        // Leaving the screen: what has happened so far needs no reminder, also the very first time.
        await model.markEventsSeen()
        #expect(defaults.integer(forKey: "pinkie.events.after") == 4)
    }

    @Test func theAccountSessionIsDroppedEvenWhenThePhoneCannotBeAdded() async {
        let api = FakeWeb.api(["POST /api/user/login": self.login, "POST /pinkie/v1/devices": (403, #"{"error":{"message":"设备太多了。"}}"#)])
        await #expect(throws: PinkieProblem(text: "设备太多了。")) { try await api.signIn(username: "studio", password: "x", deviceName: "iPhone", version: "1") }
        #expect(FakeWeb.calls.last?.line == "POST /api/user/auth/logout")
    }

    @Test func wrongPasswordBusyAndBrokenServiceSaySo() async {
        for (answer, text) in [((200, #"{"success":false}"#), "账号或密码不对，或者账号已停用。"), ((429, ""), "尝试太频繁，请稍后再试。"), ((502, "<html>"), "官方服务暂时不可用，请稍后再试。")] {
            let api = FakeWeb.api(["POST /api/user/login": answer])
            await #expect(throws: PinkieProblem(text: text)) { try await api.signIn(username: "studio", password: "x", deviceName: "iPhone", version: "1") }
        }
    }

    @Test func onlyComputersAreListedAndARemovedPhoneIsSignedOut() async throws {
        let listed = #"{"devices":[{"id":"pc","name":"工作台","platform":"windows","online":true},{"id":"phone","name":"iPhone","platform":"ios"}]}"#
        #expect(try await FakeWeb.api(["GET /pinkie/v1/devices": (200, listed)]).computers(self.session).map(\.id) == ["pc"])
        #expect(FakeWeb.calls[0].headers["X-Pinkie-Link"] == "link")
        let gone = await #expect(throws: PinkieProblem.self) { try await FakeWeb.api(["GET /pinkie/v1/devices": (401, "{}")]).computers(self.session) }
        #expect(gone?.signedOut == true)
    }

    @Test func asksTheModelWithThisPhonesKey() async throws {
        let pieces = ["你", "好"].map { "data: {\"choices\":[{\"delta\":{\"content\":\"\($0)\"}}]}\n\n" }.joined()
        let api = FakeWeb.api(["POST /v1/chat/completions": (200, pieces + "data: [DONE]\n\n")])
        #expect(try await api.ask(self.session, system: "s", user: "u") == "你好")
        #expect(FakeWeb.calls[0].headers["Authorization"] == "Bearer key")
        await #expect(throws: PinkieProblem.self) { try await FakeWeb.api([:]).ask(self.session, system: "s", user: "u") }
    }

    @Test func chatStreamReconnectsAndDegradesThroughLightweightChainOnly() async throws {
        let heavyTokens = ["claude-", "opus", "sonnet", "gpt-6", "gpt-5.", "qwen4-max", "deepseek-v4-pro", "gemini-4-", "dot-", "cue-", "muse-", "hark-"]
        #expect(PinkieAccountAPI.phoneLightModels.count >= 10)
        #expect(PinkieAccountAPI.phoneLightModels.first == "hy4-flash")
        for model in PinkieAccountAPI.phoneLightModels {
            let lower = model.lowercased()
            #expect(heavyTokens.allSatisfy { !lower.contains($0) })
        }

        final class Recorder: @unchecked Sendable {
            var models: [String] = []
            var hy4Attempts = 0
            var deltas: [String] = []
        }
        struct BodyModel: Decodable { var model: String }
        let rec = Recorder()
        let api = FakeWeb.scripted { _, body in
            let model = (try? JSONDecoder().decode(BodyModel.self, from: Data(body.utf8)))?.model ?? ""
            rec.models.append(model)
            switch model {
            case "hy4-flash":
                rec.hy4Attempts += 1
                if rec.hy4Attempts == 1 {
                    throw URLError(.networkConnectionLost)
                }
                return (503, #"{"error":{"message":"upstream busy"}}"#)
            case "deepseek-v4-flash":
                return (200, "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\n\ndata: [DONE]\n\n")
            case "qwen3.7-flash":
                return (
                    200,
                    "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"思考过程\"}}]}\n\n"
                        + "data: {\"choices\":[{\"delta\":{\"content\":\"降级\"}}]}\n\n"
                        + "data: {\"choices\":[{\"delta\":{\"content\":\"成功\"}}]}\n\n"
                        + "data: [DONE]\n\n"
                )
            default:
                return (502, "{}")
            }
        }
        let reply = try await api.chatStream(self.session, messages: [DirectChatTurn(role: "user", content: "你好")]) { chunk in
            rec.deltas.append(chunk)
        }
        #expect(reply == "降级成功")
        #expect(rec.deltas == ["降级", "成功"])
        #expect(rec.models == ["hy4-flash", "hy4-flash", "deepseek-v4-flash", "qwen3.7-flash"])
    }

    @Test func chatStreamFallsBackToLiveUpstreamModelsWhenStaticChainExhausted() async throws {
        struct BodyModel: Decodable { var model: String }
        let api = FakeWeb.scripted { req, body in
            if req.url?.path() == "/v1/models" {
                return (200, #"{"data":[{"id":"dall-e-3"},{"id":"brand-new-upstream-chat"}]}"#)
            }
            let model = (try? JSONDecoder().decode(BodyModel.self, from: Data(body.utf8)))?.model ?? ""
            if model == "brand-new-upstream-chat" {
                return (
                    200,
                    "data: {\"choices\":[{\"delta\":{\"content\":\"上游自动接通\"}}]}\n\n"
                        + "data: [DONE]\n\n"
                )
            }
            return (503, #"{"error":{"message":"model offline"}}"#)
        }
        let reply = try await api.chatStream(
            self.session,
            messages: [DirectChatTurn(role: "user", content: "在吗")],
            onDelta: { _ in }
        )
        #expect(reply == "上游自动接通")
        let modelCall = FakeWeb.calls.first { $0.line == "GET /v1/models" }
        #expect(modelCall?.headers["Authorization"] == "Bearer key")
    }

    @Test func chatStreamFailsFastOnUnauthorizedAndQuotaAndSafeGetRetries() async throws {
        final class Counter: @unchecked Sendable { var hits = 0 }
        let unauthHits = Counter()
        let unauthApi = FakeWeb.scripted { _, _ in
            unauthHits.hits += 1
            return (401, #"{"error":{"message":"Invalid token"}}"#)
        }
        let gone = await #expect(throws: PinkieProblem.self) {
            try await unauthApi.chatStream(self.session, messages: [DirectChatTurn(role: "user", content: "hi")], onDelta: { _ in })
        }
        #expect(gone?.signedOut == true)
        #expect(unauthHits.hits == 1)

        let quotaHits = Counter()
        let quotaApi = FakeWeb.scripted { _, _ in
            quotaHits.hits += 1
            return (429, #"{"error":{"code":"insufficient_user_quota","message":"本周额度已用完"}}"#)
        }
        let quota = await #expect(throws: PinkieProblem.self) {
            try await quotaApi.chatStream(self.session, messages: [DirectChatTurn(role: "user", content: "hi")], onDelta: { _ in })
        }
        #expect(quota?.code == "insufficient_user_quota")
        #expect(quotaHits.hits == 1)

        let getHits = Counter()
        let retryApi = FakeWeb.scripted { _, _ in
            getHits.hits += 1
            if getHits.hits == 1 { throw URLError(.networkConnectionLost) }
            return (200, #"{"devices":[{"id":"pc","name":"PC","platform":"windows","online":true}]}"#)
        }
        #expect(try await retryApi.computers(self.session).map(\.id) == ["pc"])
        #expect(getHits.hits == 2)
    }

    @Test func membershipIsReadAndACodeOpensATier() async throws {
        let free = #"{"plan":"free","name":"免费","used_percent":37,"resets_at":1804000000000,"expires_at":null,"for_sale":false,"plans":[{"id":"free","name":"免费","times":1,"models":["Hy4 Flash"]}]}"#
        let api = FakeWeb.api([
            "GET /pinkie/v1/membership": (200, free),
            "POST /pinkie/v1/membership/redeem": (404, #"{"error":{"code":"BAD_CODE","message":"兑换码不对，请检查后再试。"}}"#),
        ])
        let member = try await api.membership(self.session)
        #expect(member.name == "免费" && member.usedPercent == 37 && member.expiresAt == nil)
        #expect(member.plans.first?.models == ["Hy4 Flash"])
        #expect(member.gifts == nil)
        #expect(member.payment.isEmpty)
        #expect(FakeWeb.calls[0].headers["X-Pinkie-Link"] == "link")
        await #expect(throws: PinkieProblem(text: "兑换码不对，请检查后再试。")) { try await api.redeem(self.session, code: "no") }
    }

    @Test func paymentKeepsOnlyFourNamedRasterCodes() throws {
        let json = """
        {"plan":"free","name":"免费","plans":[],"used_percent":0,"payment":[
          null,42,{"name":"无图"},{"name":1,"qr":"data:image/png;base64,YWJj"},
          {"name":" ","qr":"data:image/png;base64,YWJj"},{"name":"外链","qr":"https://example.org/a.png"},
          {"name":"脚本","qr":"javascript:alert(1)"},{"name":"矢量","qr":"data:image/svg+xml;base64,YWJj"},
          {"name":"坏图","qr":"data:image/png;base64,?!"},{"name":" 微信 ","qr":"data:image/png;base64,QUJDRA==","account":"private","note":"secret"},
          {"name":"支付宝","qr":"data:image/jpeg;base64,YWJj"},{"name":"其他","qr":"data:image/webp;base64,YWJj"},
          {"name":"第四","qr":"data:image/png;base64,YWJj"},{"name":"第五","qr":"data:image/png;base64,YWJj"}]}
        """
        let member = try JSONDecoder().decode(PinkieMembership.self, from: Data(json.utf8))
        #expect(member.payment.map(\.name) == ["微信", "支付宝", "其他", "第四"])
        #expect(member.payment.first?.qr == "data:image/png;base64,QUJDRA==")
        let encoded = try JSONEncoder().encode(member.payment)
        #expect(!String(decoding: encoded, as: UTF8.self).contains("private"))
    }

    @Test func giftDeliveryAndVerifiedReset() async throws {
        let route = "POST /pinkie/v1/membership/gifts/g-1"
        let gift = #"{"id":"g-1","sender":"碧琪","title":"新年","message":"第一行\n第二行","created_at":1,"seen_at":null,"dismissed_at":null,"pending":false}"#
        let reset = #"{"plan":"free","name":"免费","plans":[],"used_percent":0,"gifts":[],"redeemed_kind":"weekly_reset","reset_applied":true,"gift_id":"g-1"}"#
        let api = FakeWeb.api([
            "GET /pinkie/v1/membership": (200, #"{"plan":"free","name":"免费","plans":[],"used_percent":85,"gifts":[\#(gift)]}"#),
            route + "/ack": (200, #"{"id":"g-1","seen_at":2,"dismissed_at":3,"first":false}"#),
            route + "/use": (200, reset),
        ])
        let member = try await api.membership(self.session)
        var card = try #require(member.gifts?.first)
        #expect(card.unread && card.message == "第一行\n第二行")
        let receipt = try await api.ackGift(self.session, id: card.id, dismiss: true)
        card.dismissedAt = receipt.dismissedAt
        #expect(!card.unread && receipt.first == false)
        let result = try await api.useGift(self.session, id: card.id)
        #expect(result.gifts == [] && result.usedPercent == 0 && result.resetApplied == true)
        #expect(FakeWeb.calls.allSatisfy { $0.headers["X-Pinkie-Link"] == "link" })
        let old = FakeWeb.api([route + "/use": (404, "{}")])
        await #expect(throws: PinkieProblem(text: "当前会员服务还不支持赠卡，请稍后再试。")) {
            try await old.useGift(self.session, id: "g-1")
        }
        let mismatched = FakeWeb.api([route + "/use": (200, reset.replacingOccurrences(of: "g-1", with: "g-2"))])
        await #expect(throws: PinkieProblem(text: "重置结果待核实，请稍后在卡包中查看。")) {
            try await mismatched.useGift(self.session, id: "g-1")
        }
    }

    @Test func resetPreviewAndMissingRouteAreDistinctFromInvalidCodes() async throws {
        let route = "POST /pinkie/v1/membership/code/preview"
        let reset = #"{"kind":"weekly_reset","plan_name":"免费","used_percent":37,"already_full":false}"#
        let api = FakeWeb.api([
            route: (200, reset),
            "POST /pinkie/v1/membership/redeem": (200, #"{"plan":"free","name":"免费","used_percent":0,"plans":[],"reset_applied":true}"#),
        ])
        let preview = try await api.previewCode(self.session, code: "ABC")
        #expect(preview?.kind == .weeklyReset && preview?.usedPercent == 37 && preview?.alreadyFull == false)
        #expect(FakeWeb.calls.count == 1 && FakeWeb.calls[0].headers["X-Pinkie-Link"] == "link")
        let result = try await api.redeem(self.session, code: "ABC")
        #expect(result.resetApplied == true && result.usedPercent == 0)
        let old = FakeWeb.api([route: (404, #"{"error":{"code":"NOT_FOUND"}}"#)])
        let missing = try await old.previewCode(self.session, code: "old")
        #expect(missing == nil)
        let oldAuth = FakeWeb.api([route: (401, #"{"error":{"code":"UNAUTHORIZED","message":"请先登录。"}}"#)])
        let missingAuth = try await oldAuth.previewCode(self.session, code: "old")
        #expect(missingAuth == nil)
        let revoked = FakeWeb.api([route: (401, #"{"error":{"code":"UNAUTHORIZED","message":"这台设备已下线，请重新登录。"}}"#)])
        await #expect(throws: PinkieProblem(text: "这台设备已下线，请重新登录。", signedOut: true, code: "UNAUTHORIZED")) {
            try await revoked.previewCode(self.session, code: "old")
        }
        let invalid = FakeWeb.api([route: (404, #"{"error":{"code":"BAD_CODE","message":"兑换码不对"}}"#)])
        await #expect(throws: PinkieProblem(text: "兑换码不对")) { try await invalid.previewCode(self.session, code: "no") }
    }

    @Test func signingUpAsksForACodeThenMakesTheAccount() async throws {
        let api = FakeWeb.api([
            "GET /pinkie/v1/signup": (200, #"{"open":true}"#),
            "POST /pinkie/v1/signup/code": (200, #"{"ok":true,"wait":60}"#),
            "POST /pinkie/v1/signup": (409, #"{"error":{"code":"EMAIL_TAKEN","message":"这个邮箱已经注册过了。"}}"#),
        ])
        #expect(await api.signupOpen() == true)
        #expect(try await api.signupCode(email: " a@b.cn ", invite: "AB-12") == 60)
        do {
            try await api.signup(email: "a@b.cn", code: "a1B2c3", password: "password1", name: "", invite: "AB-12")
            Issue.record("expected EMAIL_TAKEN")
        } catch let problem as PinkieProblem {
            #expect(problem.code == "EMAIL_TAKEN")
        }
    }

    @Test func signupDistinguishesClosedFromUnknown() async {
        let route = "GET /pinkie/v1/signup"
        #expect(await FakeWeb.api([:]).signupOpen() == nil)
        #expect(await FakeWeb.api([route: (503, #"{"open":true}"#)]).signupOpen() == nil)
        #expect(await FakeWeb.api([route: (200, "{}")]).signupOpen() == nil)
        #expect(await FakeWeb.api([route: (200, #"{"open":"true"}"#)]).signupOpen() == nil)
        #expect(await FakeWeb.api([route: (200, #"{"open":false}"#)]).signupOpen() == false)
    }

    @Test func socketAddresses() {
        let api = FakeWeb.api([:])
        #expect(api.socketURL.absoluteString == "wss://pinkie.test/")
        #expect(PinkieAccountAPI(base: URL(string: "http://127.0.0.1:81")!).socketURL.absoluteString == "ws://127.0.0.1:81/")
    }
}

/// Stands in for the computer.
final class FakeComputer: @unchecked Sendable {
    var asked: [String] = []
    var answers: [String: String] = [:]
    var broken = false

    var request: PinkieRequest {
        { method, params, _ in
            if self.broken { throw PinkieProblem(text: "没有送到") }
            self.asked.append("\(method) \(params)")
            return Data((self.answers[method] ?? "{}").utf8)
        }
    }
}

@MainActor
struct CardTests {
    private let listed = """
    {"cards":[
      {"id":"a","kind":"confirm","title":"发邮件","body":"正文","details":[{"label":"收件人","value":"x@y.z"}],"editable":true,"action":"发送","state":"waiting","extra":1},
      {"id":"q","kind":"ask","title":"方案","body":"先做哪个？","options":[{"label":"海报","description":"快"},{"label":"视频"}],"multiSelect":false,"state":"waiting"},
      {"id":"b","kind":"notice","title":"有新比赛","body":"截止 1 月 3 日","state":"waiting"},
      {"id":"c","title":"旧的","body":"x","state":"approve"}]}
    """

    private func ready() async throws -> (PinkieCards, FakeComputer) {
        let pc = FakeComputer()
        pc.answers = ["pinkie.cards.list": self.listed, "exec.approval.list": #"[{"id":"e","request":{"command":"npm test"}}]"#]
        let cards = PinkieCards(request: pc.request)
        try await cards.refresh()
        return (cards, pc)
    }

    @Test func waitingCardsAreShownAnsweredAndGone() async throws {
        let (cards, pc) = try await self.ready()
        #expect(cards.waiting.map(\.id) == ["a", "q", "b"])
        #expect(cards.waiting.map(\.what) == [.confirm, .ask, .notice])
        try await cards.agree(cards.waiting[0], body: "改过的正文")
        #expect(pc.asked.last == #"pinkie.cards.decide {"body":"改过的正文","decision":"approve","id":"a"}"#)
        try await cards.answer(cards.waiting[0], picks: ["视频"], note: " ")
        #expect(pc.asked.last == #"pinkie.cards.decide {"decision":"answer","id":"q","picks":["视频"]}"#)
        try await cards.seen(cards.waiting[0])
        #expect(cards.waiting.isEmpty)
        try await cards.resolve(cards.commands[0], allow: false)
        #expect(pc.asked.last == #"exec.approval.resolve {"decision":"deny","id":"e"}"#)
        #expect(cards.commands.isEmpty)
    }

    @Test func aLateListDoesNotBringAnAnsweredCardBack() async throws {
        // The fake computer keeps listing them, as a list asked for before the answer would.
        let (cards, _) = try await self.ready()
        try await cards.agree(cards.waiting[0], body: "正文")
        try await cards.resolve(cards.commands[0], allow: true)
        try await cards.refresh()
        #expect(cards.waiting.map(\.id) == ["q", "b"])
        #expect(cards.commands.isEmpty)
    }

    @Test func accessCannotPretendToSucceedOrRemainOnAfterAnUnknownReply() async throws {
        let pc = FakeComputer()
        let cards = PinkieCards(request: pc.request)
        pc.answers = ["pinkie.trust.status": #"{"full":true}"#, "pinkie.trust.set": #"{"full":true}"#]
        try await cards.refreshTrust()
        await #expect(throws: PinkieProblem.self) { try await cards.setFullTrust(false) }
        #expect(cards.fullTrust == true)
        pc.answers = [:]
        await #expect(throws: PinkieProblem.self) { try await cards.refreshTrust() }
        #expect(cards.fullTrust == nil)
        pc.answers = ["pinkie.trust.set": #"{"full":false}"#]
        try await cards.setFullTrust(false)
        #expect(cards.fullTrust == false)
        cards.clear()
        #expect(cards.fullTrust == nil)
    }

    @Test func fullTrustIsReadAndChangedOnTheComputer() async throws {
        let pc = FakeComputer()
        let cards = PinkieCards(request: pc.request)
        pc.answers = ["pinkie.trust.status": #"{"full":false}"#, "pinkie.trust.set": #"{"full":true}"#]
        try await cards.refreshTrust()
        #expect(cards.fullTrust == false)
        try await cards.setFullTrust(true)
        #expect(cards.fullTrust == true)
        #expect(pc.asked.last == #"pinkie.trust.set {"full":true}"#)
    }

    @Test func aFailedAnswerKeepsTheCardAndUnchangedTextIsNotSentBack() async throws {
        let (cards, pc) = try await self.ready()
        let mail = cards.waiting[0]
        pc.broken = true
        await #expect(throws: PinkieProblem.self) { try await cards.agree(mail, body: mail.body) }
        #expect(cards.waiting.count == 3)
        pc.broken = false
        try await cards.agree(mail, body: mail.body)
        #expect(pc.asked.last?.contains("body") == false)
    }

    @Test func timetableSyncSkipsInitialEmptySendsFullPayloadAndClearsWithNull() async throws {
        let pc = FakeComputer()
        let cards = PinkieCards(request: pc.request)
        try await cards.syncTimetable(Timetable())
        #expect(pc.asked.isEmpty)

        let table = Timetable(
            school: "测试大学",
            semesterStart: "2027-02-22",
            courses: [Course(id: "c1", name: "高等数学", room: "教三-201", day: 1, from: 1, to: 2, weeks: [1])]
        )
        try await cards.syncTimetable(table)
        #expect(pc.asked.count == 1)
        #expect(pc.asked[0].hasPrefix("pinkie.timetable.set "))
        #expect(pc.asked[0].contains(#""courses":["#))
        #expect(pc.asked[0].contains(#""totalWeeks":20"#))

        try await cards.syncTimetable(table)
        #expect(pc.asked.count == 1)

        try await cards.syncTimetable(Timetable())
        #expect(pc.asked.last == #"pinkie.timetable.set {"timetable":null}"#)

        cards.clear()
        try await cards.syncTimetable(table)
        #expect(pc.asked.count == 3)
    }
}

@MainActor
struct MemoryTests {
    @Test func phoneMemoryCrudSortsPinnedFirstAndClearsWithConfirm() async throws {
        let pc = FakeComputer()
        pc.answers = [
            "pinkie.phone.memory.list": """
            {"scope":"phone","count":2,"records":[
              {"id":"b","kind":"fact","text":"柳州职业技术大学","pinned":false,"updatedAt":200},
              {"id":"a","kind":"preference","text":"提交作品用 QQ 邮箱","pinned":true,"updatedAt":100}
            ]}
            """,
            "pinkie.phone.memory.remember": """
            {"scope":"phone","record":{"id":"b","kind":"fact","text":"柳州职业技术大学（周一维护）","pinned":true,"updatedAt":300},"updated":true}
            """,
            "pinkie.phone.memory.forget": #"{"scope":"phone","deleted":true,"id":"a"}"#,
            "pinkie.phone.memory.clear": #"{"scope":"phone","deleted":1}"#,
            "pinkie.phone.playbooks.list": #"{"playbooks":[{"id":"flow:QQ","kind":"saved","title":"QQ查未读","subtitle":"已存 4 步","draft":"执行 QQ查未读"}]}"#,
        ]
        let memory = PinkieMemory(request: pc.request)
        try await memory.refresh(query: "邮箱")
        #expect(memory.loadState == .ready)
        #expect(memory.records.map(\.id) == ["a", "b"])
        #expect(pc.asked.last == #"pinkie.phone.memory.list {"limit":200,"query":"邮箱"}"#)

        try await memory.save(text: "柳州职业技术大学（周一维护）", kind: "fact", pinned: true, id: "b")
        #expect(memory.records.map(\.id) == ["b", "a"])

        try await memory.forget(id: "a")
        #expect(memory.records.map(\.id) == ["b"])

        try await memory.clearAll()
        #expect(pc.asked.last == #"pinkie.phone.memory.clear {"confirm":"CLEAR_PHONE_MEMORY"}"#)
        #expect(memory.records.isEmpty)

        await memory.refreshPlaybooks()
        #expect(memory.savedPlaybooks.map(\.title) == ["QQ查未读"])

        memory.clear()
        #expect(memory.loadState == .idle)
        #expect(memory.playbooks.isEmpty)
    }

    @Test func olderComputerReportsUpgradeRequired() async {
        let memory = PinkieMemory { _, _, _ in
            throw PinkieProblem(text: "unknown method: pinkie.phone.memory.list", code: "INVALID_REQUEST")
        }
        let err = await #expect(throws: PinkieProblem.self) { try await memory.refresh() }
        #expect(err?.text.contains("升级电脑端") == true)
        #expect(memory.loadState == .unsupported)
    }
}

struct ScreenTests {
    @Test func tapsLandOnThePictureAndNeverOnTheBorder() throws {
        let map = ScreenMapper(view: CGSize(width: 400, height: 800), picture: CGSize(width: 1600, height: 800))
        #expect(map.point(CGPoint(x: 200, y: 400)) == ScreenPoint(x: 0.5, y: 0.5))
        #expect(map.point(CGPoint(x: 200, y: 299)) == nil)
        #expect(map.point(CGPoint(x: 400, y: 500)) == ScreenPoint(x: 1, y: 1))
        #expect(ScreenMapper(view: CGSize(width: 400, height: 800), picture: .zero).point(CGPoint(x: 200, y: 400)) == nil)
    }

    @Test func zoomAndPanMoveTheTarget() throws {
        var map = ScreenMapper(view: CGSize(width: 400, height: 800), picture: CGSize(width: 400, height: 800), zoom: 2, pan: CGSize(width: 100, height: 0))
        let hit = try #require(map.point(CGPoint(x: 200, y: 400)))
        #expect(abs(hit.x - 0.375) < 1e-9)
        #expect(abs(hit.y - 0.5) < 1e-9)
        map.pan = CGSize(width: 999, height: -999)
        #expect(map.clampedPan == CGSize(width: 200, height: -400))
    }

    @Test func inputsReadTheWayTheComputerExpects() {
        let at = ScreenPoint(x: 0.25, y: 0.5)
        let to = ScreenPoint(x: 0.75, y: 0.25)
        #expect(PinkieInput.click(at, double: true).json == #"{"button":"left","count":2,"kind":"click","x":0.25,"y":0.5}"#)
        #expect(PinkieInput.move(at).json == #"{"kind":"move","x":0.25,"y":0.5}"#)
        #expect(PinkieInput.drag(from: at, to: to).json == #"{"kind":"drag","x":0.25,"x2":0.75,"y":0.5,"y2":0.25}"#)
        #expect(PinkieInput.scroll(at, dx: 3, dy: -72)?.json == #"{"amount":3,"direction":"down","kind":"scroll","x":0.25,"y":0.5}"#)
        #expect(PinkieInput.scroll(at, dx: 3, dy: 5) == nil)
        #expect(PinkieInput.keys("ctrl+c").json == #"{"keys":"ctrl+c","kind":"key"}"#)
    }

    @Test func cursorMapsToViewAndMovesWithinScreenBounds() throws {
        let map = ScreenMapper(view: CGSize(width: 400, height: 800), picture: CGSize(width: 1600, height: 800))
        let center = try #require(map.viewPoint(ScreenPoint(x: 0.5, y: 0.5)))
        #expect(abs(center.x - 200) < 1e-6)
        #expect(abs(center.y - 400) < 1e-6)
        let moved = map.moveCursor(ScreenPoint(x: 0.5, y: 0.5), by: CGSize(width: 100, height: -50), sensitivity: 1.0)
        #expect(abs(moved.x - 0.75) < 1e-6)
        #expect(abs(moved.y - 0.25) < 1e-6)
        let clamped = map.moveCursor(ScreenPoint(x: 0.9, y: 0.1), by: CGSize(width: 900, height: -900))
        #expect(clamped == ScreenPoint(x: 1, y: 0))
    }

    @MainActor @Test func inputQueueCoalescesMovesAndPrioritizesClicks() async {
        let queue = PinkieInputQueue()
        queue.enqueueMove(ScreenPoint(x: 0.1, y: 0.1))
        queue.enqueueMove(ScreenPoint(x: 0.6, y: 0.7))
        let click = PinkieInput.click(ScreenPoint(x: 0.6, y: 0.7))
        queue.enqueue(click)
        let first = await queue.next()
        #expect(first == click)
        queue.enqueueMove(ScreenPoint(x: 0.2, y: 0.3))
        queue.enqueueMove(ScreenPoint(x: 0.8, y: 0.9))
        let second = await queue.next()
        #expect(second == PinkieInput.move(ScreenPoint(x: 0.8, y: 0.9)))
        queue.finish()
        let end = await queue.next()
        #expect(end == nil)
    }

    @MainActor @Test func takingOverShowsWhoIsInControl() async throws {
        let pc = FakeComputer()
        pc.answers["pinkie.live.control"] = #"{"rev":3,"available":true,"working":null,"control":{"mine":true,"name":"iPhone","since":5}}"#
        let live = PinkieLive(request: pc.request)
        #expect(live.state.label == "空闲")
        try await live.takeOver()
        #expect(live.state.mine)
        #expect(live.state.since == 5)
        #expect(live.state.label == "你在操作")
    }

    @Test func zoomingInAsksForASharperPictureAndSlowPicturesStepDown() {
        var pictures = PinkiePictureQuality()
        #expect(pictures.fullScreen(zoomed: false) == .full)
        #expect(pictures.fullScreen(zoomed: true) == .sharp)
        pictures.arrived(after: 2, zoomed: false)
        #expect(pictures.fullScreen(zoomed: false) == .full)
        pictures.arrived(after: 2, zoomed: false)
        #expect(pictures.fullScreen(zoomed: false) == .stepped)
        // Zooming in on a slow line stops at the ordinary size.
        #expect(pictures.fullScreen(zoomed: true) == .full)
        for _ in 0..<3 { pictures.arrived(after: 0.1, zoomed: false) }
        #expect(pictures.fullScreen(zoomed: false) == .stepped)
        pictures.arrived(after: 0.1, zoomed: false)
        #expect(pictures.fullScreen(zoomed: false) == .full)
        // A slow sharp picture does not blur the ordinary view.
        pictures.arrived(after: 2, zoomed: true)
        pictures.arrived(after: 2, zoomed: true)
        #expect(pictures.fullScreen(zoomed: true) == .full)
        #expect(pictures.fullScreen(zoomed: false) == .full)
    }

    @Test func aPinchNeedsToGoWellInBeforeAskingForMore() {
        #expect(!PinkiePictureQuality.closeUp(false, zoom: 1.3))
        #expect(PinkiePictureQuality.closeUp(false, zoom: 1.4))
        #expect(PinkiePictureQuality.closeUp(true, zoom: 1.2))
        #expect(!PinkiePictureQuality.closeUp(true, zoom: 1.15))
    }

    @MainActor @Test func theFullScreenTimesOnlyRequestsThatDoNotWaitOnTheComputer() async {
        let computer = SlowComputer()
        let live = PinkieLive(request: computer.request, clock: { computer.now })
        let stream = Task { await live.followScreen(.full) }
        for _ in 0..<500 where computer.asked.count < 6 { try? await Task.sleep(for: .milliseconds(10)) }
        stream.cancel()
        await stream.value
        #expect(computer.asked.prefix(6).map { $0.contains("\"waitMs\":0") } == [true, false, true, false, true, false])
        // Eight seconds of waiting for the screen to change is not a slow line.
        #expect(computer.asked.allSatisfy { $0.contains("\"maxEdge\":1280") })
    }
}

/// A computer whose screen changes only after it has been asked to wait.
final class SlowComputer: @unchecked Sendable {
    var asked: [String] = []
    var now = 0.0

    var request: PinkieRequest {
        { _, params, _ in
            if self.asked.count >= 6 {
                try await Task.sleep(for: .seconds(60))
            }
            self.asked.append(params)
            if params.contains("\"waitMs\":0") { return Data(#"{"id":"a","unchanged":true}"#.utf8) }
            self.now += 8
            return Data(#"{"id":"b","width":1280,"height":720,"data":"AQID"}"#.utf8)
        }
    }
}

struct ChatTests {
    @Test func notesFromTheComputerReadAsNotes() {
        #expect(automaticNote("【接着做】刚才电脑重启了\n原来的要求") == "重启后接着做")
        #expect(automaticNote("[Tue 2026-12-23 14:00 GMT+8] 【盯着】工作群有新内容。下面是原文") == "工作群有新内容")
        #expect(automaticNote("帮我盯着群") == nil)
        #expect(automaticNote("【回答碧琪的提问】先做哪个？\n我的选择：视频\n补充：快点") == "你选了：视频，补充：快点")
        #expect(automaticNote("【确认卡】「发邮件」用户同意了，只限这一次。先看一眼") == "「发邮件」你同意了，只限这一次")
        #expect(automaticNote("【每日早报】请汇总今天要关注的事项。") == "每日早报")
        #expect(automaticNote("【每日晚报】请总结今天完成了什么。") == "每日晚报")
        #expect(toolLabel("computer") == "正在操作电脑")
        #expect(toolLabel("daily_briefing") == "正在写早晚报")
        #expect(PinkieLiveState(working: .init(tool: "app_browser")).label == "Pinkie 在看网页")
    }
}

struct InternalMessageTests {
    @Test func whatTheComputerTellsItselfIsLeftOut() {
        #expect(isInternal("[pinkie-watchdog] 【自动续接保护】上轮因临时上游连接中断，没有完整结束。"))
        #expect(isInternal("[Wed 2026-12-23 13:41 PST] [pinkie-session-wake] 有一份汇报"))
        #expect(isInternal("[System] restarted"))
        #expect(!isInternal("帮我看看 [pinkie-watchdog] 是什么"))
        #expect(!isInternal("【盯着】「QQ」有变化。"))
    }
}

struct E2ECryptoTests {
    // Deterministic vectors generated directly by super-pinkie services/mode-architecture/phone-e2e-crypto.mjs.
    private static func hex(_ value: String) -> Data {
        var bytes = Data(capacity: value.count / 2)
        var i = value.startIndex
        while i < value.endIndex {
            let next = value.index(i, offsetBy: 2)
            bytes.append(UInt8(value[i..<next], radix: 16)!)
            i = next
        }
        return bytes
    }

    private let peerSk = E2ECryptoTests.hex("0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20")
    private let peerNonce = E2ECryptoTests.hex("a0a1a2a3a4a5a6a7a8a9aaabacadaeaf")
    private let expectedPeerPk = "B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9_AsrhtHHw"
    private let hostPk = "WGmv9FBUlzLLqu1eXfmzCm2jHLDldCutWtShp2jxpns"
    private let hostNonce = "sLGys7S1tre4ubq7vL2-vw"
    private let idPk = "rcFAEfgtHFbZVqpPnXPYhYNhpgYEhSXg0Ixjjcdd2Mc"
    private let sig = "qE1ptMB7i-Op_8q1ZeAg-Xz3lzMgAzv1rC0cXrq-R5Avwh4L3BZeVsmzqgI093DuIM6k2HX4sghBqk3-Jk1mCA"
    private let expectedP2cFrame0 = E2ECryptoTests.hex("e20100000000000000000022eb0b943f826fcca09a6d86802d002d6c47ce0ba5aa50f9f8bfa273")
    private let nodeC2pFrame0 = E2ECryptoTests.hex("e201010000000000000000dee01e02dafa5ba7b5a5e3ca729aac1abc66085f")

    private func ack(idPk: String? = nil, sig: String? = nil) -> String {
        #"{"type":"pinkie.e2e.ack","v":1,"pk":"\#(self.hostPk)","nonce":"\#(self.hostNonce)","idPk":"\#(idPk ?? self.idPk)","sig":"\#(sig ?? self.sig)"}"#
    }

    @Test func matchesNodeCryptoVectorsBitForBit() throws {
        let priv = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: self.peerSk)
        let handshake = PinkieE2EHandshake(peerPrivate: priv, peerNonce: self.peerNonce)
        #expect(handshake.helloJSON().contains(self.expectedPeerPk))

        let established = try handshake.finish(self.ack(), pinnedIdPk: self.idPk)
        #expect(established.idPk == self.idPk)
        #expect(try established.session.sealText("你好碧琪") == self.expectedP2cFrame0)

        let opened = try established.session.open(self.nodeC2pFrame0)
        #expect(opened.isBinary)
        #expect(opened.data == Self.hex("deadbeef"))
    }

    @Test func rejectsReplayTamperingAndIdentityMismatch() throws {
        let priv = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: self.peerSk)
        let handshake = PinkieE2EHandshake(peerPrivate: priv, peerNonce: self.peerNonce)

        #expect(throws: PinkieE2EError.identityMismatch) {
            _ = try handshake.finish(self.ack(), pinnedIdPk: String(repeating: "A", count: 43))
        }
        // The last base64 character has unused bits, so change the first one.
        let badSig = "A" + self.sig.dropFirst()
        #expect(throws: PinkieE2EError.badSignature) {
            _ = try handshake.finish(self.ack(sig: badSig), pinnedIdPk: self.idPk)
        }

        let session = try handshake.finish(self.ack(), pinnedIdPk: self.idPk).session
        _ = try session.open(self.nodeC2pFrame0)
        #expect(throws: PinkieE2EError.sequenceMismatch) { _ = try session.open(self.nodeC2pFrame0) }

        let session2 = try handshake.finish(self.ack()).session
        var badTag = self.nodeC2pFrame0
        badTag[badTag.count - 1] ^= 0xFF
        #expect(throws: PinkieE2EError.badFrame) { _ = try session2.open(badTag) }
        var badFlag = self.nodeC2pFrame0
        badFlag[2] = 0
        #expect(throws: PinkieE2EError.badFrame) { _ = try session2.open(badFlag) }
    }

    @MainActor @Test func connectErrorClassificationPreservesIdentityMismatchAndTriggersTokenRefresh() {
        let mismatch = PinkieModel.classifyConnectError(PinkieE2EError.identityMismatch)
        #expect(mismatch.code == PinkieProblem.hostIdentityChanged.code)
        #expect(mismatch.text.contains("重新信任并连接"))
        #expect(PinkieModel.classifyConnectError(URLError(.timedOut)) == PinkieProblem.offline)
        #expect(!PinkieModel.shouldRefreshAccess(hasAccess: true, failures: 5, error: PinkieE2EError.identityMismatch))
        #expect(PinkieModel.shouldRefreshAccess(hasAccess: false, failures: 1, error: URLError(.cannotConnectToHost)))
        #expect(!PinkieModel.shouldRefreshAccess(hasAccess: true, failures: 1, error: URLError(.timedOut)))
        #expect(PinkieModel.shouldRefreshAccess(hasAccess: true, failures: 2, error: URLError(.timedOut)))
    }
}

struct LiveReplyTests {
    private func message(_ role: String, _ text: String) -> OpenClawChatMessage {
        OpenClawChatMessage(role: role, content: [OpenClawChatMessageContent(type: "text", text: text, thinking: nil, thinkingSignature: nil, mimeType: nil, fileName: nil, content: nil, id: nil, name: nil, arguments: nil)], timestamp: 1)
    }

    @Test func aReplyAlreadyInTheConversationIsNotShownTwice() {
        let said = [self.message("user", "submit my work"), self.message("assistant", "已经发到你手机上了，等你点头。")]
        #expect(liveReply("已经发到你手机上了，等你点头。", after: said) == nil)
        #expect(liveReply("已经发到", after: said) == nil)
        #expect(liveReply("作品已经发出去了。", after: said) == "作品已经发出去了。")
    }

    /// Two sentences saved one by one with a tool in between, as the computer does.
    private var narrated: [OpenClawChatMessage] {
        [
            self.message("user", "学习通的窗口化技术是什么"), self.message("assistant", "我先查一下。"),
            self.message("toolResult", "ok"), self.message("assistant", "查到两篇资料，接着看。"),
        ]
    }

    @Test func aSecondSentenceStillArrivingIsNotShownTwice() {
        #expect(liveReply("我先查一下。查到两篇资料", after: self.narrated) == nil)
    }

    @Test func twoSavedSentencesAddedUpAreNotShownTwice() {
        #expect(liveReply("我先查一下。查到两篇资料，接着看。", after: self.narrated) == nil)
        #expect(liveReply("我先查一下。\n\n查到两篇资料，接着看。", after: self.narrated) == nil)
    }

    @Test func onlyTheNewWordsShowAfterSavedSentences() {
        #expect(liveReply("我先查一下。\n查到两篇资料，接着看。\n\n结论是这样。", after: self.narrated) == "结论是这样。")
    }

    @Test func differentWordsStayAsTheyAre() {
        #expect(liveReply("换个说法：这个问题不用查。", after: self.narrated) == "换个说法：这个问题不用查。")
    }

    @Test func theSameWordsAsAnEarlierTurnStillShow() {
        let said = [self.message("assistant", "知道了。"), self.message("user", "again")]
        #expect(liveReply("知道了。", after: said) == "知道了。")
        #expect(liveReply("", after: said) == nil)
    }
}

struct FeelTests {
    @Test func nothingGrowsOrTravelsWhenTheSystemAsksForLessMotion() {
        #expect(motionScale(0.93, still: false) == 0.93)
        #expect(motionScale(0.93, still: true) == 1)
        #expect(motionShift(9, still: false) == 9)
        #expect(motionShift(9, still: true) == 0)
    }

    @Test func backToLatestShowsOnlyOnceTheNewestLinesAreWellOutOfSight() {
        #expect(!awayFromLatest(contentHeight: 1000, visibleBottom: 1000))
        #expect(!awayFromLatest(contentHeight: 1000, visibleBottom: 760))
        #expect(awayFromLatest(contentHeight: 1000, visibleBottom: 759))
        #expect(!awayFromLatest(contentHeight: 300, visibleBottom: 600))
    }

    @Test func theStopRingShowsOnlyWhileThereIsWorkToStop() {
        #expect(!showsStop(pendingRuns: 0, nothingToSend: true))
        #expect(!showsStop(pendingRuns: 1, nothingToSend: false))
        #expect(showsStop(pendingRuns: 1, nothingToSend: true))
    }
}

@MainActor
struct PlanAndMobileUXTests {
    private func message(_ role: String, _ text: String) -> OpenClawChatMessage {
        OpenClawChatMessage(
            role: role,
            content: [OpenClawChatMessageContent(type: "text", text: text, thinking: nil, thinkingSignature: nil, mimeType: nil, fileName: nil, content: nil, id: nil, name: nil, arguments: nil)],
            timestamp: 1)
    }

    @Test func visibleChatMessagesCollapsesAdjacentDuplicateAssistantRepliesOnly() {
        let rows = [
            self.message("user", "今天星期几?"),
            self.message("assistant", "星期五，2027 年 1 月 1 日，元旦。"),
            self.message("assistant", "星期五，2027 年 1 月 1 日，元旦。"),
            self.message("user", "再说一遍"),
            self.message("assistant", "星期五，2027 年 1 月 1 日，元旦。"),
        ]
        let visible = visibleChatMessages(rows)
        #expect(visible.count == 4)
        #expect(visible.filter { $0.role == "assistant" }.count == 2)
    }

    @Test func planInsertionIndexPlacesCardBeforeLiveTailOrFinalReply() {
        let rows = [self.message("user", "帮我整理"), self.message("assistant", "整理好了")]
        #expect(planInsertionIndex(rows: rows, hasPlan: false, hasLiveTail: false) == nil)
        #expect(planInsertionIndex(rows: rows, hasPlan: true, hasLiveTail: true) == 2)
        #expect(planInsertionIndex(rows: rows, hasPlan: true, hasLiveTail: false) == 1)
        let pendingUserOnly = [self.message("user", "帮我整理")]
        #expect(planInsertionIndex(rows: pendingUserOnly, hasPlan: true, hasLiveTail: false) == 1)
    }

    @Test func toolStatusLabelReadsPinkieStatusAndPlanUpdate() {
        #expect(toolLabel("plan_update") == "正在更新计划")
        #expect(toolStatusLabel(name: "exec", args: ["pinkieStatus": "正在核对下周课表"]) == "正在核对下周课表")
        #expect(toolStatusLabel(name: "plan_update", args: nil) == "正在更新计划")
    }

    @Test func phoneWorkerPlanMatchesTheWireUUIDRegardlessOfClockSkew() async {
        let id = "ABCDEF10-0000-4000-8000-000000000000"
        let room = "agent:main:subagent:pinkie-phone:work-" + id.lowercased()
        let pc = FakeComputer()
        pc.answers["pinkie.plan.get"] = """
        {"plan":{"sessionKey":"\(room)","runId":"\(id.lowercased())","updatedAt":1,"items":[{"text":"整理"}]}}
        """
        let store = PinkieWorkPlanStore(request: pc.request)
        store.beginDirectTask(sessionKey: room, id: id, startedAt: 1000)
        await store.refresh(sessionKey: room)
        #expect(store.directPlan(taskKey: id)?.items.first?.text == "整理")
        #expect(store.directPlan(taskKey: id + ":worker", settledAt: 1200) != nil)
        #expect(store.directPlan(taskKey: "other") == nil)
    }

    @Test func noPreviousPlanOnFreshDispatchOrLateReceipt() async {
        let room = "agent:main:pinkie-phone"
        func snapshot(_ stamp: Int64, room: String = "agent:main:pinkie-phone") -> String {
            """
            {"plan":{"sessionKey":"\(room)","updatedAt":\(stamp),"items":[{"text":"任务 \(stamp)"}]}}
            """
        }
        let pc = FakeComputer()
        let store = PinkieWorkPlanStore(request: pc.request)
        pc.answers["pinkie.plan.get"] = snapshot(100)
        await store.refresh(sessionKey: room)
        store.beginDirectTask(sessionKey: room, id: "task", startedAt: 200)
        #expect(store.directPlan(taskKey: "task") == nil)
        pc.answers["pinkie.plan.get"] = snapshot(150)
        await store.refresh(sessionKey: room)
        #expect(store.directPlan(taskKey: "task") == nil)
        pc.answers["pinkie.plan.get"] = snapshot(201, room: "other")
        await store.refresh(sessionKey: room)
        #expect(store.directPlan(taskKey: "task") == nil)
        pc.answers["pinkie.plan.get"] = snapshot(210)
        await store.refresh(sessionKey: room)
        #expect(store.directPlan(taskKey: "task") != nil)
        #expect(store.directPlan(taskKey: "task:message", settledAt: 230) != nil)
        #expect(store.directPlan(taskKey: "task2:message", settledAt: 230) == nil)
        pc.answers["pinkie.plan.get"] = snapshot(250)
        await store.refresh(sessionKey: room)
        #expect(store.directPlan(taskKey: "task:message", settledAt: 230) == nil)
        store.beginDirectTask(sessionKey: room, id: "next", startedAt: 240)
        #expect(store.directPlan(taskKey: "next") == nil)
    }

    @Test func progressCountsOnlyCompletedStepsEvenWhenPausedOrEmpty() {
        var plan = PinkieWorkPlan(items: [])
        #expect(plan.progressFraction == 0 && !plan.isFinished)
        plan.items = ["completed", "in_progress", "pending"].map {
            PinkieWorkPlanItem(id: $0, text: $0, status: $0)
        }
        #expect(plan.progressFraction == 1.0 / 3.0 && !plan.isFinished)
        for index in plan.items.indices { plan.items[index].status = "completed" }
        #expect(plan.progressFraction == 1 && plan.isFinished)
    }

    @Test func planStoreFetchesParsesLiveArgsAndHandlesUnsupportedGateway() async throws {
        let pc = FakeComputer()
        pc.answers["pinkie.plan.get"] = """
        {"plan":{"title":"整理课表","explanation":"同步并核对下周安排","items":[
          {"id":"1","text":"读取教务课表","status":"completed"},
          {"id":"2","text":"同步到电脑端","status":"in_progress"}
        ],"sessionKey":"agent:main:pinkie-phone"}}
        """
        let store = PinkieWorkPlanStore(request: pc.request)
        await store.refresh(sessionKey: "agent:main:pinkie-phone")
        let plan = try #require(store.plan)
        #expect(plan.title == "整理课表")
        #expect(plan.doneCount == 1 && plan.totalCount == 2 && !plan.isFinished)

        let live = try #require(PinkieWorkPlan.fromToolArgs([
            "title": "整理课表",
            "items": [
                ["id": "1", "text": "读取教务课表", "status": "completed"],
                ["id": "2", "text": "同步到电脑端", "status": "completed"],
            ],
        ], sessionKey: "agent:main:pinkie-phone"))
        #expect(live.isFinished)
        #expect(live.headline.contains("2 项都完成了"))

        store.select(sessionKey: "agent:main:other")
        #expect(store.plan == nil)

        let oldGateway = PinkieWorkPlanStore { _, _, _ in
            throw PinkieProblem(text: "unknown method: pinkie.plan.get", code: "INVALID_REQUEST")
        }
        await oldGateway.refresh(sessionKey: "agent:main:pinkie-phone")
        #expect(oldGateway.supported == false)
        #expect(oldGateway.plan == nil)
    }
}
