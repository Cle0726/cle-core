import Foundation
import Testing
@testable import Pinkie

struct TimetableTests {
    private let maths = Course(id: "maths", name: "高等数学", teacher: "张老师", room: "教三 201", day: 1, from: 1, to: 2, weeks: Array(1...16))
    private let lab = Course(id: "lab", name: "物理实验", room: "实验楼 5", day: 3, start: "18:30", end: "20:55", weeks: [2, 4])
    private var table: Timetable { Timetable(semesterStart: "2027-03-01", totalWeeks: 16, slots: usualSlots, courses: [self.maths, self.lab]) }

    private func day(_ text: String) -> Day { Day(text)! }
    private func at(_ text: String) -> Moment { Moment(self.day(text), minutes(String(text.suffix(5)))!) }

    @Test func daysAndWeeks() {
        #expect(self.day("2027-03-01").weekday == 1)
        #expect(self.day("2027年3月7日").weekday == 7)
        #expect((self.day("2026-12-31") + 1).text == "2027-01-01")
        #expect(Day("2027-02-30") == nil)
        #expect(self.table.week(of: self.day("2027-03-07")) == 1)
        #expect(self.table.week(of: self.day("2027-03-08")) == 2)
        #expect(self.table.week(of: self.day("2027-02-28")) == 0)
        #expect(Timetable(semesterStart: "2027/3/3").week(of: self.day("2027-03-08")) == 2)
        #expect(Timetable(semesterStart: "2027-02-28", firstDay: 7).week(of: self.day("2027-03-07")) == 2)
        #expect(Timetable().starting(so: 8, today: self.day("2027-04-22")).semesterStart == "2027-03-01")
    }

    @Test func lessonsOfADate() {
        #expect(self.table.lessons(on: self.day("2027-03-01")).map(\.start) == [480])
        #expect(self.table.lessons(on: self.day("2027-03-03")).isEmpty)
        #expect(self.table.lessons(on: self.day("2027-03-10")).map(\.end) == [20 * 60 + 55])
        #expect(self.table.lessons(on: self.day("2027-06-28")).isEmpty)
        var summer = self.table
        summer.seasons = [SeasonSlots(from: "2027-05-01", to: "2027-09-30", slots: [TimeSlot(number: 1, start: "7:30", end: "8:15"), TimeSlot(number: 2, start: "8:25", end: "9:10")])]
        #expect(summer.lessons(on: self.day("2027-05-03")).map(\.start) == [450])
        #expect(summer.lessons(on: self.day("2027-04-26")).map(\.start) == [480])
    }

    @Test func oneDayCanBeOffOrMoved() {
        var table = self.table
        table.change(DayChange(course: "maths", date: "2027-03-08"))
        #expect(table.lessons(on: self.day("2027-03-08")).isEmpty)
        #expect(table.cancelled(on: self.day("2027-03-08")).map(\.course.id) == ["maths"])
        table.change(DayChange(course: "maths", date: "2027-03-08", newDate: "2027-03-11", from: 3, to: 4, room: "教一 105"))
        #expect(table.cancelled(on: self.day("2027-03-08")).isEmpty)
        let moved = table.lessons(on: self.day("2027-03-11"))
        #expect(moved.map(\.reminderTitle) == ["10:00 · 教一 105"])
        #expect(moved.map(\.planned) == [self.day("2027-03-08")])
        table.restore("maths", "2027-03-08")
        #expect(table == self.table)
    }

    @Test func reminders() {
        #expect(self.table.remindBefore == 30)
        let next = self.table.reminders(after: self.at("2027-01-10 12:00"), limit: 3)
        #expect(next.map(\.at) == [self.at("2027-03-01 07:30"), self.at("2027-03-08 07:30"), self.at("2027-03-10 18:00")])
        #expect(next.first?.lesson.reminderTitle == "08:00 · 教三 201")
        #expect(next.first?.lesson.reminderText == "高等数学 · 张老师")
        #expect(self.table.reminders(after: self.at("2027-03-01 07:30"), limit: 1).map(\.at) == [self.at("2027-03-08 07:30")])
        #expect(self.table.reminders(after: self.at("2027-08-01 00:00"), limit: 9).isEmpty)
        var early = self.table
        early.courses[0].start = "0:10"
        #expect(early.reminders(after: self.at("2027-02-01 00:00"), limit: 1).map(\.at) == [self.at("2027-02-28 23:40")])
        early.remindBefore = 0
        #expect(early.reminders(after: self.at("2027-02-01 00:00"), limit: 1).isEmpty)
    }

