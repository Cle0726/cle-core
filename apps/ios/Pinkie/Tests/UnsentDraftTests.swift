import Foundation
import OpenClawChatUI
import OpenClawKit
import Testing

private struct LineDropped: Error {}

/// A stand-in computer whose line can be cut, also in the middle of a send.
private actor Computer {
    private(set) var online = true
    private(set) var keys: [String] = []
    /// Health questions and send attempts: shows that a press of the button was acted on.
    private(set) var touches = 0
    private var history: [AnyCodable] = []
    private var dropNextSend = false
    private var failNextRun = false
    private var whileSending: (@Sendable () async -> Void)?

    func cut() { self.online = false }
    func restore() { self.online = true }
    func dropTheNextSend() { self.dropNextSend = true }
    func failTheNextRun() { self.failNextRun = true }
    func during(_ work: @escaping @Sendable () async -> Void) { self.whileSending = work }

    /// The computer got the message after all.
    func remember(userText: String, key: String) {
        self.history = [AnyCodable([
            "role": "user",
            "content": [["type": "text", "text": userText]],
            "timestamp": 1,
            "idempotencyKey": "\(key):user",
        ] as [String: Any])]
    }

    func ask() throws -> [AnyCodable] {
        guard self.online else { throw LineDropped() }
        return self.history
    }

    func health() -> Bool {
        self.touches += 1
        return self.online
    }

    func take(_ key: String) async throws -> String {
        self.touches += 1
        guard self.online else { throw OpenClawChatTransportSendError.notDispatched }
        self.keys.append(key)
        await self.whileSending?()
        if self.dropNextSend {
            self.dropNextSend = false
            self.online = false
            throw LineDropped()
        }
        let status = self.failNextRun ? "error" : "started"
        self.failNextRun = false
        return status
    }
}

private struct Line: OpenClawChatTransport {
    let computer: Computer

    func requestHistory(sessionKey: String) async throws -> OpenClawChatHistoryPayload {
        OpenClawChatHistoryPayload(sessionKey: sessionKey, sessionId: "session-1", messages: try await self.computer.ask(), thinkingLevel: "off")
    }

    func sendMessage(sessionKey _: String, message _: String, thinking _: String, idempotencyKey: String, attachments _: [OpenClawChatAttachmentPayload]) async throws -> OpenClawChatSendResponse {
        let status = try await self.computer.take(idempotencyKey)
        return try JSONDecoder().decode(OpenClawChatSendResponse.self, from: Data(#"{"runId":"\#(idempotencyKey)","status":"\#(status)"}"#.utf8))
    }

    func requestHealth(timeoutMs _: Int) async throws -> Bool { await self.computer.health() }

    func events() -> AsyncStream<OpenClawChatTransportEvent> { AsyncStream { $0.finish() } }
}

/// A message the computer does not have yet stays in the composer, and reaches it once.
@MainActor
struct UnsentDraftTests {
    private let computer = Computer()

    private func until(_ done: @MainActor () async -> Bool) async throws {
        for _ in 0..<500 {
            if await done() { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        Issue.record("timed out")
    }

    private func loaded() async throws -> OpenClawChatViewModel {
        let chat = OpenClawChatViewModel(sessionKey: "agent:main:main", transport: Line(computer: self.computer), keepsUnsentDraft: true)
        chat.load()
        try await self.until { !chat.isLoading && chat.healthOK }
        return chat
    }

    /// One press of the send button, through to the end of whatever it started.
    private func press(_ chat: OpenClawChatViewModel) async throws {
        let before = await self.computer.touches
        chat.send()
        try await self.until {
            let touched = await self.computer.touches > before
            return touched && !chat.isSending
        }
        try await Task.sleep(for: .milliseconds(100))
    }

    private func reconnect(_ chat: OpenClawChatViewModel) async throws {
        await self.computer.restore()
        chat.refresh()
        try await self.until { !chat.isLoading && chat.healthOK }
    }

    private func picture() -> OpenClawPendingAttachment {
        OpenClawPendingAttachment(url: nil, data: Data([1, 2, 3]), fileName: "photo.jpg", mimeType: "image/jpeg", preview: nil)
    }

    private func mine(_ chat: OpenClawChatViewModel) -> [OpenClawChatMessage] {
        chat.messages.filter { $0.role == "user" }
    }

    @Test func withNoComputerTheDraftStaysAndSaysSo() async throws {
        let chat = try await self.loaded()
        await self.computer.cut()
        chat.input = "帮我查一下"
        chat.attachments = [self.picture()]

        try await self.press(chat)

        #expect(chat.input == "帮我查一下")
        #expect(chat.attachments.count == 1)
        #expect(chat.unsentDraft != nil)
        #expect(self.mine(chat).isEmpty)
    }

    @Test func aLineDroppedMidSendKeepsTheDraftAndShowsNothingAsSent() async throws {
        let chat = try await self.loaded()
        await self.computer.dropTheNextSend()
        chat.input = "帮我查一下"

        try await self.press(chat)

        #expect(chat.input == "帮我查一下")
        #expect(chat.unsentDraft != nil)
        #expect(self.mine(chat).isEmpty)
    }

    @Test func sendingItAgainCarriesTheSameKey() async throws {
        let chat = try await self.loaded()
        await self.computer.dropTheNextSend()
        chat.input = "帮我查一下"
        try await self.press(chat)

        // Pressed once more before the line is back: still there, and still the same message.
        try await self.press(chat)
        #expect(chat.input == "帮我查一下")
        try await self.reconnect(chat)
        try await self.press(chat)

        let keys = await self.computer.keys
        #expect(keys.count == 2)
        #expect(keys.first == keys.last)
        #expect(chat.input.isEmpty)
        #expect(chat.unsentDraft == nil)
    }

    @Test func aMessageThatDidArriveLeavesTheComposer() async throws {
        let chat = try await self.loaded()
        await self.computer.dropTheNextSend()
        chat.input = "帮我查一下"
        chat.attachments = [self.picture()]
        try await self.press(chat)
        #expect(chat.input == "帮我查一下")

        let keys = await self.computer.keys
        let key = try #require(keys.first)
        await self.computer.remember(userText: "帮我查一下", key: key)
        try await self.reconnect(chat)

        #expect(chat.input.isEmpty)
        #expect(chat.attachments.isEmpty)
        #expect(chat.unsentDraft == nil)
    }

    @Test func wordsTypedWhileAFailingSendWaitedAreKeptWithIt() async throws {
        let chat = try await self.loaded()
        await self.computer.during { await MainActor.run { chat.input = "第二句" } }
        await self.computer.dropTheNextSend()
        chat.input = "第一句"

        try await self.press(chat)

        #expect(chat.input == "第一句\n第二句")
    }

    @Test func aRunThatNeverStartedGivesTheDraftBack() async throws {
        let chat = try await self.loaded()
        await self.computer.failTheNextRun()
        chat.input = "帮我查一下"

        try await self.press(chat)

        #expect(chat.input == "帮我查一下")
        #expect(chat.unsentDraft != nil)
    }

    @Test func aSendTheComputerTakesEmptiesTheComposer() async throws {
        let chat = try await self.loaded()
        chat.input = "帮我查一下"
        chat.attachments = [self.picture()]

        try await self.press(chat)

        #expect(chat.input.isEmpty)
        #expect(chat.attachments.isEmpty)
        #expect(chat.unsentDraft == nil)
    }
}
