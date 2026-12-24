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

    static func api(_ answers: [String: (Int, String)]) -> PinkieAccountAPI {
        self.calls = []
        self.answers = answers
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [FakeWeb.self]
        return PinkieAccountAPI(base: URL(string: "https://pinkie.test")!, session: URLSession(configuration: configuration))
    }

    override class func canInit(with _: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let line = "\(self.request.httpMethod ?? "GET") \(self.request.url!.path())"
        Self.calls.append(Call(line: line, headers: self.request.allHTTPHeaderFields ?? [:]))
        let (status, text) = Self.answers[line] ?? (404, "{}")
        self.client?.urlProtocol(self, didReceive: HTTPURLResponse(url: self.request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        self.client?.urlProtocol(self, didLoad: Data(text.utf8))
        self.client?.urlProtocolDidFinishLoading(self)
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

    @Test func pointsAndAddresses() async throws {
        let api = FakeWeb.api(["GET /api/usage/token/": (200, #"{"data":{"user_quota":{"total_available":5000000}}}"#)])
        #expect(try await api.points(self.session) == 1000)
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
        #expect(PinkieInput.click(at, double: true).json == #"{"button":"left","count":2,"kind":"click","x":0.25,"y":0.5}"#)
        #expect(PinkieInput.scroll(at, dx: 3, dy: -72)?.json == #"{"amount":3,"direction":"down","kind":"scroll","x":0.25,"y":0.5}"#)
        #expect(PinkieInput.scroll(at, dx: 3, dy: 5) == nil)
        #expect(PinkieInput.keys("ctrl+c").json == #"{"keys":"ctrl+c","kind":"key"}"#)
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
}

struct ChatTests {
    @Test func notesFromTheComputerReadAsNotes() {
        #expect(automaticNote("【接着做】刚才电脑重启了\n原来的要求") == "重启后接着做")
        #expect(automaticNote("[Tue 2026-12-23 14:00 GMT+8] 【盯着】工作群有新内容。下面是原文") == "工作群有新内容")
        #expect(automaticNote("帮我盯着群") == nil)
        #expect(automaticNote("【回答碧琪的提问】先做哪个？\n我的选择：视频\n补充：快点") == "你选了：视频，补充：快点")
        #expect(automaticNote("【确认卡】「发邮件」用户同意了，只限这一次。先看一眼") == "「发邮件」你同意了，只限这一次")
        #expect(toolLabel("computer") == "正在操作电脑")
    }
}
