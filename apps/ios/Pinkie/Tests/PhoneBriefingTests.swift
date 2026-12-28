import Foundation
import Testing
@testable import Pinkie

struct PhoneBriefingTests {
    @Test func slotsAndCalendar() throws {
        let day = try #require(Day("2026-12-31"))
        let plan = BriefingPlan(enabled: true, sent: ["morning": day.text])
        #expect(BriefingPlan().upcoming(day).isEmpty)
        #expect(plan.upcoming(day).map { $0.0 } == ["evening"])
        #expect(plan.upcoming(day + 1).count == 2)
        let table = Timetable(semesterStart: day.text, courses: [Course(id: "c", name: "数学", room: "A", day: 5, start: "09:00", end: "10:00")])
        let due = try TodoTime.parse("2027-01-01 10:00").0
        let rows = [Todo(fields: TodoFields(title: "明日到期", due: due), createdAt: 0),
                    Todo(fields: TodoFields(title: "已做", due: due, doneAt: 1), createdAt: 0)]
        let morning = BriefingPlan.text("morning", today: day, table: table, todos: rows)
        let evening = BriefingPlan.text("evening", today: day, table: table, todos: rows)
        #expect(!morning.contains("明日到期"))
        #expect(evening.contains("明日到期"))
        #expect(evening.contains("09:00 数学 A"))
        #expect(!evening.contains("已做"))
    }
}
