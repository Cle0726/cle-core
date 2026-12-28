import Foundation
import Testing
@testable import Pinkie

@MainActor
struct PhoneTodosTests {
    @Test func localCalendar() throws {
        var calendar = Calendar.gregorian
        calendar.timeZone = try #require(TimeZone(identifier: "America/Los_Angeles"))
        #expect(throws: PinkieProblem.self) { try TodoTime.parse("2027-03-14 02:30", calendar: calendar) }
        let day = try TodoTime.parse("2027-03-14", calendar: calendar).0
        let reminders = TodoTime.reminders(day, false, 0, calendar: calendar)
        #expect(reminders.map { TodoTime.formatter(true, calendar).string(from: TodoTime.date($0)) } == ["2027-03-13 20:00", "2027-03-14 09:00"])
        let before = try TodoTime.parse("2026-12-31 23:59", calendar: calendar).0
        let prompt = buildDirectSystemPrompt(timetable: Timetable(), now: TodoTime.date(before), calendar: calendar)
        #expect(prompt.contains("周四") && prompt.contains("明天是2027-01-01"))
        let midnight = try TodoTime.parse("2027-01-01 00:00", calendar: calendar).0
        #expect(TodoTime.formatter(true, calendar).string(from: TodoTime.date(midnight - 60000)) == "2026-12-31 23:59")
    }

    @Test func marksScopeAndInterruptedSync() async throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = PhoneTodos(now: { 1 })
        store.bind(dir)
        for mark in ["<todo>", "</todo>", "<remember>", "</remember>"] {
            for n in 1...mark.count { #expect(PhoneLocal.visible("好" + mark.prefix(n)) == "好") }
        }
        #expect(store.keepFrom("记下了。\n<todo>{}</todo>") == "没记上。")
        #expect(store.keepFrom("好\n<todo>{\"title\":\"作业\"}</todo>") == "好")
        let id = try #require(store.items.first?.id)
        await store.sync { _, _, _ in throw CancellationError() }
        store.bind(nil)
        #expect(store.items.isEmpty)
        store.bind(dir)
        let removed = try #require(try store.remove(id))
        #expect(store.items.isEmpty)
        #expect(try store.undo(removed))
        #expect(store.items.first?.title == "作业")
        let list = Data(#"{"items":[{"id":"one","title":"作业","note":"","due":0,"timed":false,"doneAt":0,"remind":[]}],"done":[]}"#.utf8)
        for _ in 0..<2 { await store.sync { _, _, _ in list } }
        #expect(store.items.count == 1)
        #expect(store.items.first?.remoteId == "one")
    }

    @Test func malformedActionKeepsTheAnswerWithoutClaimingSuccess() {
        let store = PhoneTodos()
        #expect(store.keepFrom("明天是周二。\n<todo>{}</todo>") == "明天是周二。")
        #expect(store.keepFrom("明天是周二。 已记下了。\n<todo>{") == "明天是周二。\n没记上。")
        #expect(store.keepFrom("可以记下这个公式。") == "可以记下这个公式。")
        #expect(store.items.isEmpty && store.lastSaved.isEmpty)
    }

    @Test func oneReplyIsOneDurableChange() {
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = PhoneTodos()
        store.bind(dir)
        var writes = 0
        store.onChange = { _ in writes += 1 }
        let first = #"<todo>{"title":"一"}</todo>"#
        let second = #"<todo>{"title":"二"}</todo>"#
        _ = store.keepFrom(first + "\n<todo>{}</todo>")
        #expect(writes == 0)
        _ = store.keepFrom(first + "\n" + second)
        #expect(writes == 1)
        #expect(store.lastSaved.count == 2)
        let reopened = PhoneTodos()
        reopened.bind(dir)
        #expect(Set(reopened.items.map { $0.title }) == Set(["一", "二"]))
    }

    @Test func sameTitleAtDifferentTimesOnlyHidesTheDeliveredLine() throws {
        let at = try TodoTime.parse("2027-03-01 13:00").0
        let due = try TodoTime.parse("2027-03-01 15:00").0
        let item = Todo(fields: TodoFields(title: "作业", due: due, timed: true, remind: [at]), createdAt: 1)
        let card = PinkieCard(id: "card", kind: "notice", title: "两件事", body: "作业：今天 15:00截止\n作业：明天 15:00截止", at: at)
        let shown = TodoNotifications.filter(card, items: [item], delivered: ["todo-\(item.id)-\(at)"])
        #expect(shown?.body == "作业：明天 15:00截止")
        #expect(TodoNotifications.filter(card, items: [item], delivered: []) == card)
    }
}
