import SwiftUI
import Testing
import UIKit
@testable import Pinkie

private let shanghai: Calendar = {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "Asia/Shanghai")!
    return calendar
}()

private func at(_ text: String) throws -> Int64 { try TodoTime.parse(text, calendar: shanghai).0 }

private func item(_ title: String, _ due: Int64, done: Bool = false) -> Todo {
    Todo(fields: TodoFields(title: title, due: due, timed: due > 0, doneAt: done ? 1 : 0), createdAt: 1)
}

@Test func todoDaysAreSaidAsAPersonWould() throws {
    let now = TodoTime.date(try at("2026-12-29 10:00"))
    func say(_ text: String, timed: Bool = false) throws -> String { todoWhen(try at(text), timed: timed, now: now, calendar: shanghai) }
    #expect(todoWhen(0, timed: false, now: now, calendar: shanghai) == "")
    #expect(try say("2026-12-29") == "今天")
    #expect(try say("2026-12-30 18:00", timed: true) == "明天 18:00")
    #expect(try say("2026-12-28") == "昨天")
    // A Friday three days on.
    #expect(try say("2027-01-01") == "周五")
    #expect(try say("2027-01-05") == "1月5日")
    #expect(todoRowWhen("明天 18:00", showDay: false) == "18:00")
    #expect(todoRowWhen("明天", showDay: false) == "")
    #expect(todoRowWhen("周五", showDay: true) == "周五")
}

@Test func todoGroupsReadSoonestFirst() throws {
    let now = TodoTime.date(try at("2026-12-29 10:00"))
    let rows = [
        item("late", try at("2026-12-29 09:00")), item("tonight", try at("2026-12-29 20:00")),
        item("tomorrow", try at("2026-12-30 09:00")), item("soon", try at("2027-01-02 09:00")),
        item("far", try at("2027-02-01 09:00")), item("whenever", 0),
    ]
    let groups = groupTodos(rows, now: now, calendar: shanghai)
    #expect(groups.map(\.label) == ["过期了", "今天", "明天", "这几天", "以后", "没定时间"])
    #expect(groups.map(\.rows.count) == [1, 1, 1, 1, 1, 1])
}

@Test func theLatestDailyLetterIsReadFromTheChat() {
    let history = #"{"messages":[{"role":"user","content":"[Tue 2026-12-29] 【每日早报】写一份"},{"role":"assistant","content":[{"type":"text","text":"今天两节课"}],"timestamp":1},{"role":"user","content":"随便聊聊"},{"role":"assistant","content":"好的"},{"role":"user","content":[{"type":"text","text":"【每日晚报】"}]},{"role":"assistant","content":""},{"role":"assistant","content":"明天没课","timestamp":2}]}"#
    #expect(letterFromHistory(Data(history.utf8)) == DailyLetter(title: "晚报", body: "明天没课", time: 2))
    #expect(letterFromHistory(Data("{}".utf8)) == nil)
    #expect(deliveryClock("8", "5") == "08:05")
    #expect(deliveryClock("24", "00") == nil)
    #expect(deliveryClock("", "30") == nil)
}

@Test func onlyShortSlipsLieAskew() {
    #expect(abs(slipTilt(id: "a", text: "不吃香菜")) == 0.6)
    #expect(slipTilt(id: "a", text: String(repeating: "长", count: 31)) == 0)
}

@Test func aReminderCardFindsItsTodo() {
    let long = String(repeating: "长", count: 70)
    let rows = [item("交数学作业", 0), item(long, 0)]
    #expect(todoForNotice("交数学作业", rows) == rows[0].id)
    #expect(todoForNotice(String(repeating: "长", count: 60), rows) == rows[1].id)
    #expect(todoForNotice("3 件事快到时间了", rows) == "")
    #expect(todoForNotice("早报", rows) == nil)
}

@Test func todoEditorReadsBackWhatItWrote() throws {
    var draft = TodoDraft()
    #expect(draft.due(calendar: shanghai) == "")
    draft.date = shanghai.startOfDay(for: TodoTime.date(try at("2026-12-30 12:00")))
    #expect(draft.due(calendar: shanghai) == "2026-12-30")
    draft.time = 8 * 60 + 5
    #expect(draft.due(calendar: shanghai) == "2026-12-30 08:05")
    let again = TodoDraft(item("x", try at("2026-12-30 08:05")), calendar: shanghai)
    #expect(again.date == draft.date && again.time == draft.time)
}

@MainActor @Test func letterPapersHaveWhatTheyNeed() {
    for choice in LensLight.allCases {
        #expect(UIImage(named: choice.nightArtwork) != nil, "夜间底图没有打进包：\(choice.nightArtwork)")
    }
    #expect(UIFont(name: "PinkieSong-Regular", size: 17) != nil)
    #expect(UIFont(name: "PinkieSong-Bold", size: 17) != nil)
    #expect(UIFont(name: "CormorantGaramondLight-MediumItalic", size: 17) != nil)
    #expect(Song.covers("交数学作业 Math homework 12·29，下一件！🎉"))
    // One rare character takes the whole line to the system's face.
    #expect(!Song.covers("读《龘》"))
}
