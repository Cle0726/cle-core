import Foundation
import Testing
@testable import Pinkie

@Test func lightSurvivesRelaunch() {
    #expect(LensLight.allCases.count == 4)
    #expect(Set(LensLight.allCases.map(\.artwork)).count == 4)
    for choice in LensLight.allCases {
        #expect(LensLight(rawValue: choice.rawValue) == choice)
        #expect(!choice.title.isEmpty)
        #expect(choice.sky.count == 3)
    }
}

@Test func historyIsNotAReasonToHideTheDesk() {
    #expect(showDesk(folded: false, waiting: false, room: true))
    #expect(!showDesk(folded: true, waiting: false, room: true))
    #expect(!showDesk(folded: false, waiting: true, room: true))
    #expect(!showDesk(folded: false, waiting: false, room: false))
}

@Test func upcomingUsesAdjustedLessonAfterStart() {
    let date = "2026-12-21"
    let table = Timetable(semesterStart: date, courses: [
        Course(id: "a", name: "A", day: 1, start: "08:00", end: "09:00"),
        Course(id: "b", name: "B", day: 1, start: "09:00", end: "10:00"),
        Course(id: "c", name: "C", day: 2, start: "10:00", end: "11:00")
    ], changes: [DayChange(course: "b", date: date), DayChange(course: "c", date: "2026-12-22", newDate: date, room: "209")])
    #expect(table.upcoming(Moment(Day(date)!, 480))?.room == "209")
}

@Test func planTicksAreProportionalToWeeklyCapacity() {
    #expect(planShare(5, 20) == 0.25)
    #expect(planShare(20, 20) == 1)
    #expect(planShare(0, 0) == 0)
}
