import Foundation
import OpenClawChatUI
import OpenClawKit
import Testing

private struct LineDropped: Error {}

private let session = "agent:main:main"

/// A stand-in computer at work on one message: how its run is going can be changed, and its line cut.
private actor Busy {
    private var running = true
    private var answered = false
    private var online = true
    private(set) var key: String?
    private var asked: Double = 0
    private(set) var reads = 0

    func take(_ key: String) {
        self.key = key
        self.asked = Date().timeIntervalSince1970 * 1000
    }

    func finish(withReply: Bool) {
        self.running = false
        self.answered = withReply
    }

    func cut() { self.online = false }

    func history() throws -> OpenClawChatHistoryPayload {
        self.reads += 1
        guard self.online else { throw LineDropped() }
        var messages: [AnyCodable] = []
        if let key = self.key {
            messages.append(AnyCodable([
                "role": "user",
                "content": [["type": "text", "text": "帮我查一下"]],
                "timestamp": self.asked,
                "idempotencyKey": "\(key):user",
            ] as [String: Any]))
            if self.answered {
                messages.append(AnyCodable([
                    "role": "assistant",
                    "content": [["type": "text", "text": "查好了"]],
                    "timestamp": self.asked + 1000,
                ] as [String: Any]))
            }
        }
        return OpenClawChatHistoryPayload(
            sessionKey: session, sessionId: "session-1", messages: messages, thinkingLevel: "off",
            sessionInfo: OpenClawChatSessionInfo(hasActiveRun: self.running),
            inFlightRun: self.running ? self.key.map { OpenClawChatInFlightRun(runId: $0, text: "正在查") } : nil)
    }
}

private struct Wire: OpenClawChatTransport {
    let computer: Busy
    let stream: AsyncStream<OpenClawChatTransportEvent>

    func requestHistory(sessionKey _: String) async throws -> OpenClawChatHistoryPayload { try await self.computer.history() }

    func sendMessage(sessionKey _: String, message _: String, thinking _: String, idempotencyKey: String, attachments _: [OpenClawChatAttachmentPayload]) async throws -> OpenClawChatSendResponse {
        await self.computer.take(idempotencyKey)
        return try JSONDecoder().decode(OpenClawChatSendResponse.self, from: Data(#"{"runId":"\#(idempotencyKey)","status":"started"}"#.utf8))
    }

    func requestHealth(timeoutMs _: Int) async throws -> Bool { true }

    func events() -> AsyncStream<OpenClawChatTransportEvent> { self.stream }
}

/// Waiting for the computer goes on while it says it is working, and ends however else things turn out.
@MainActor
struct ChatWaitTests {
    private let computer = Busy()
    private let events = AsyncStream<OpenClawChatTransportEvent>.makeStream()

    private func until(_ done: @MainActor () async -> Bool) async throws {
        for _ in 0..<500 {
            if await done() { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        Issue.record("timed out")
    }

    /// A message sent and taken on by the computer; `wait` is how long the phone waits before asking again.
    private func waiting(_ wait: UInt64 = 300) async throws -> OpenClawChatViewModel {
        let chat = OpenClawChatViewModel(sessionKey: session, transport: Wire(computer: self.computer, stream: self.events.stream), pendingRunTimeoutMs: wait)
        chat.load()
        try await self.until { !chat.isLoading && chat.healthOK }
        chat.input = "帮我查一下"
        chat.send()
        try await self.until { chat.pendingRunCount == 1 && !chat.isSending }
        return chat
    }

    @Test func aRunTheComputerStillReportsKeepsBeingWaitedFor() async throws {
        let chat = try await self.waiting()
        let before = await self.computer.reads

        try await self.until { await self.computer.reads >= before + 3 }

        #expect(chat.pendingRunCount == 1)
        #expect(chat.errorText == nil)
    }

    @Test func aComputerThatStopsAnsweringEndsTheWait() async throws {
        let chat = try await self.waiting()

        await self.computer.cut()
        try await self.until { chat.pendingRunCount == 0 }

        #expect(chat.errorText?.hasPrefix("Timed out waiting") == true)
    }

    @Test func aRunTheComputerNoLongerReportsEndsTheWait() async throws {
        let chat = try await self.waiting()

        await self.computer.finish(withReply: false)
        try await self.until { chat.pendingRunCount == 0 }

        #expect(chat.errorText?.hasPrefix("Timed out waiting") == true)
    }

    @Test func aFinishedRunWhoseEndWasMissedIsNotCalledAFailure() async throws {
        let chat = try await self.waiting()

        await self.computer.finish(withReply: true)
        try await self.until { chat.pendingRunCount == 0 }

        #expect(chat.errorText == nil)
        #expect(chat.messages.last?.role == "assistant")
    }

    @Test func anAbortedRunEndsTheWait() async throws {
        // A wait too long to end by itself here: only the computer's word can stop it.
        let chat = try await self.waiting(60_000)
        let key = await self.computer.key
        let run = try #require(key)

        await self.computer.finish(withReply: false)
        self.events.continuation.yield(.chat(OpenClawChatEventPayload(runId: run, sessionKey: session, state: "aborted", message: nil, errorMessage: nil)))
        try await self.until { chat.pendingRunCount == 0 }

        #expect(chat.errorText == nil)
    }
}
