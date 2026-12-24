import Foundation
import Testing
@testable import Pinkie

struct TimetableDiffTests {
    private let monday = Day("2027-03-01")!

    private func course(_ name: String, _ day: Int, _ from: Int, _ room: String, _ weeks: [Int] = Array(1...16), mine: Bool = false) -> Course {
        Course(id: "\(name)|\(day)|\(from)|\(weeks)", name: name, room: room, day: day, from: from, to: from + 1, weeks: weeks, mine: mine)
    }

    private func table(_ courses: Course...) -> Timetable {
        Timetable(school: "测试大学", semesterStart: self.monday.text, totalWeeks: 16, slots: usualSlots, courses: courses)
    }

    private func said(_ old: Timetable, _ new: Timetable, today: Day? = nil) -> [String] {
        changes(from: old, to: new, today: today ?? self.monday).map { "\($0.title) | \($0.text)" }
    }

    @Test func aMoveIsOneChangeHoweverTheSchoolWroteIt() {
        let old = self.table(self.course("大学英语", 2, 3, "外语楼302"))
        let moved = self.table(self.course("大学英语", 2, 3, "外语楼302", Array(2...16)), self.course("大学英语", 4, 5, "实验楼105", [1]))
        #expect(self.said(old, old).isEmpty)
        #expect(self.said(old, moved) == ["调课 · 大学英语 | 改到 3月4日 周四 14:00 · 实验楼105（原 3月2日 周二 10:00）"])
        #expect(self.said(old, self.table(self.course("大学英语", 2, 3, "外语楼302", [1] + Array(3...16)), self.course("大学英语", 2, 3, "教二-105", [2]))) == ["换教室 · 大学英语 | 3月9日 周二 10:00 · 外语楼302 → 教二-105"])
        #expect(self.said(old, self.table(self.course("大学英语", 2, 3, "外语楼302", Array(2...16)))) == ["停课 · 大学英语 | 3月2日 周二 10:00"])
        #expect(self.said(old, self.table(self.course("大学英语", 2, 3, "外语楼302"), self.course("讲座", 5, 5, "礼堂", [1]))) == ["加课 · 讲座 | 3月5日 周五 14:00 · 礼堂"])
    }

    @Test func quietAboutThePastTheUsersOwnAndAnotherSemester() {
        let english = self.course("大学英语", 2, 3, "外语楼302")
        let old = self.table(english)
        var off = self.table(self.course("大学英语", 2, 3, "外语楼302", Array(2...16)))
        #expect(self.said(old, off, today: self.monday + 7).isEmpty)
        #expect(self.said(old, self.table(english, self.course("自习", 5, 5, "图书馆", mine: true))).isEmpty)
        #expect(self.said(Timetable(), old).isEmpty)
        off.semesterStart = "2027-08-30"
        #expect(self.said(old, off).isEmpty)
        // The user had already moved it by hand; the school catching up is no news.
        var byHand = old
        byHand.change(DayChange(course: english.id, date: "2027-03-02", newDate: "2027-03-04", from: 5, to: 6, room: "实验楼105"))
        #expect(self.said(byHand, self.table(self.course("大学英语", 2, 3, "外语楼302", Array(2...16)), self.course("大学英语", 4, 5, "实验楼105", [1]))).isEmpty)
    }

    @Test func noticesAreReadByTheModelAndNeverLost() async {
        let notices = ["考试安排:高等数学期中考试定于第9周星期六上午9点在教一-301"]
        let asIs = [SchoolNotice(title: "教务通知", text: notices[0])]
        let read = await NoticeReader { _, _ in "```json\n[{\"title\":\"高等数学 考试\",\"text\":\"第9周周六 9:00\"}]\n```" }.read(notices, courses: ["高等数学"])
        #expect(read == [SchoolNotice(title: "高等数学 考试", text: "第9周周六 9:00")])
        #expect(await NoticeReader { _, _ in "[]" }.read(notices, courses: []).isEmpty)
        #expect(await NoticeReader { _, _ in "抱歉" }.read(notices, courses: []) == asIs)
        #expect(await NoticeReader { _, _ in throw PinkieProblem(text: "断网") }.read(notices, courses: []) == asIs)
    }

    @MainActor @Test func asksOnceThenRemembers() {
        let store = TimetableStore(file: .temporaryDirectory.appending(path: "\(UUID()).json")) { _ in }
        var said: [String] = []
        let choose = { (items: String) in #"{"action":"select","id":"p9","data":{"title":"学期","items":"\#(items)","selected":0}}"# }
        let first = TimetableImport(school: "测试大学", store: store)
        first.begin(.onlyNew)
        first.receive(choose(#"[\"春\",\"秋\"]"#))
        first.pick(1, for: first.question!)
        #expect(first.answers == ["学期": "秋"])

        // In the background: known answers are given, the rest is declined, and nothing waits for the user.
        let later = TimetableImport(school: "测试大学", store: store, answers: first.answers)
        later.answer = { said.append($0) }
        later.begin(.nothing)
        later.receive(choose(#"[\"秋\",\"春\"]"#))
        later.receive(choose(#"[\"夏\"]"#))
        later.receive(#"{"action":"alert","id":"p1","data":{"title":"课表","text":"请先登录","confirm":"好"}}"#)
        #expect(later.question == nil)
        #expect(said.map { String($0.split(separator: " ").last!.dropLast()) } == ["0", "null", "true"])
        #expect(later.message == "请先登录")
    }
}
