import Foundation
import OpenClawChatUI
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

@Test func welcomeTracksTheFingerWithoutTurningOnVerticalScroll() {
    #expect(pageTurn(1, distance: 75, vertical: -80) == 1)
    #expect(pageTurn(1, distance: 45) == 1)
    #expect(pagePull(0) == 0)
    #expect(abs(pagePull(144) - 66.259) < 0.01)
    #expect(pagePull(-9000) == -87)
    #expect(practicePull(.zero) == .zero)
    #expect(practicePull(CGSize(width: 9000, height: -9000)) == CGSize(width: 57, height: -45))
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
    #expect(parkSide(x: 26, left: -180, dx: 26, dy: 4, speed: 0) == 1)
    #expect(parkSide(x: -230, left: -180, dx: -50, dy: 3, speed: 0) == -1)
    #expect(parkSide(x: -206, left: -180, dx: -26, dy: 4, speed: 0) == -1)
    #expect(parkSide(x: -15, left: -180, dx: 60, dy: 7, speed: 1200) == 1)
    #expect(parkSide(x: -15, left: -180, dx: 60, dy: 7, speed: 800) == 0)
    #expect(parkSide(x: 50, left: -180, dx: 50, dy: 75, speed: 1800) == 0)
    #expect(parkSide(x: -80, left: -180, dx: -100, dy: 0, speed: -1900) == 0)
    #expect(miniWindowDragX(base: 0, drag: 40, left: -180) > 0)
    #expect(miniWindowDragX(base: -180, drag: -40, left: -180) < -180)
    #expect(miniWindowDragX(base: -90, drag: 20, left: -180) == -70)
}

@Test func onlyCurrentComputerWorkOpensTheWindow() {
    var state = PinkieLiveState()
    state.available = true
    #expect(!state.showWorkWindow(connected: true, hidden: 0))
    state.working = .init(since: 25)
    #expect(state.showWorkWindow(connected: true, hidden: 0))
    #expect(!state.showWorkWindow(connected: true, hidden: 25))
    state.working = .init(since: 26)
    #expect(state.showWorkWindow(connected: true, hidden: 25))
    #expect(!state.showWorkWindow(connected: false, hidden: 0))
    state.available = false
    #expect(!state.showWorkWindow(connected: true, hidden: 0))
    state.available = true
    state.control = .init(mine: true)
    #expect(!state.showWorkWindow(connected: true, hidden: 0))
    state.working = nil
    #expect(!state.showWorkWindow(connected: true, hidden: 0))
}

@Test func idleTitleDoesNotShowMemoryOrConnectionUnlessOffline() {
    for scope in ["手机记忆", "电脑记忆"] {
        #expect(InkState.name.caption(scope: scope, tool: nil).isEmpty)
        #expect(InkState.offline.caption(scope: scope, tool: nil) == "电脑未连接")
        #expect(!InkState.allCases.contains { $0.caption(scope: scope, tool: nil).contains("电脑在线") })
    }
}

@Test func signatureFollowsRealWorkAndYieldsToManualControl() {
    #expect(InkState.choose(pending: false, operating: false, controlled: false) == .name)
    #expect(InkState.choose(pending: true, operating: false, controlled: false) == .thinking)
    #expect(InkState.choose(pending: true, operating: true, controlled: false) == .pointer)
    #expect(InkState.choose(pending: true, operating: true, controlled: true) == .control)
    #expect(InkState.choose(pending: false, operating: true, controlled: false) == .name)
    #expect(InkState.choose(pending: true, operating: true, controlled: true, connected: false) == .offline)
    #expect(InkState.choose(pending: false, operating: true, controlled: false, waiting: true) == .waiting)
    #expect(InkState.choose(pending: true, operating: true, controlled: false, replying: true) == .reply)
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
            return Data(#"{"displayName":"A","avatar":"","style":"auto","revision":"a","latestUsage":{"calls":3,"inputTokens":1024,"outputTokens":70,"cachedTokens":128,"totalTokens":1094,"tokenSource":"attempt","recent":{"turns":2,"calls":5}}}"#.utf8)
        }
        #expect(method == "pinkie.official.profile.save")
        let sent = try JSONDecoder().decode(DesktopProfile.self, from: Data(params.utf8))
        #expect(sent.revision == "a")
        #expect(sent.latestUsage == nil)
        return Data(#"{"displayName":"B","avatar":"","style":"steps","revision":"b"}"#.utf8)
    }
    try await memory.syncProfile()
    var record = try #require(memory.profile)
    #expect(record.latestUsage?.totalTokens == 1094)
    #expect(formatTokenUsage(try #require(record.latestUsage)) == "模型报告用量 · 1094 tokens（输入 1024 · 输出 70 · 缓存 128）")
    #expect(formatTokenUsage(PhoneUsage(calls: 1, peak60s: nil, errors: nil, unfinished: nil, tools: nil, computer: nil, reads: nil, repeats: nil, commands: nil, batchSteps: nil, batches: nil, unconfirmed: nil, toolErrors: nil, inputTokens: 80, outputTokens: nil, cachedTokens: nil, totalTokens: nil, tokenSource: nil, recent: nil)) == "模型报告用量 · 输入 80")
    #expect(formatTokenUsage(PhoneUsage(calls: 1, peak60s: nil, errors: nil, unfinished: nil, tools: nil, computer: nil, reads: nil, repeats: nil, commands: nil, batchSteps: nil, batches: nil, unconfirmed: nil, toolErrors: nil, inputTokens: nil, outputTokens: nil, cachedTokens: nil, totalTokens: nil, tokenSource: nil, recent: nil)) == nil)
    #expect(record.latestUsage?.recent?.calls == 5)
    record.displayName = "B"
    record.style = "steps"
    try await memory.syncProfile(record)
    #expect(memory.profile?.style == "steps")
    memory.clear()
    #expect(memory.profile == nil)
}