    @Test func nextClass() {
        #expect(self.table.next(self.at("2027-03-01 08:30"))?.course.id == "maths")
        #expect(self.table.next(self.at("2027-03-01 09:40"))?.day == self.day("2027-03-08"))
    }

    @Test func weeksAsText() {
        #expect(parseWeeks("1-3,5") == [1, 2, 3, 5])
        #expect(parseWeeks("1-6周(双)") == [2, 4, 6])
        #expect(parseWeeks("每周") == nil)
        #expect(parseWeeks("") == nil)
        #expect(weeksText([5, 1, 2, 3]) == "1-3,5")
        #expect(weeksText([1, 3, 5, 7]) == "1-7单")
    }

    @Test func placesOnTheGrid() {
        let table = Timetable(semesterStart: "2027-03-01", slots: usualSlots, courses: [
            Course(id: "a", name: "a", day: 1, from: 1, to: 2),
            Course(id: "b", name: "b", day: 1, from: 2, to: 3),
            Course(id: "c", name: "c", day: 1, start: "18:30", end: "20:55"),
        ])
        let placed = table.lessons(on: self.day("2027-03-01")).map { PlacedLesson(lesson: $0, rows: rows(of: $0, in: table)) }
        #expect(placed.map(\.rows) == [1...2, 2...3, 9...11])
        #expect(sideBySide(placed).map(\.count) == [2, 1])
    }
}

@MainActor
struct TimetableImportTests {
    private let file = URL.temporaryDirectory.appending(path: "\(UUID().uuidString)/timetable.json")
    private let classes = """
    [{"name":"高数","teacher":"张","position":"教三 201","day":1,"startSection":1,"endSection":2,"weeks":[1,2,3]},
     {"name":"实验","teacher":null,"position":"楼5","day":2,"isCustomTime":true,"customStartTime":"18:30","customEndTime":"20:55","weeks":[2]}]
    """

    private func message(_ action: String, _ json: String = "") -> String {
        "{\"action\":\"\(action)\",\"id\":\"p1\",\"data\":{\"json\":\(TimetableImport.quoted(json))}}"
    }

    @Test func theBrowsersOwnWordsAreNotShown() {
        #expect(plainTrouble("没有读到课表：Failed to fetch") == "网络不通，没有读到课表")
        #expect(plainTrouble("导入出错：Load failed") == "网络不通，没有读到课表")
        #expect(plainTrouble("undefined is not an object") == "这一页没读出来，换到课表页再试")
        #expect(plainTrouble("请打开 jwgl.xxx.edu.cn 的 Web VPN") == nil)
        #expect(plainTrouble("教务系统没有回应（500）") == nil)
    }

