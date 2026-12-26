import Foundation
import Testing
@testable import Pinkie

@Test func ribbonStaysOnTheWord() {
    #expect(ribbonPosition(-12, width: 110) == 0)
    #expect(ribbonPosition(55, width: 110) == 0.5)
    #expect(ribbonPosition(130, width: 110) == 1)
}

@Test func invalidWallpaperDoesNotBecomeAnImage() {
    #expect(paperJPEG(Data("not a photo".utf8)) == nil)
}

@Test func practiceNeverLeavesTheGripOrHandoffStuck() {
    #expect(pageTurn(0, distance: 100) == 0)
    #expect(pageTurn(1, distance: -30) == 1)
    #expect(pageTurn(0, distance: -60) == 1)
    #expect(pageTurn(2, distance: -100) == 2)
    #expect(nextPractice(2, control: false) == 0)
    #expect(nextPractice(1, control: true) == 0)
    #expect(nextPractice(1, control: false) == 2)
}

@Test func letterFlightHandlesKeyboardAndRotation() {
    #expect(titleRatio(from: 42, to: 0) == 1)
    #expect(titleRatio(from: 20, to: 45) == 1)
    #expect(titleRatio(from: 94, to: 47) == 2)
    #expect(titleRatio(from: 640, to: 47) == 2.85)
}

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

@Test func miniWindowDistinguishesDockingFromStowing() {
    #expect(parkSide(x: 44, left: -180, dx: 44, dy: 6, speed: 0) == 1)
    #expect(parkSide(x: -230, left: -180, dx: -50, dy: 3, speed: 0) == -1)
    #expect(parkSide(x: -15, left: -180, dx: 60, dy: 7, speed: 1200) == 1)
    #expect(parkSide(x: -15, left: -180, dx: 60, dy: 7, speed: 800) == 0)
    #expect(parkSide(x: 50, left: -180, dx: 50, dy: 75, speed: 1800) == 0)
    #expect(parkSide(x: -80, left: -180, dx: -100, dy: 0, speed: -1900) == 0)
}

@Test func idlePictureOnlyFollowsAManualFold() {
    #expect(showMini(since: 0, hidden: 0, pinned: true))
    #expect(!showMini(since: 0, hidden: 0, pinned: false))
    #expect(!showMini(since: 25, hidden: 25, pinned: false))
    #expect(showMini(since: 26, hidden: 25, pinned: false))
}

@Test func signatureFollowsRealWorkAndYieldsToManualControl() {
    #expect(InkState.choose(pending: false, operating: false, controlled: false) == .name)
    #expect(InkState.choose(pending: true, operating: false, controlled: false) == .thinking)
    #expect(InkState.choose(pending: true, operating: true, controlled: false) == .pointer)
    #expect(InkState.choose(pending: true, operating: true, controlled: true) == .name)
    #expect(Copperplate.shared != nil)
}

@Test func activeWorkLabelShowsLiveToolProgressAlongsideStreamingReply() {
    let flowArgs: [String: Any] = ["do": "run_flow", "name": "QQ未读"]
    let stepArgs: [String: Any] = ["action": "run_steps", "arguments": ["steps": ["a", "b"]]]
    #expect(activeWorkLabel(pendingRunCount: 1, toolName: "computer_flow", toolArgs: flowArgs, streamingText: "收到，正在查 QQ") == "正在操作电脑 · 流程 QQ未读")
    #expect(activeWorkLabel(pendingRunCount: 1, toolName: "computer", toolArgs: stepArgs, streamingText: "已开始") == "正在操作电脑 · 连做 2 步")
    #expect(activeWorkLabel(pendingRunCount: 1, toolName: "clekk_memory", toolArgs: ["action": "remember"], streamingText: "记住啦") == "正在整理手机记忆 · 保存")
    #expect(activeWorkLabel(pendingRunCount: 1, toolName: nil, toolArgs: nil, streamingText: "正在回复") == nil)
    #expect(activeWorkLabel(pendingRunCount: 1, toolName: nil, toolArgs: nil, streamingText: "") == "正在想")
    #expect(activeWorkLabel(pendingRunCount: 0, toolName: "computer_flow", toolArgs: flowArgs, streamingText: nil) == nil)
    #expect(PinkieLiveState(working: .init(tool: "computer", since: 1, step: "连做 3 步")).label == "Pinkie · 连做 3 步")
}

@Test func phoneScopeIsStableAndDoesNotClaimDesktopSessions() {
    let key = phoneMain("agent:main:main")
    #expect(key == "agent:main:pinkie-phone")
    #expect(chatScope(key) == "手机记忆")
    #expect(phoneChat(key + "-" + UUID().uuidString))
    #expect(!phoneChat(key + "-project"))
    #expect(!phoneChat("agent:main:main"))
    #expect(!canDeleteSession(key, mainKey: "agent:main:main"))
    #expect(profileMonogram(" 陈同学") == "陈")
    #expect(profileMonogram(nil) == "P")
}

@MainActor @Test func desktopProfileIsAccountScoped() async throws {
    let memory = PinkieMemory { method, params, _ in
        if method == "pinkie.official.profile" {
            return Data(#"{"displayName":"A","avatar":"","style":"auto","revision":"a","latestUsage":{"calls":3,"recent":{"turns":2,"calls":5}}}"#.utf8)
        }
        #expect(method == "pinkie.official.profile.save")
        let sent = try JSONDecoder().decode(DesktopProfile.self, from: Data(params.utf8))
        #expect(sent.revision == "a")
        #expect(sent.latestUsage == nil)
        return Data(#"{"displayName":"B","avatar":"","style":"steps","revision":"b"}"#.utf8)
    }
    try await memory.syncProfile()
    var record = try #require(memory.profile)
    #expect(record.latestUsage?.recent?.calls == 5)
    record.displayName = "B"
    record.style = "steps"
    try await memory.syncProfile(record)
    #expect(memory.profile?.style == "steps")
    memory.clear()
    #expect(memory.profile == nil)
}
