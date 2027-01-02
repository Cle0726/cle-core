import Foundation
import Testing
@testable import Pinkie

/// Next week's reminder, and reading a page with the model: in front of the user and by itself.
@MainActor
struct TimetableRefreshTests {
    private let monday = Day(year: 2027, month: 3, day: 1)!

    private func course(_ name: String, _ day: Int, _ from: Int, weeks: [Int] = Array(1...16)) -> Course {
        Course(id: "\(name)|\(day)|\(from)|\(weeks)", name: name, room: "教三-201", day: day, from: from, to: from + 1, weeks: weeks)
    }

    private func table(_ courses: [Course], start: Day? = nil) -> Timetable {
        var table = Timetable()
        table.school = "测试大学"
        table.semesterStart = (start ?? self.monday).text
        table.totalWeeks = 16
        table.slots = usualSlots
        table.courses = courses
        return table
    }

    private var two: Timetable { self.table([self.course("高等数学", 1, 1), self.course("大学物理", 4, 3)]) }

    @Test func dueWhenTheLastClassIsOverAndOnlyOnce() throws {
        let ahead = try #require(self.two.weekAhead(self.monday))
        // Thursday's class ends at 11:40.
        #expect(ahead.at == Moment(self.monday + 3, 11 * 60 + 40))
        #expect(ahead.week == "2027-03-08")
        #expect(ahead.title == "下周课表 · 第 2 周")
        #expect(ahead.text.hasPrefix("周一 08:00 高等数学 教三-201，共 2 节"))
        #expect(!ahead.due(ahead.at - 1, after: ""))
        #expect(ahead.due(ahead.at, after: ""))
        #expect(!ahead.due(Moment(ahead.at.day + 2, 0), after: ahead.week))
        #expect(self.two.weekAhead(self.monday + 6)?.week == ahead.week)
    }

    @Test func holidaysAndTheNewYear() throws {
        let gap = self.table([self.course("高等数学", 1, 1, weeks: [2])])
        #expect(gap.weekAhead(self.monday)?.at == Moment(self.monday + 6, 12 * 60))
        #expect(gap.weekAhead(self.monday + 7) == nil)
        #expect(self.two.weekAhead(self.monday + 105) == nil)
        #expect(self.two.weekAhead(self.monday + -2)?.week == "2027-03-01")
        let winter = self.table([self.course("高等数学", 1, 1)], start: Day(year: 2026, month: 12, day: 21)!)
        let last = try #require(winter.weekAhead(Day(year: 2026, month: 12, day: 24)!))
        let next = try #require(winter.weekAhead(Day(year: 2026, month: 12, day: 31)!))
        #expect(last.week == "2026-12-28" && next.week == "2027-01-04")
        #expect(next.due(next.at, after: last.week))
    }

    @Test func movesAndExamsOfTheComingWeek() throws {
        let moves = [Move(date: "2027-03-10", line: "调课 · 大学英语 改到周三"), Move(date: "2027-03-20", line: "下下周的")]
        let exams = ["高等数学期中考试定于第2周星期六", "大学物理考试定于3月11日", "英语考试定于第12周", "3月1日考试"]
        let text = try #require(self.two.weekAhead(self.monday, moves: moves, exams: exams)).text
        #expect(text.contains("调课 · 大学英语") && text.contains("第2周星期六") && text.contains("3月11日"))
        #expect(!text.contains("下下周") && !text.contains("第12周") && !text.contains("3月1日考试"))
    }

    @Test func signingInAgainIsAskedForOnceAndPagesAreKnown() {
        var disk: Data?
        let memory = SchoolMemory(read: { disk }, write: { disk = $0 })
        #expect(memory.signInLost())
        #expect(!memory.signInLost())
        #expect(!SchoolMemory(read: { disk }, write: { disk = $0 }).signInLost())
        memory.lostSignIn = false
        #expect(memory.signInLost())
        memory.read("a")
        #expect(memory.knows("a"))
        #expect(memory.differs("b"))
        #expect(memory.knows("b"))
        #expect(!memory.differs("c"))
        memory.forgetChange()
        #expect(!memory.changed && memory.knows("c"))
    }

    // MARK: Reading with the model

