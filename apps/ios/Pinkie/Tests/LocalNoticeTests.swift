import Foundation
import Testing
@testable import Pinkie

struct LocalNoticeTests {
    @Test func relativeTimesRollOverButAmbiguousNoticesStayBlank() throws {
        let today = try #require(Day(year: 2027, month: 12, day: 31))
        #expect(LocalNotice.suggest("明天下午三点半到场", today: today) == "2028-01-01 15:30")
        #expect(LocalNotice.suggest("后天下午两点05分", today: today) == "2028-01-02 14:05")
        #expect(LocalNotice.suggest("今天上午9点", today: today) == "2027-12-31 09:00")
        for text in ["今天或明天上午9点", "明天上午十点或十一点", "明天 2027-12-31 10:00", "大后天15:00", "明天3点一刻"] {
            #expect(LocalNotice.suggest(text, today: today).isEmpty)
        }
    }

    @Test func aReplyIsNotProofThatAFileWasDelivered() {
        #expect(ComputerResult.forReply(" 文档未确认：没有提交。") == .failed)
        #expect(ComputerResult.forReply("请先核对。") == .replied)
    }

    @Test func boundsAndStrictDecoding() throws {
        #expect(try LocalNotice.decode(Data("\u{feff}通知\n".utf8)) == "通知")
        let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        try Data(repeating: 97, count: LocalNotice.limit).write(to: file)
        #expect(try LocalNotice.read(file).utf8.count == LocalNotice.limit)
        try Data(repeating: 97, count: LocalNotice.limit + 1).write(to: file)
        #expect(throws: PinkieProblem.self) { try LocalNotice.read(file) }
        for bytes in [Data([0]), Data([255]), Data()] {
            #expect(throws: PinkieProblem.self) { try LocalNotice.decode(bytes) }
        }
    }

    @Test func onlyOneExplicitTime() {
        #expect(LocalNotice.suggest("通知\n2027年9月8日 下午3：00") == "2027-09-08 15:00")
        #expect(LocalNotice.suggest("2027-09-08 15:00") == "2027-09-08 15:00")
        for text in ["本周三 15:00", "2027-02-29 15:00", "2027-09-08 15:00 或 16:00", "2027-09-08 或 2027-09-09 15:00"] {
            #expect(LocalNotice.suggest(text).isEmpty)
        }
        #expect(LocalNotice.review(Timetable(), "2027-09-08") == nil)
    }

    @Test func comparesOnlyStartAgainstRealLessons() throws {
        let course = Course(id: "art", name: "设计史", day: 3, start: "13:00", end: "14:00")
        let table = Timetable(semesterStart: "2027-09-06", courses: [course])
        #expect(LocalNotice.review(table, "2027-09-08 13:00")?.check == "开始时有课：设计史")
        #expect(LocalNotice.review(table, "2027-09-08 14:00")?.check == "活动开始时没有排课。")
        #expect(LocalNotice.review(table, "2027-01-01 12:00")?.check.contains("自行核对") == true)
        #expect(LocalNotice.review(Timetable(), "2027-09-08 14:00")?.check.contains("无法核对") == true)
        let review = NoticeReview(due: 3600000, check: "")
        #expect(try review.reminder(30, now: 0) == [1800000])
        #expect(try review.reminder(0, now: 0).isEmpty)
        #expect(throws: PinkieProblem.self) { try review.reminder(30, now: 1800000) }
        #expect(throws: PinkieProblem.self) { try review.reminder(0, now: 3600000) }
    }

    @MainActor @Test func onlyTheApprovedFieldsLeaveThePhone() throws {
        let chat = PinkieDirectChat()
        var state = DirectComputer.offline
        var calls: [ComputerTaskRequest] = []
        chat.setComputerBridge(availability: { state }, onDispatch: { task in
            calls.append(task)
            return true
        })
        let time = "2027-09-08 15:00"
        let text = try LocalNotice.decode(Data("读书会\n\(time)\n仅本地可见".utf8))
        let title = String(text.prefix { !$0.isNewline })
        #expect(chat.sendNotice(title: title, time: time) == DirectComputer.offline.blocked)
        state = .busy
        #expect(chat.sendNotice(title: title, time: time) == DirectComputer.busy.blocked)
        state = .ready
        #expect(chat.sendNotice(title: "<computer_task>", time: time) != nil)
        #expect(calls.isEmpty)
        #expect(chat.sendNotice(title: title, time: time) == nil)
        #expect(calls.count == 1)
        let prompt = try #require(calls.first?.prompt)
        #expect(prompt.contains(title))
        #expect(prompt.contains(time))
        #expect(!prompt.contains("仅本地可见"))
        #expect(chat.messages.isEmpty)
    }

    @MainActor @Test func duplicateConfirmationKeepsTheExistingReminderOnDisk() throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: dir) }
        let todos = PhoneTodos(now: { 0 })
        todos.bind(dir)
        let text = try LocalNotice.decode(Data("读书会\n2027年3月2日 下午3:00".utf8))
        let review = try #require(LocalNotice.review(Timetable(), LocalNotice.suggest(text)))
        #expect(todos.items.isEmpty)
        let reminders = try review.reminder(30, now: 0)
        let saved = try todos.add("读书会", due: review.due, timed: true, remind: reminders)
        let repeated = try todos.add("读书会", due: review.due, timed: true, remind: [])
        #expect(saved.before == nil)
        #expect(repeated.before?.id == saved.after.id)
        let restored = PhoneTodos(now: { 0 })
        restored.bind(dir)
        #expect(restored.items.count == 1)
        #expect(restored.items.first?.remind == [review.due - 1800000])
    }
}
