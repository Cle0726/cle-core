import Foundation
import OpenClawChatUI
import OpenClawKit
import Testing
@testable import Pinkie

private actor Desk {
    private(set) var sent: [[OpenClawChatAttachmentPayload]] = []
    func take(_ files: [OpenClawChatAttachmentPayload]) { self.sent.append(files) }
}

private struct Wire: OpenClawChatTransport {
    let desk: Desk

    func requestHistory(sessionKey: String) async throws -> OpenClawChatHistoryPayload {
        OpenClawChatHistoryPayload(sessionKey: sessionKey, sessionId: "session-1", messages: [], thinkingLevel: "off")
    }

    func sendMessage(sessionKey _: String, message _: String, thinking _: String, idempotencyKey: String, attachments: [OpenClawChatAttachmentPayload]) async throws -> OpenClawChatSendResponse {
        await self.desk.take(attachments)
        return try JSONDecoder().decode(OpenClawChatSendResponse.self, from: Data(#"{"runId":"\#(idempotencyKey)","status":"started"}"#.utf8))
    }

    func requestHealth(timeoutMs _: Int) async throws -> Bool { true }

    func events() -> AsyncStream<OpenClawChatTransportEvent> { AsyncStream { $0.finish() } }
}

/// Files other than pictures: what the computer takes goes out, what it would not take is said on the phone.
@MainActor
struct FilesTests {
    private let desk = Desk()

    private func chat() -> OpenClawChatViewModel {
        OpenClawChatViewModel(sessionKey: "agent:main:main", transport: Wire(desk: self.desk), keepsUnsentDraft: true)
    }

    private func file(_ name: String, _ data: Data) throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = folder.appendingPathComponent(name)
        try data.write(to: url)
        return url
    }

    private func megabytes(_ count: Int, _ name: String) -> PickedFile {
        .ready(name: name, mimeType: "application/zip", data: Data(count: count * 1024 * 1024))
    }

    @Test func aFileIsReadAsItIs() throws {
        let url = try self.file("报告.pdf", Data("abc".utf8))
        #expect(readPickedFiles([url]) == [PickedFile.ready(name: "报告.pdf", mimeType: "application/pdf", data: Data("abc".utf8))])
    }

    @Test func anEmptyFileIsRefusedBecauseTheComputerWouldDropItWithoutAWord() throws {
        let url = try self.file("空.txt", Data())
        #expect(readPickedFiles([url]) == [PickedFile.refused(name: "空.txt", problem: .empty)])
    }

    @Test func whatCannotGoIsRefused() throws {
        let big = try self.file("片子.mp4", Data(count: FileLimit.messageBytes + 1))
        let broken = try self.file("坏图.png", Data("abc".utf8))
        let gone = big.deletingLastPathComponent().appendingPathComponent("没有.pdf")
        let expected: [PickedFile] = [
            .refused(name: "片子.mp4", problem: .tooBig),
            .refused(name: "坏图.png", problem: .unreadable),
            .refused(name: "没有.pdf", problem: .unreadable),
        ]
        #expect(readPickedFiles([big, broken, gone]) == expected)
    }

    @Test func onlySoManyAtOnce() throws {
        let url = try self.file("a.txt", Data("abc".utf8))
        let read = readPickedFiles(Array(repeating: url, count: FileLimit.picked + 1))
        #expect(read.count == FileLimit.picked + 1)
        #expect(read.first == PickedFile.ready(name: "a.txt", mimeType: "text/plain", data: Data("abc".utf8)))
        #expect(read.last == PickedFile.refused(name: "a.txt", problem: .tooMany))
    }

    @Test func aRefusedFileIsNamed() {
        let chat = self.chat()
        let line = addFiles([.ready(name: "a.txt", mimeType: "text/plain", data: Data("abc".utf8)), .refused(name: "空.txt", problem: .empty)], to: chat)
        #expect(chat.attachments.map(\.fileName) == ["a.txt"])
        #expect(line == "「空.txt」没加上：文件是空的。")
    }

    @Test func oneMessageCarriesNoMoreThanItsLimitInAll() {
        let chat = self.chat()
        let first = addFiles([self.megabytes(6, "a.zip")], to: chat)
        #expect(first == nil)
        let line = addFiles([self.megabytes(6, "b.zip"), self.megabytes(6, "c.zip")], to: chat)
        // Names only: a failure that printed the files themselves would run for an hour.
        let names = chat.attachments.map(\.fileName)
        #expect(names == ["a.zip"])
        #expect(line == "「b.zip」等 2 个没加上：一次最多发 10 MB。")
    }

    @Test func aDraftOverTheLimitIsNotSent() async throws {
        let chat = self.chat()
        // Files picked while a failing send waited end up next to those it gave back.
        for name in ["a.zip", "b.zip"] {
            chat.attachments.append(OpenClawPendingAttachment(url: nil, data: Data(count: 6 * 1024 * 1024), fileName: name, mimeType: "application/zip", preview: nil))
        }
        let held = sendDraft(chat)
        #expect(held != nil)
        try await Task.sleep(for: .milliseconds(300))
        let kept = chat.attachments.count
        #expect(kept == 2)
        let sends = await self.desk.sent.count
        #expect(sends == 0)
    }

    @Test func aFileGoesOutAsAFile() async throws {
        let chat = self.chat()
        chat.load()
        for _ in 0..<500 where chat.isLoading || !chat.healthOK { try await Task.sleep(for: .milliseconds(10)) }
        let url = try self.file("报告.pdf", Data("abc".utf8))
        let refused = addFiles(readPickedFiles([url]), to: chat)
        #expect(refused == nil)
        #expect(chat.attachments.count == 1)

        let held = sendDraft(chat)
        #expect(held == nil)
        var sent: [[OpenClawChatAttachmentPayload]] = []
        for _ in 0..<200 {
            sent = await self.desk.sent
            if !sent.isEmpty { break }
            try await Task.sleep(for: .milliseconds(10))
        }

        let expected = OpenClawChatAttachmentPayload(type: "file", mimeType: "application/pdf", fileName: "报告.pdf", content: "YWJj")
        #expect(sent == [[expected]])
        let mine = chat.messages.filter { $0.role == "user" }.map { sentFiles($0) }
        #expect(mine == [["报告.pdf"]])
    }

    @Test func aRefusalSaysWhatToDo() {
        #expect(unsentLine(refused: true, hasFile: true) == "没发出去，去掉文件再试。")
        #expect(unsentLine(refused: true, hasFile: false) == "没发出去，请重试。")
        #expect(unsentLine(refused: false, hasFile: true) == "没发出去，连上电脑后再发。")
    }

    @Test func aSentFileKeepsItsPlaceInTheConversation() throws {
        // The way the computer keeps it: under a name of its own, on Windows with backslashes.
        let row = #"""
        {"role":"user","content":[{"type":"text","text":"See attached."}],
         "MediaPaths":["C:\\Users\\me\\media\\inbound\\报告---0f8fad5b-d9cb-469f-a165-70867728950e.pdf","/media/inbound/p.jpg"],
         "MediaTypes":["application/pdf","image/jpeg"]}
        """#
        let message = try JSONDecoder().decode(OpenClawChatMessage.self, from: Data(row.utf8))
        #expect(sentFiles(message) == ["报告.pdf"])
        #expect(caption("See attached.", with: ["报告.pdf"]).isEmpty)
        #expect(caption("看看", with: ["报告.pdf"]) == "看看")
        #expect(caption("See attached.", with: []) == "See attached.")
    }

    @Test func picturesAndPinkiesOwnMessagesNameNoFile() {
        func names(_ role: String, _ mimeType: String) -> [String] {
            sentFiles(OpenClawChatMessage(role: role, content: [OpenClawChatMessageContent(type: "file", text: nil, mimeType: mimeType, fileName: "a", content: nil)], timestamp: nil))
        }
        #expect(names("user", "text/csv") == ["a"])
        #expect(names("user", "image/jpeg").isEmpty)
        #expect(names("assistant", "text/csv").isEmpty)
    }

    @Test func aBigMessageGetsTheTimeItNeeds() {
        #expect(IOSGatewayChatTransport.chatSendTimeoutSeconds(paramsBytes: 100) == 35)
        // 10 MB, as text, over a one-megabit line.
        #expect(IOSGatewayChatTransport.chatSendTimeoutSeconds(paramsBytes: 14_000_000) >= 140)
    }
}