@MainActor @Test func cloudProfileWorksOfflineFromComputerAndValidatesExtendedFields() async throws {
    let memory = PinkieMemory { _, _, _ in
        throw PinkieProblem.offline
    }
    var stored = DesktopProfile(
        displayName: "云端昵称",
        callName: "小琪",
        bio: "手机独立编辑",
        avatar: "preset:cupcake",
        accent: "sakura",
        style: "short",
        revision: "rev-1",
        updatedAt: 1000
    )
    try await memory.syncCloudProfile(
        nil,
        connected: false,
        fetchCloud: { stored },
        saveCloud: { $0 }
    )
    let loaded = try #require(memory.profile)
    #expect(loaded.displayName == "云端昵称")
    #expect(loaded.callName == "小琪")
    #expect(loaded.avatar == "preset:cupcake")
    #expect(loaded.accent == "sakura")
    #expect(!canSaveProfile(loaded, current: loaded))
    var tooLong = loaded
    tooLong.displayName = String(repeating: "字", count: 41)
    #expect(!canSaveProfile(tooLong, current: loaded))
    var edited = loaded
    edited.callName = "宝子"
    edited.accent = "#2f4bb0"
    #expect(canSaveProfile(edited, current: loaded))
    #expect(profileAccentHex("cobalt") == "#2f4bb0")
    #expect(profileAccentHex("#aabbcc") == "#aabbcc")
    #expect(profileAccentHex("nope") == nil)

    try await memory.syncCloudProfile(
        edited,
        connected: false,
        fetchCloud: { stored },
        saveCloud: { incoming in
            stored = DesktopProfile(
                displayName: incoming.displayName,
                callName: incoming.callName,
                bio: incoming.bio,
                avatar: incoming.avatar,
                accent: incoming.accent,
                style: incoming.style,
                revision: "rev-2",
                updatedAt: 2000
            )
            return stored
        }
    )
    #expect(memory.profile?.revision == "rev-2")
    #expect(memory.profile?.callName == "宝子")
    memory.clearComputer()
    #expect(memory.profile?.revision == "rev-2")
    memory.clear()
    #expect(memory.profile == nil)
}

@Test func ribbonHasRoomForItsOwnTravel() {
    #expect(RibbonZone(distance: 24) == .end)
    #expect(RibbonZone(distance: 116 - 56) == .between)
    #expect(RibbonZone(distance: 24 + 56) == .between)
    #expect(RibbonZone(distance: 116) == .far)
}

@Test func onlyVisibleClipsExportInConversationOrder() throws {
    func clip(_ role: String, _ text: String, file: String? = nil) -> ChatClip? {
        var parts = [OpenClawChatMessageContent(type: "text", text: text, mimeType: nil, fileName: nil, content: nil)]
        if let file {
            parts.append(OpenClawChatMessageContent(type: "file", text: nil, mimeType: "application/pdf", fileName: file, content: nil))
        }
        return ChatClip(OpenClawChatMessage(role: role, content: parts, timestamp: nil))
    }
    #expect(clip("tool", "hidden") == nil)
    #expect(clip("user", "[System] hidden") == nil)
    let reply = try #require(clip("assistant", "Done"))
    let file = try #require(clip("user", "See attached.", file: "/private/Brief.pdf"))
    #expect(file.matches(.files, " brief "))
    #expect(!file.matches(.replies, ""))
    #expect(reply.matches(.replies, "done"))
    #expect(ChatClip.export([file, reply], selected: [reply.id, file.id]) == "我：\nBrief.pdf\n\nPinkie：\nDone")
}