    @Test func browserRefreshUsesStableRoutesOnly() {
        let migrated = LastSchool(id: "LZZY", script: "PINKIE-zhengfang.js", address: "http://old.invalid", page: "http://old.invalid/login").forRefresh
        #expect(migrated == LastSchool(id: "LZZY", script: "PINKIE-any.js", address: "https://zfjw.lzzy.net/sso/jziotlogin"))
        #expect(LastSchool.route("https://teach.school.test/index.html?ticket=example#/kb") == "https://teach.school.test/index.html#/kb")
        #expect(LastSchool.route("http://teach.school.test/kbcx/v2/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151&layout=default&ticket=secret&_t=999") == "http://teach.school.test/kbcx/v2/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151&layout=default")
        #expect(LastSchool.route("https://school.test/sso/login?gnmkdm=N2151&ticket=secret") == "https://school.test/")
        #expect(LastSchool.route("https://user:pass@school.test/").isEmpty)
        #expect(LastSchool.route("https://cn.bing.com/search?q=school").isEmpty)
    }

    @Test func schoolVisitMarksStuckWhenCaptchaOrSmsSignalsFormAgain() throws {
        var disk: Data?
        let memory = SchoolMemory(read: { disk }, write: { disk = $0 })
        memory["https://auth.school.test"] = SchoolSignIn(name: "20250001", secret: "secret", works: true)
        let visit = SchoolVisit(memory)
        let first = try #require(visit.receive("https://auth.school.test", #"{"action":"form","data":{}}"#))
        #expect(first.hasSuffix(", true)"))
        #expect(!visit.stuck)
        let second = try #require(visit.receive("https://auth.school.test", #"{"action":"form","data":{}}"#))
        #expect(second.hasSuffix(", false)"))
        #expect(visit.stuck)
    }

    @Test func morningWakeUpAndWeeklyPrefetchScheduleAheadOfClass() throws {
        let mon = try #require(self.two.morningClass(self.monday))
        #expect(mon.at == Moment(self.monday, 7 * 60 + 15))
        #expect(mon.title == "今日首课 · 08:00 · 教三-201")
        #expect(mon.text.contains("高等数学"))
        #expect(!mon.due(mon.at - 1, after: ""))
        #expect(mon.due(mon.at, after: ""))
        #expect(!mon.due(Moment(mon.at.day, mon.at.minute + 5), after: mon.date))
        let thu = try #require(self.two.morningClass(self.monday + 3))
        #expect(thu.at == Moment(self.monday + 3, 7 * 60 + 30))
        #expect(self.two.morningClass(self.monday + 1) == nil)
        var silent = self.two
        silent.remindBefore = 0
        #expect(silent.morningClass(self.monday) == nil)
        let upcoming = self.two.morningClasses(after: Moment(self.monday, 7 * 60 + 16), limit: 2)
        #expect(upcoming.first?.at == Moment(self.monday + 3, 7 * 60 + 30))
        let weekOneOnly = self.table([self.course("高等数学", 1, 1, weeks: [1])])
        #expect(weekOneOnly.weekAhead(self.monday) == nil)
        #expect(weekOneOnly.nextWeekPrefetch(after: Moment(self.monday + 4, 18 * 60)) == Moment(self.monday + 6, 20 * 60))
        #expect(weekOneOnly.nextWeekPrefetch(after: Moment(self.monday + 6, 20 * 60 + 1)) == Moment(self.monday + 13, 20 * 60))
        #expect(weekOneOnly.nextDailyCheck(after: Moment(self.monday + 1, 6 * 60 + 30)) == Moment(self.monday + 1, 7 * 60))
        #expect(weekOneOnly.nextDailyCheck(after: Moment(self.monday + 1, 7 * 60)) == Moment(self.monday + 1, 20 * 60))
        #expect(weekOneOnly.nextDailyCheck(after: Moment(self.monday + 1, 20 * 60)) == Moment(self.monday + 2, 7 * 60))
        #expect(self.two.weeklyRefreshTarget(at: Moment(self.monday + 1, 10 * 60)) == 1)
        #expect(self.two.weeklyRefreshTarget(at: Moment(self.monday + 3, 11 * 60 + 45)) == 2)
        #expect(self.two.weeklyRefreshTarget(at: Moment(self.monday + 4, 9 * 60)) == 2)
        #expect(weekOneOnly.weeklyRefreshTarget(at: Moment(self.monday + 7, 7 * 60)) == 2)
    }

    @Test func proposalCarriesReminderAndNextWeekBeforeSaving() async throws {
        let store = self.store()
        var proposed: Timetable?
        let watch = TableWatch(skip: { _ in false }, failed: {}, proposed: { _, next in proposed = next })
        let importing = TimetableImport(school: "测试大学", store: store, model: { _ in "{}" }, watch: watch)
        importing.begin(.nothing)
        self.send(importing, "read", ["text": "高数"])
        await self.wait { !importing.reading }
        self.send(importing, "check", [
            "courses": #"[{"name":"高数","day":1,"startSection":1,"endSection":1,"weeks":[1,2]}]"#,
            "slots": #"[{"number":1,"startTime":"08:00","endTime":"08:45"}]"#,
            "semesterStart": "2027-03-01",
        ])
        let table = try #require(proposed)
        #expect(store.timetable.courses.isEmpty)
        #expect(table.reminders(after: Moment(self.monday, 420), limit: 1).first?.at == Moment(self.monday, 450))
        #expect(table.weekAhead(self.monday + 5)?.week == "2027-03-08")
    }