    @Test func keepsWhatTheSchoolScriptFinds() {
        let store = TimetableStore(file: self.file) { _ in }
        let importing = TimetableImport(school: "测试大学", store: store)
        var said: [String] = []
        importing.answer = { said.append($0) }
        importing.receive(self.message("courses", self.classes))
        #expect(store.timetable.courses.isEmpty, "a page may not speak before the user imports")

        importing.begin()
        importing.receive(self.message("courses", self.classes))
        importing.receive(self.message("slots", #"[{"number":1,"startTime":"08:00","endTime":"08:45"},{"number":"2","startTime":"08:55","endTime":"09:40"}]"#))
        importing.receive(self.message("config", #"{"semesterStartDate":"2027-03-01","semesterTotalWeeks":18}"#))
        importing.receive(self.message("done"))
        #expect(said == Array(repeating: "window.pinkieTimetableAnswer(\"p1\", true, true)", count: 3))
        #expect(importing.needsSetup == false)
        let again = TimetableStore(file: self.file) { _ in }.timetable
        #expect(again == store.timetable)
        #expect(again.totalWeeks == 18)
        #expect(again.lessons(on: Day("2027-03-01")!).map(\.room) == ["教三 201"])
    }

    @Test func importingAgainKeepsOwnClassesAndChanges() throws {
        let store = TimetableStore(file: self.file) { _ in }
        let importing = TimetableImport(school: "测试大学", store: store)
        importing.begin()
        importing.receive(self.message("courses", self.classes))
        let maths = store.timetable.courses[0].id
        try store.update { table in
            table.courses.append(Course(id: "own", name: "自习", day: 5, from: 1, to: 2, mine: true))
            table.change(DayChange(course: maths, date: "2027-03-08"))
        }
        importing.receive(self.message("courses", self.classes))
        importing.receive(self.message("courses", "broken"))
        importing.receive(self.message("done"))
        #expect(store.timetable.courses.map(\.name) == ["高数", "实验", "自习"])
        #expect(store.timetable.changes.count == 1)
        #expect(importing.needsSetup == true)
    }

    @Test func passesQuestionsOn() {
        let importing = TimetableImport(school: "测试大学", store: TimetableStore(file: self.file) { _ in })
        var said: [String] = []
        importing.answer = { said.append($0) }
        importing.begin()
        importing.receive(#"{"action":"select","id":"q","data":{"title":"学期","items":"[\"上\",\"下\"]","selected":1}}"#)
        #expect(importing.question?.kind == .pick(items: ["上", "下"], selected: 1))
        if let question = importing.question { importing.pick(0, for: question) }
        #expect(importing.question == nil)
        importing.receive(#"{"action":"prompt","id":"r","data":{"title":"学号"}}"#)
        if let question = importing.question { importing.dismiss(question) }
        #expect(said == ["window.pinkieTimetableAnswer(\"q\", true, 0)", "window.pinkieTimetableAnswer(\"r\", true, null)"])
    }

    @Test func everySchoolHasItsScript() throws {
        let schools = try SchoolScripts.schools()
        #expect(schools.count > 250)
        #expect(Set(schools.map(\.id)).count == schools.count)
        for adapter in schools.flatMap(\.adapters) { #expect(try SchoolScripts.runnable(adapter).count > 1000) }
        #expect(SchoolScripts.matching(schools, "重庆大学").first?.name == "重庆大学")
    }

    @Test func browserAddressNormalizationAndSchoolScriptMatching() {
        let bare = SchoolSite.normalizeURL("jwxt.demo.edu.cn/login")
        #expect(bare?.url.absoluteString == "https://jwxt.demo.edu.cn/login")
        #expect(bare?.assumedHTTPS == true)

        let local = SchoolSite.normalizeURL("127.0.0.1:28765/other/")
        #expect(local?.url.absoluteString == "http://127.0.0.1:28765/other/")
        #expect(local?.assumedHTTPS == false)

        let chinese = SchoolSite.normalizeURL("https://jwxt.demo.edu.cn/课表?a=1")
        #expect(chinese?.url.host == "jwxt.demo.edu.cn")
        #expect(chinese?.assumedHTTPS == false)

        #expect(SchoolScripts.looksLikeURL("jwxt.demo.edu.cn"))
        #expect(SchoolScripts.looksLikeURL("http://10.0.0.5:8080/jw"))
        #expect(!SchoolScripts.looksLikeURL("清华大学"))

        let demo = School(id: "demo", name: "测试大学", initial: "C", adapters: [
            SchoolAdapter(name: "教务", script: "demo.js", url: "https://jwxt.demo.edu.cn/index", note: "", by: "test"),
        ])
        let generic = School(id: "any_jiaowu", name: "其他学校", initial: "Q", adapters: [
            SchoolAdapter(name: "自动找课表", script: "PINKIE-any.js", url: "", note: "", by: "Pinkie"),
        ])
        let matched = SchoolScripts.matchAdapter(for: "https://jwxt.demo.edu.cn/kb/mine", in: [generic, demo])
        #expect(matched?.school.id == "demo")
        #expect(matched?.adapter.script == "demo.js")
        #expect(SchoolScripts.matchAdapter(for: "https://unknown.example.edu.cn/", in: [generic, demo]) == nil)
    }

    @Test func rememberSignedInSiteAndAutoSaveInitialTimetable() async {
        var blob: Data?
        let memory = SchoolMemory(read: { blob }, write: { blob = $0 })
        let store = TimetableStore(file: self.file) { _ in }
        let watch = SchoolWatch(store: store, memory: memory, reader: NoticeReader { _, _ in "[]" })
        let site = LastSchool(id: "any_jiaowu", script: "PINKIE-any.js", address: "https://jwxt.demo.edu.cn/login", page: "https://jwxt.demo.edu.cn/home")
        watch.rememberSignedInSite(site)
        #expect(memory.last == site.forRefresh)
        #expect(memory.last?.address == "https://jwxt.demo.edu.cn/")

        // Search engine pages must never overwrite the remembered school login site.
        watch.rememberSignedInSite(LastSchool(id: "any_jiaowu", script: "PINKIE-any.js", address: "https://cn.bing.com/search?q=school", page: "https://cn.bing.com/search?q=school"))
        #expect(memory.last == site.forRefresh)

        let proposed = Timetable(courses: [Course(id: "c1", name: "高等数学", day: 1, from: 1, to: 2, weeks: [1, 2])])
        await watch.consider(store.timetable, "fp-initial", proposed)
        #expect(store.timetable.courses.map(\.name) == ["高等数学"])
        #expect(watch.changed == false)
    }

    @Test func browserInputResolvesSearchKeywordsAndDetectsSearchEngines() {
        let search = SchoolSite.resolveInput("清华大学教务")
        #expect(search?.url.host == "cn.bing.com")
        #expect(search?.url.path == "/search")
        #expect(search?.assumedHTTPS == false)

        let direct = SchoolSite.resolveInput("jwxt.demo.edu.cn/login")
        #expect(direct?.url.absoluteString == "https://jwxt.demo.edu.cn/login")
        #expect(direct?.assumedHTTPS == true)

        let local = SchoolSite.resolveInput("localhost:28765/other/")
        #expect(local?.url.absoluteString == "http://localhost:28765/other/")
        #expect(local?.assumedHTTPS == false)

        #expect(SchoolSite.resolveInput("   ") == nil)
        #expect(SchoolSite.isSearchEngine("https://cn.bing.com/search?q=test"))
        #expect(SchoolSite.isSearchEngine("https://m.baidu.com/s?word=test"))
        #expect(!SchoolSite.isSearchEngine("https://jwxt.demo.edu.cn/login"))
        #expect(!SchoolSite.isSearchEngine("http://127.0.0.1:28765/other/"))
    }

    @Test func ssoRootDomainMatchingAndPortalDiscovery() {
        #expect(SchoolSite.rootDomain(of: "authserver.demo.edu.cn") == "demo.edu.cn")
        #expect(SchoolSite.rootDomain(of: "zfjw.demo.net") == "demo.net")
        #expect(SchoolSite.rootDomain(of: "127.0.0.1") == nil)
        #expect(SchoolSite.rootDomain(of: "cn.bing.com") == nil)
        #expect(SchoolSite.rootDomain(of: "edu.cn") == nil)

        #expect(SchoolSite.isSSOLanding("https://authserver.demo.net/personalInfo/personCenter/index.html"))
        #expect(SchoolSite.isSSOLanding("https://ids.demo.edu.cn/authserver/login"))
        #expect(!SchoolSite.isSSOLanding("http://zfjw.demo.net/xtgl/index_initMenu.html"))
        #expect(!SchoolSite.isSSOLanding("http://127.0.0.1:28765/jwglxt/xtgl/index_initMenu.html"))

        let candidates = SchoolSite.portalCandidates(for: "https://authserver.demo.edu.cn/personalInfo/personCenter/index.html")
        #expect(candidates.contains("https://jwxt.demo.edu.cn/"))
        #expect(candidates.contains("https://zfjw.demo.edu.cn/"))
        #expect(!candidates.contains("https://authserver.demo.edu.cn/"))

        let demoNet = School(id: "demo_net", name: "测试理工学院", initial: "C", adapters: [
            SchoolAdapter(name: "教务系统", script: "PINKIE-zhengfang.js", url: "http://zfjw.demo.net/xtgl/index_initMenu.html", note: "", by: "Pinkie"),
        ])
        let matchedByRoot = SchoolScripts.matchAdapter(for: "https://authserver.demo.net/personalInfo/personCenter/index.html", in: [demoNet])
        #expect(matchedByRoot?.school.id == "demo_net")
        #expect(matchedByRoot?.adapter.url == "http://zfjw.demo.net/xtgl/index_initMenu.html")

        // Ambiguous root domains shared across multiple schools must never guess.
        let dupA = School(id: "a", name: "甲校", initial: "J", adapters: [SchoolAdapter(name: "教务", script: "a.js", url: "https://a.shared.edu.cn/", note: "", by: "t")])
        let dupB = School(id: "b", name: "乙校", initial: "Y", adapters: [SchoolAdapter(name: "教务", script: "b.js", url: "https://b.shared.edu.cn/", note: "", by: "t")])
        #expect(SchoolScripts.matchAdapter(for: "https://authserver.shared.edu.cn/", in: [dupA, dupB]) == nil)

        // Switching from model-based browser import to a matched script saves directly without waiting for review.
        let store = TimetableStore(file: self.file) { _ in }
        let importing = TimetableImport(school: "其他学校", store: store, model: { _ in "{}" })
        importing.begin(.onlyNew, school: "测试理工学院", usesModel: false)
        importing.receive(self.message("courses", self.classes))
        importing.receive(self.message("done"))
        #expect(store.timetable.school == "测试理工学院")
        #expect(store.timetable.courses.map(\.name) == ["高数", "实验"])
    }
}
