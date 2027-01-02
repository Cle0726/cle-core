import Foundation
import Testing
@testable import Pinkie

/// A computer that answers by the line it was asked.
private final class RoomComputer: @unchecked Sendable {
    var asked: [String] = []
    var answer: @Sendable (String) throws -> String = { _ in "{}" }

    var request: PinkieRequest {
        { method, params, _ in
            let line = "\(method) \(params)"
            self.asked.append(line)
            return try Data(self.answer(line).utf8)
        }
    }
}

@MainActor
struct RoomListTests {
    private let pc = RoomComputer()

    private nonisolated func listed(_ rows: String...) -> String { #"{"rooms":[\#(rows.joined(separator: ","))]}"# }
    private nonisolated func row(_ key: String, _ title: String, _ at: Int = 1, _ extra: String = "") -> String {
        #"{"key":"\#(key)","title":"\#(title)","updatedAt":\#(at)\#(extra)}"#
    }

    @Test func currentAndArchivedAreBothListedNewestFirst() async throws {
        self.pc.answer = { line in
            line.contains("archived")
                ? self.listed(self.row("c", "旧", 5, #","archived":true"#))
                : self.listed(self.row("a", "港赛", 1), self.row("b", "作业", 9, #","state":"working""#))
        }
        let rooms = PinkieRooms(request: self.pc.request)
        try await rooms.refresh()
        #expect(rooms.rooms.map(\.key) == ["b", "c", "a"])
        #expect(rooms.support == .yes)
        #expect(rooms.current.first?.stateLabel == "在干活")
    }

    @Test func remoteLightFollowsOnlyTheCurrentWorkingRoomUntilItStops() async throws {
        self.pc.answer = { line in
            line.contains("archived")
                ? self.listed(self.row("c", "旧", 5, #","archived":true,"state":"working""#))
                : self.listed(self.row("a", "作业", 1, #","state":"working""#), self.row("b", "闲聊"))
        }
        let rooms = PinkieRooms(request: self.pc.request)
        try await rooms.refresh()
        let idle = try await rooms.confirmWorking("b")
        let archived = try await rooms.confirmWorking("c")
        #expect(!idle && !archived && self.pc.asked.count == 2)
        let active = try await rooms.confirmWorking("a")
        #expect(active)
        self.pc.answer = { _ in self.listed(self.row("a", "作业", 2, #","state":"waiting""#)) }
        let waiting = try await rooms.confirmWorking("a")
        let again = try await rooms.confirmWorking("a")
        #expect(!waiting && !again && rooms.room("a")?.waiting == true)
        #expect(self.pc.asked.count == 4)
    }

    @Test func anOldComputerIsNotAnError() async throws {
        self.pc.answer = { _ in throw PinkieProblem(text: "unknown method: pinkie.rooms.list", code: "INVALID_REQUEST") }
        let rooms = PinkieRooms(request: self.pc.request)
        try await rooms.refresh()
        #expect(rooms.support == .no)
        #expect(rooms.rooms.isEmpty)
    }

    @Test func newChatDoesNotClaimAUserTitle() async throws {
        let rooms = PinkieRooms(request: self.pc.request)
        self.pc.answer = { _ in #"{"room":{"key":"k","title":"新对话"}}"# }
        let first = try await rooms.createForTopic(phoneMain: "agent:main:pinkie-phone")
        #expect(first.key == "k")
        #expect(self.pc.asked == [#"pinkie.rooms.create {"autoTitle":true}"#])
        self.pc.answer = { _ in throw PinkieProblem(text: "给子聊天起个名字。") }
        let legacy = try await rooms.createForTopic(phoneMain: "agent:main:pinkie-phone")
        #expect(phoneChat(legacy.key))
        self.pc.answer = { _ in throw PinkieProblem(text: "请求超时") }
        await #expect(throws: PinkieProblem.self) {
            _ = try await rooms.createForTopic(phoneMain: "agent:main:pinkie-phone")
        }
    }

    @Test func lateTopicPreservesOtherRoomFieldsAndStopsRefreshing() async throws {
        let rooms = PinkieRooms(request: self.pc.request)
        self.pc.answer = { _ in #"{"room":{"key":"k","title":"新对话","unread":true}}"# }
        _ = try await rooms.createForTopic(phoneMain: "agent:main:pinkie-phone")
        self.pc.answer = { _ in self.listed(self.row("k", "旅行计划")) }
        try await rooms.refreshTopic("k")
        try await rooms.refreshTopic("k")
        #expect(rooms.room("k")?.title == "旅行计划")
        #expect(rooms.room("k")?.unread == true)
        #expect(self.pc.asked.count == 2)
    }

    @Test func readingClearsTheDotOnceAndRemovingTakesTheRowAway() async throws {
        self.pc.answer = { line in
            if line.hasPrefix("pinkie.rooms.change") { return #"{"room":null}"# }
            return line.contains("archived") ? self.listed() : self.listed(self.row("a", "港赛", 1, #","unread":true"#))
        }
        let rooms = PinkieRooms(request: self.pc.request)
        try await rooms.refresh()
        self.pc.asked = []
        try await rooms.read("a")
        try await rooms.read("a")
        #expect(self.pc.asked == [#"pinkie.rooms.change {"action":"read","key":"a"}"#])
        try await rooms.remove("a")
        #expect(rooms.rooms.isEmpty)
    }

    @Test func onlyKnownChatsStayLinks() {
        let rooms = [PinkieRoom(key: "agent:main:pinkie-phone-1", title: "港赛")]
        let text = "[别的](pinkie://room/gone) 和 [港赛](pinkie://room/agent:main:pinkie-phone-1) 还有 [网页](https://example.com)"
        #expect(plainUnknownRooms(text, rooms: rooms) == "别的 和 [港赛](pinkie://room/agent:main:pinkie-phone-1) 还有 [网页](https://example.com)")
        #expect(roomKey(of: "pinkie://other/1") == nil)
    }
}
