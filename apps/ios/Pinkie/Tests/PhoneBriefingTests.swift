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

    @MainActor @Test func standaloneBriefingTimeAndUpstreamCompose() async throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: "briefing-test-\(UUID().uuidString)", directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: dir) }
        let briefing = PhoneBriefing()
        briefing.bind(dir)
        try briefing.set(true)
        try briefing.setTime("morning", "07:45")
        #expect(briefing.plan.morning == "07:45")
        #expect(briefing.deliveryTimes.morning == "07:45")

        let day = try #require(Day("2027-03-01"))
        actor Counter {
            var value = 0
            func bump() { self.value += 1 }
        }
        let asked = Counter()
        await briefing.deliverDueIfNeeded(
            ask: { _, user in
                await asked.bump()
                #expect(user.contains("早报"))
                return "早安！今天日程轻松，记得按时吃早饭。"
            },
            now: Moment(day, 8 * 60),
            notify: false)
        #expect(await asked.value == 1)
        #expect(briefing.latestLetter?.title == "早报")
        #expect(briefing.latestLetter?.body == "早安！今天日程轻松，记得按时吃早饭。")
        #expect(briefing.plan.sent["morning"] == "2027-03-01")

        // Already delivered today: running again does not double-spend user quota.
        await briefing.deliverDueIfNeeded(
            ask: { _, _ in
                await asked.bump()
                return "repeat"
            },
            now: Moment(day, 8 * 60 + 10),
            notify: false)
        #expect(await asked.value == 1)
    }
}