@Test func dockFollowsDragBeforeSnapping() {
    #expect(!RibbonDrag.settle(progress: 0.49, velocity: 0))
    #expect(RibbonDrag.settle(progress: 0.51, velocity: 0))
    #expect(RibbonDrag.settle(progress: 0.2, velocity: 500))
    #expect(!RibbonDrag.settle(progress: 0.8, velocity: -500))
    #expect(RibbonDrag.travel(-7) == 0)
    #expect(RibbonDrag.travel(60) == 0.5)
    #expect(RibbonDrag.travel(210) == 1)
}

@Test func pocketFilePinsChunksAndRejectsCorruption() async throws {
    let item = PocketFile(id: "a", title: "../a.txt", kind: "doc", run: "r", sha: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", v: 4, size: 3, at: 1, ready: true)
    let client = PocketWorkClient { _, params, _ in
        let offset = params.contains("\"offset\":0") ? 0 : 1
        return Data(jsonText(["offset": offset, "data": offset == 0 ? "YQ==" : "YmM="]).utf8)
    }
    let url = try await client.fetch(item, session: "session") { _ in }
    defer { try? FileManager.default.removeItem(at: url) }
    #expect(url.lastPathComponent == "a.txt")
    #expect(try Data(contentsOf: url) == Data("abc".utf8))
    let corrupt = PocketWorkClient { _, _, _ in Data(#"{"offset":0,"data":"YWJk"}"#.utf8) }
    await #expect(throws: PinkieProblem.self) {
        _ = try await corrupt.fetch(item, session: "session") { _ in }
    }
}

@Test func deskKeysUseDistinctDesktopCombinations() {
    let keys = Dictionary(uniqueKeysWithValues: KeyPanel.keys)
    #expect(keys["保存"] == "ctrl+s")
    #expect(keys["切换窗口"] == "alt+tab")
    #expect(keys["另存为"] == "ctrl+shift+s")
}

@Test func chatSaveAndHandoffDoNotExposeLocalPathsOrMaskUnrelatedWork() {
    let args: [String: Any] = ["action": "run_steps", "outputFile": "personal/report.pdf"]
    #expect(activeWorkLabel(pendingRunCount: 1, toolName: "computer", toolArgs: args, streamingText: "收到了") == "正在操作电脑 · 保存并核对文件")
    #expect(activeWorkLabel(pendingRunCount: 1, toolName: "computer", toolArgs: args, streamingText: "正在处理", controlLabel: "你在操作") == "你在操作")
    #expect(activeWorkLabel(pendingRunCount: 1, toolName: nil, toolArgs: nil, streamingText: "", controlLabel: "你在操作") == "你在操作")
    #expect(activeWorkLabel(pendingRunCount: 1, toolName: "clekk_memory", toolArgs: nil, streamingText: nil, controlLabel: "你在操作") == "正在整理手机记忆")
}

@Test func pocketDeskWiringKeepsTerminalStateAndTakeoverRules() throws {
    let doneTurn = PocketTurn(id: "r1", stage: "已完成", state: "done", since: 100, at: 200, steps: 2, failed: 0)
    let lateTurn = PocketTurn(id: "r1", stage: "迟到的执行中", state: "running", since: 100, at: 150, steps: 1, failed: 0)
    let file = PocketFile(id: "f1", title: "Pinkie.pdf", kind: "doc", run: "r1", sha: "abc", v: 1, size: 10, at: 200, ready: true)
    let doneShelf = PocketShelf(tasks: [doneTurn], files: [file])
    let lateShelf = PocketShelf(tasks: [lateTurn], files: [file])

    let task = try #require(latestPhoneTask(doneShelf))
    #expect(task == PhoneTask(id: "r1", state: "done", stage: "已完成", steps: 2, failed: 0, hasWork: true))

    var progress = PhoneTaskProgress(session: "s1")
    progress.requested()
    progress.received(0, task)
    progress.requested()
    progress.received(0, latestPhoneTask(lateShelf))
    let merged = mergePocketShelf(doneShelf, incoming: lateShelf, accepted: progress.task)
    #expect(merged.tasks.first?.state == "done")

    let status = progress.status(PhoneScene(pending: true, replying: false, takenOver: true, foreground: true, connected: true))
    #expect(deskHeadline(liveLabel: "你在操作", takenOver: true, working: true, taskStatus: status, pending: true, toolStatus: "正在操作电脑") == "你在操作")
    #expect(deskSubtitle(connected: true, failures: 3, hasShelf: true, page: 0) == "暂时读不到最新进度，点刷新重试。")
    #expect(deskSubtitle(connected: true, failures: 3, hasShelf: false, page: 0) == "工作台暂不可用，请检查电脑版本和手机访问开关。")
}

@Test func cloudWorkspaceIsGatedWithoutRequiringDesktopConnection() {
    for plan in ["dev", "max"] {
        #expect(cloudWorkspaceURL(plan)?.absoluteString == "https://api.cle0726.cv/cloud/")
    }
    for plan: String? in [nil, "free", "plus", "pro", "admin", "MAX"] {
        #expect(cloudWorkspaceURL(plan) == nil)
    }
}