    private let found = #"[{"name":"大学英语","position":"外语楼302","day":2,"startSection":3,"endSection":4,"weeks":[1,2]}]"#

    private func store() -> TimetableStore { TimetableStore(file: .temporaryDirectory.appending(path: "\(UUID()).json")) { _ in } }

    private func send(_ importing: TimetableImport, _ action: String, _ data: [String: String]) {
        let message: [String: Any] = ["action": action, "id": "p1", "data": data]
        importing.receive(String(decoding: try! JSONSerialization.data(withJSONObject: message), as: UTF8.self))
    }

    /// The page hears an answer once the model is done.
    private func wait(_ done: () -> Bool) async {
        for _ in 0..<500 where !done() { try? await Task.sleep(for: .milliseconds(10)) }
        #expect(done())
    }

    @Test func theModelReadsAndSavesValidatedCoursesWithoutPrompting() async throws {
        let store = self.store()
        var said: [String] = []
        let importing = TimetableImport(school: "测试大学", store: store, model: { "读了 \($0)" })
        importing.answer = { said.append($0) }
        importing.begin(.onlyNew)
        self.send(importing, "read", ["text": "课表"])
        #expect(importing.reading)
        await self.wait { !said.isEmpty }
        #expect(said[0].contains("读了 课表"))
        // A page that skips check keeps nothing.
        self.send(importing, "courses", ["json": self.found])
        #expect(store.timetable.courses.isEmpty)
        // Empty courses are rejected without saving.
        self.send(importing, "check", ["title": "读到 0 节课", "text": "", "courses": "[]"])
        #expect(importing.question == nil)
        self.send(importing, "courses", ["json": self.found])
        #expect(store.timetable.courses.isEmpty)
        // Valid courses save directly end-to-end without requiring a manual confirmation tap.
        self.send(importing, "check", ["title": "读到 1 节课", "text": "周二", "courses": self.found])
        #expect(importing.question == nil)
        self.send(importing, "courses", ["json": self.found])
        #expect(store.timetable.courses.map(\.name) == ["大学英语"])
        #expect(importing.table != nil)
    }

    @Test func slowAndCancelledReadsSayWhy() async {
        let never: TableModel = { _ in
            try await Task.sleep(for: .seconds(600))
            return ""
        }
        let slow = TimetableImport(school: "测试大学", store: self.store(), model: never, readLimit: .milliseconds(50))
        slow.begin()
        self.send(slow, "read", ["text": "课表"])
        await self.wait { !slow.reading }
        #expect(slow.trouble == "等了太久，没有读出来")

        var said: [String] = []
        let cancelled = TimetableImport(school: "测试大学", store: self.store(), model: never)
        cancelled.answer = { said.append($0) }
        cancelled.begin()
        self.send(cancelled, "read", ["text": "课表"])
        cancelled.cancel("已取消")
        #expect(!cancelled.reading && cancelled.trouble == "已取消")
        #expect(said.count == 1 && said[0].hasSuffix("null)"))
    }

    @Test func byItselfAKnownPageNeedsNoModelAndAChangedOneIsNotSaved() async throws {
        let store = self.store()
        try store.update { $0 = self.table([self.course("高等数学", 1, 1)]) }
        var asked = 0, known = Set<String>()
        var proposed: Timetable?
        let watch = TableWatch(skip: { known.contains($0) }, failed: {}, proposed: { table, timetable in
            known.insert(table)
            proposed = timetable
        })
        var said: [String] = []
        func look() -> TimetableImport {
            let importing = TimetableImport(school: "测试大学", store: store, model: { _ in "{}" }, watch: watch)
            importing.answer = { said.append($0) }
            importing.begin(.nothing)
            self.send(importing, "read", ["text": "课表"])
            if importing.reading { asked += 1 }
            return importing
        }
        let first = look()
        await self.wait { !first.reading }
        self.send(first, "check", ["title": "读到 1 节课", "courses": self.found])
        #expect(first.question == nil)
        self.send(first, "courses", ["json": self.found])
        #expect(proposed?.courses.map(\.name) == ["大学英语"])
        #expect(store.timetable.courses.map(\.name) == ["高等数学"])
        _ = look()
        #expect(asked == 1)
    }
}
