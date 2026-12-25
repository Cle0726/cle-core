import Foundation
import OpenClawChatUI
import Testing
@testable import Pinkie

/// A computer that can turn down one kind of request.
private final class PickyComputer: @unchecked Sendable {
    var asked: [String] = []
    var problems: [String: PinkieProblem] = [:]

    var chats: PinkieChats {
        PinkieChats { method, params, _ in
            let line = "\(method) \(params)"
            self.asked.append(line)
            if let problem = self.problems[line] { throw problem }
            return Data("{}".utf8)
        }
    }
}

@MainActor
struct ChatListTests {
    private let pc = PickyComputer()
    private let key = "agent:main:dashboard:x"
    private var archive: String { #"sessions.patch {"archived":true,"key":"\#(self.key)"}"# }
    private var delete: String { #"sessions.delete {"archivedOnly":true,"deleteTranscript":true,"key":"\#(self.key)"}"# }
    private var putBack: String { #"sessions.patch {"archived":false,"key":"\#(self.key)"}"# }

    private func refusal(_ text: String) -> PinkieProblem { PinkieProblem(text: text, code: "INVALID_REQUEST") }

    private func problem(_ work: @MainActor () async throws -> Void) async -> String? {
        do { try await work() } catch { return (error as? PinkieProblem)?.text ?? "\(error)" }
        return nil
    }

    @Test func renamingSendsOnlyTheNameSoAPhoneMayDoIt() async throws {
        try await self.pc.chats.rename(self.key, to: "  找比赛 ")
        #expect(self.pc.asked == [#"sessions.patch {"key":"\#(self.key)","label":"找比赛"}"#])
    }

    @Test func aRefusedNameIsExplainedInChinese() async {
        let line = #"sessions.patch {"key":"\#(self.key)","label":"找比赛"}"#
        self.pc.problems = [line: self.refusal("label already in use: 找比赛")]
        let taken = await self.problem { try await self.pc.chats.rename(self.key, to: "找比赛") }
        #expect(taken == "已经有同名的对话了。")
        self.pc.problems = [line: self.refusal("invalid label")]
        let odd = await self.problem { try await self.pc.chats.rename(self.key, to: "找比赛") }
        #expect(odd == "没有改成，请再试一次。")
    }

    @Test func deletingArchivesFirstBecauseAPhoneMayOnlyDeleteArchivedChats() async throws {
        try await self.pc.chats.delete(self.key)
        #expect(self.pc.asked == [self.archive, self.delete])
    }

    @Test func aChatThatIsWorkingIsNotDeleted() async {
        self.pc.problems = [self.archive: self.refusal("Cannot archive a session with an active run.")]
        let said = await self.problem { try await self.pc.chats.delete(self.key) }
        #expect(said == "它正在干活，停下来再删。")
        #expect(self.pc.asked == [self.archive])
    }

    @Test func aRefusedDeletePutsTheChatBack() async {
        self.pc.problems = [self.delete: self.refusal("Session changed before deletion. Retry.")]
        let said = await self.problem { try await self.pc.chats.delete(self.key) }
        #expect(said == "没有删掉，请再试一次。")
        #expect(self.pc.asked == [self.archive, self.delete, self.putBack])
    }

    @Test func aDeleteWithNoAnswerDoesNotBringAnEmptyChatBack() async {
        self.pc.problems = [self.delete: PinkieProblem(text: "电脑没有连上，请稍后再试。")]
        let said = await self.problem { try await self.pc.chats.delete(self.key) }
        #expect(said == "电脑没有连上，请稍后再试。")
        #expect(self.pc.asked == [self.archive, self.delete])
    }

    @Test func anArchiveWithNoAnswerIsUndone() async {
        self.pc.problems = [self.archive: PinkieProblem(text: "电脑没有连上，请稍后再试。")]
        let said = await self.problem { try await self.pc.chats.delete(self.key) }
        #expect(said == "电脑没有连上，请稍后再试。")
        #expect(self.pc.asked == [self.archive, self.putBack])
    }

    private func entry(_ key: String, _ at: Double, _ name: String? = nil) throws -> OpenClawChatSessionEntry {
        var fields: [String: Any] = ["key": key, "updatedAt": at]
        if let name { fields["displayName"] = name }
        return try JSONDecoder().decode(OpenClawChatSessionEntry.self, from: Data(jsonText(fields).utf8))
    }

    @Test func searchLooksAtTheNamesOnTheRows() throws {
        let main = "agent:main:main"
        let known = try [self.entry(main, 1), self.entry("agent:main:dashboard:a", 5, "找比赛"), self.entry("agent:main:dashboard:b", 4, "Excel 表格")]
        // The computer also matches keys and models, and reaches chats that are not on the phone yet.
        let found = try [self.entry("agent:main:dashboard:c", 3, "改 excel 公式"), self.entry("agent:main:dashboard:b", 4, "Excel 表格"), self.entry("agent:main:dashboard:d", 2, "聊天")]
        func keys(_ query: String) -> [String] {
            searchSessions(known, found: found, query: query, mainKey: main).map { String($0.key.split(separator: ":").last ?? "") }
        }
        #expect(keys(" ") == ["main", "a", "b"])
        #expect(keys(" excel ") == ["b", "c"])
        #expect(keys("pinkie") == ["main"])
        #expect(keys("dashboard").isEmpty)
    }

    @Test func mainConversationsCannotBeDeleted() {
        #expect(canDeleteSession("agent:main:dashboard:a", mainKey: "agent:main:main"))
        #expect(!canDeleteSession("agent:main:main", mainKey: "agent:main:main"))
        #expect(!canDeleteSession("agent:study:main", mainKey: "agent:main:main"))
        #expect(!canDeleteSession("agent:main:home", mainKey: "agent:main:home"))
    }
}
