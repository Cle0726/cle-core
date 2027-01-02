import Foundation
import Testing
@testable import Pinkie

@Suite(.serialized)
struct DirectChatTests {
    private let session = PinkieSession(username: "studio", deviceId: "phone", linkToken: "link", modelKey: "key")

    @Test func chatStreamDeliversDeltasAndHandlesUnauthorized() async throws {
        let pieces = ["你好，", "碧琪在手机上！"].map { "data: {\"choices\":[{\"delta\":{\"content\":\"\($0)\"}}]}\n\n" }.joined()
        let api = FakeWeb.api(["POST /v1/chat/completions": (200, pieces + "data: [DONE]\n\n")])
        actor Collector {
            var chunks: [String] = []
            func add(_ s: String) { self.chunks.append(s) }
        }
        let collector = Collector()
        let full = try await api.chatStream(
            self.session,
            messages: [
                DirectChatTurn(role: "system", content: "sys"),
                DirectChatTurn(role: "user", content: "hi"),
            ],
            onDelta: { chunk in await collector.add(chunk) })
        #expect(full == "你好，碧琪在手机上！")
        #expect(await collector.chunks == ["你好，", "碧琪在手机上！"])
        #expect(FakeWeb.calls.first?.headers["Authorization"] == "Bearer key")

        let piece = #"data: {"choices":[{"delta":{"content":"<remember>测试</remember>"}}]}"#
        let interrupted = FakeWeb.api(["POST /v1/chat/completions": (200, piece + "\n\n")])
        let incomplete = await #expect(throws: PinkieProblem.self) {
            try await interrupted.chatStream(self.session, messages: [DirectChatTurn(role: "user", content: "记住测试")], onDelta: { _ in })
        }
        #expect(incomplete?.text == "回复中断，没记上。")

        let unauthApi = FakeWeb.api(["POST /v1/chat/completions": (401, #"{"error":{"code":"UNAUTHORIZED","message":"登录已失效"}}"#)])
        let err = await #expect(throws: PinkieProblem.self) {
            try await unauthApi.chatStream(self.session, messages: [DirectChatTurn(role: "user", content: "hi")], onDelta: { _ in })
        }
        #expect(err?.signedOut == true)
        #expect(err?.text == "登录已失效")
    }

    @MainActor @Test func directChatPersistsPerAccountAndResetsCleanly() async throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: "direct-chat-test-\(UUID().uuidString)", directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: dir) }
        let file = dir.appending(path: "direct-chat.json")

        let chat = PinkieDirectChat(
            file: file,
            transport: { _, onDelta in
                await onDelta("碧琪")
                await onDelta("收到啦")
                return "碧琪收到啦"
            })
        chat.bind(username: "alice")
        #expect(chat.send("早上好", timetable: Timetable()))
        await chat.waitForIdle()

        #expect(!chat.sending)
        #expect(chat.streamingText == nil)
        #expect(chat.lastEnding?.state == "final")
        #expect(chat.messages.map(\.text) == ["早上好", "碧琪收到啦"])

        let reopened = PinkieDirectChat(file: file)
        reopened.bind(username: "alice")
        #expect(reopened.messages.count == 2)
        reopened.bind(username: "bob")
        #expect(reopened.messages.isEmpty)

        chat.reset()
        #expect(chat.messages.isEmpty)
    }

    @Test func oversizedRequestIsNotSentToEveryFallback() async {
        let api = FakeWeb.api(["POST /v1/chat/completions": (413, "")])
        let problem = await #expect(throws: PinkieProblem.self) {
            try await api.chatStream(self.session, messages: [DirectChatTurn(role: "user", content: "hi")], onDelta: { _ in })
        }
        #expect(problem?.text.contains("过长") == true)
        #expect(FakeWeb.calls.count == 1)
    }

    @Test @MainActor func interruptedTurnIsManualAndStopKeepsTheDraft() async {
        let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let chat = PinkieDirectChat(file: file)
        chat.bind(username: "a")
        #expect(chat.send("one", timetable: Timetable()))
        chat.draft = "next"
        let recovered = PinkieDirectChat(file: file, transport: { _, _ in "done" })
        recovered.bind(username: "a")
        #expect(recovered.canRetry)
        #expect(!recovered.sending)
        chat.stop()
        #expect(!chat.sending)
        #expect(chat.draft == "next")
        #expect(chat.lastEnding?.state == "aborted")
        #expect(recovered.retry(timetable: Timetable()))
        await recovered.waitForIdle()
        #expect(recovered.messages.map(\.text) == ["one", "done"])
        #expect(!recovered.canRetry)
        chat.bind(username: "b")
        #expect(chat.draft.isEmpty)
        #expect(!chat.canRetry)
    }

    @Test @MainActor func retryAfterTransportErrorDoesNotDuplicateTheQuestion() async {
        let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let chat = PinkieDirectChat(file: file)
        chat.bind(username: "a")
        #expect(chat.send("hello", timetable: Timetable()))
        await chat.waitForIdle()
        #expect(chat.canRetry)
        chat.setTransport { turns, _ in turns.last?.content ?? "missing" }
        #expect(chat.retry(timetable: Timetable()))
        await chat.waitForIdle()
        #expect(chat.messages.map(\.role) == ["user", "assistant"])
        #expect(chat.messages.last?.text == "hello")
        #expect(!chat.canRetry)
    }

    @Test func backGestureUsesTheInwardDirectionOnBothEdges() {
        #expect(shouldReturnFromRoom(base: 0, predicted: 200, sign: 1, width: 360))
        #expect(shouldReturnFromRoom(base: 0, predicted: -200, sign: -1, width: 360))
        #expect(!shouldReturnFromRoom(base: 0, predicted: 200, sign: -1, width: 360))
        #expect(!shouldReturnFromRoom(base: 0, predicted: 20, sign: 1, width: 360))
    }

    @Test @MainActor func schoolRendererLossEnablesManualRetry() {
        let site = SchoolSite()
        defer { site.close() }
        site.webViewWebContentProcessDidTerminate(site.view)
        #expect(site.unreachable)
        #expect(!site.loading)
    }

    @Test func systemPromptIncludesTodayAndTomorrowTimetable() throws {
        let timetable = Timetable(
            semesterStart: "2026-09-07",
            slots: [
                TimeSlot(number: 1, start: "08:00", end: "08:45"),
                TimeSlot(number: 2, start: "08:55", end: "09:40"),
                TimeSlot(number: 3, start: "10:00", end: "10:45"),
            ],
            courses: [
                Course(id: "c1", name: "高等数学", teacher: "王老师", room: "一教101", day: 1, from: 1, to: 2, weeks: [1]),
                Course(id: "c2", name: "大学英语", teacher: "李老师", room: "外语楼203", day: 2, from: 3, to: 3, weeks: [1]),
                Course(id: "c3", name: "概率论", teacher: "周老师", room: "教二-305", day: 3, from: 1, to: 2, weeks: [2]),
            ],
            remindBefore: 15)
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = try #require(TimeZone(secondsFromGMT: 0))
        let now = try #require(cal.date(from: DateComponents(year: 2026, month: 9, day: 7, hour: 7, minute: 40)))
        let prompt = buildDirectSystemPrompt(timetable: timetable, now: now, calendar: cal)
        #expect(prompt.contains("第1周"))
        #expect(prompt.contains("课前 15 分钟本地提醒"))
        #expect(prompt.contains("08:00-09:40 高等数学 · 一教101（王老师）"))
        #expect(prompt.contains("10:00-10:45 大学英语 · 外语楼203（李老师）"))
        #expect(prompt.contains("本周课表（第1周，9月7日-9月13日）："))
        #expect(prompt.contains("下周课表（第2周，9月14日-9月20日）："))
        #expect(prompt.contains("9月16日 周三：08:00-09:40 概率论 · 教二-305（周老师）"))
        #expect(prompt.contains("全部排课"))
        #expect(prompt.contains("不要让用户截图课表"))
        let week2Sat = try #require(cal.date(from: DateComponents(year: 2026, month: 9, day: 19, hour: 10, minute: 0)))
        let emptyNextPrompt = buildDirectSystemPrompt(timetable: timetable, now: week2Sat, calendar: cal)
        #expect(emptyNextPrompt.contains("下周课表（第3周，9月21日-9月27日）：无课（当前课表未排课）"))
    }

    @Test func rankUpstreamModelsFiltersMediaAndPrioritizesLightModels() {
        let ranked = PinkieAccountAPI.rankUpstreamModels([
            "dall-e-3",
            "veo-3-video",
            "text-embedding-3-small",
            "claude-opus-4",
            "custom-fast-v2",
            "gemini-3-flash-preview",
        ])
        #expect(ranked == ["gemini-3-flash-preview", "custom-fast-v2", "claude-opus-4"])
        #expect(PinkieAccountAPI.rankUpstreamModels([]) == PinkieAccountAPI.phoneLightModels)
    }

    @MainActor @Test func combinedRememberAndTodoSavesBoth() throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: "combo-test-\(UUID().uuidString)", directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: dir) }
        let memories = LocalMemory()
        memories.bind(dir)
        let todos = PhoneTodos(now: { 1_700_000_000_000 })
        todos.bind(dir)
        let reply = """
        好的，碧琪帮你记下啦。
        <remember>每周五下午有例会</remember>
        <todo>{"title":"交实验报告","due":"2027-03-01 15:00"}</todo>
        """
        let visible = memories.finish("记住我每周五下午有例会，并提醒我交实验报告", reply) { todos.keepFrom($0) }
        #expect(visible == "好的，碧琪帮你记下啦。")
        #expect(memories.records.map(\.text) == ["每周五下午有例会"])
        #expect(todos.items.map(\.title) == ["交实验报告"])
    }

    @MainActor @Test func computerTaskDispatchSeparatesPhoneChatAndPreservesLegacyHistory() async throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: "dispatch-test-\(UUID().uuidString)", directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: dir) }
        let file = dir.appending(path: "direct-chat.json")

        // Verify raw <computer_task> tags are stripped during streaming and parsed cleanly.
        #expect(PhoneLocal.visible("好的，我派给电脑去查。\n<computer_ta", streaming: true) == "好的，我派给电脑去查。")
        let rawReply = """
        好的，马上派给电脑上的碧琪去查学习通。
        <computer_task>{"title":"查学习通","prompt":"打开学习通查看未完成任务点"}</computer_task>
        """
        #expect(PhoneLocal.visible(rawReply) == "好的，马上派给电脑上的碧琪去查学习通。")
        let parsed = try #require(PhoneLocal.computerTask(from: rawReply))
        #expect(parsed.title == "查学习通")
        #expect(parsed.prompt == "打开学习通查看未完成任务点")

        // Online prompt instructs <computer_task>; offline prompt tells user computer is disconnected.
        #expect(buildDirectSystemPrompt(timetable: Timetable(), computer: .ready).contains("<computer_task>"))
        #expect(buildDirectSystemPrompt(timetable: Timetable(), computer: .offline).contains("当前未连接"))

        // Dispatch fires when computer is online and result appends idempotently.
        var dispatched: [ComputerTaskRequest] = []
        var online = true
        let chat = PinkieDirectChat(file: file, transport: { _, _ in rawReply })
        chat.setComputerBridge(availability: { online ? .ready : .offline }, onDispatch: { req in
            dispatched.append(req)
            return online
        })
        chat.bind(username: "alice")
        #expect(chat.send("帮我查电脑上的学习通", timetable: Timetable()))
        await chat.waitForIdle()
        #expect(dispatched == [parsed])
        #expect(chat.messages.last?.text == "好的，马上派给电脑上的碧琪去查学习通。")

        chat.appendComputerResult(title: "查学习通", text: "还有 2 个任务点未完成。", runKey: "run-1")
        chat.appendComputerResult(title: "查学习通", text: "还有 2 个任务点未完成。", runKey: "run-1")
        #expect(chat.messages.filter { $0.fromComputer == true }.count == 1)

        // When computer is offline, user is explicitly told instead of silently failing.
        online = false
        #expect(chat.send("再查一次电脑文件", timetable: Timetable()))
        await chat.waitForIdle()
        #expect(chat.messages.last?.text.contains("电脑现在还没连上") == true)

        // Legacy username|hostHash owner migrates cleanly without wiping offline history.
        let legacyJSON = #"{"username":"alice|deadbeef","messages":[{"id":"m1","role":"user","text":"保留历史","timestampMs":1}]}"#
        try legacyJSON.write(to: file, atomically: true, encoding: .utf8)
        let migrated = PinkieDirectChat(file: file)
        migrated.bind(username: "alice")
        #expect(migrated.messages.map(\.text) == ["保留历史"])
    }

    @Test @MainActor func onlyCompletedComputerTasksAreReportedAsDone() {
        let chat = PinkieDirectChat()
        let cases: [(ComputerResult, String, String)] = [
            (.stopped, "请求停止", "aborted"), (.offline, "电脑断开", "error"),
            (.failed, "电脑未完成", "error"), (.done, "电脑完成", "final"),
        ]
        for (result, label, ending) in cases {
            chat.appendComputerResult(title: "写报告", text: "回执", runKey: label, result: result)
            #expect(chat.messages.last?.text == "【\(label) · 写报告】\n回执")
            #expect(chat.lastEnding?.state == ending)
        }
    }

    @MainActor @Test func phoneAnswersWhileComputerIsBusyWithoutReplacingItsTaskOrDraft() async throws {
        let raw = #"已派出。<computer_task>{"title":"报告","prompt":"写报告"}</computer_task>"#
        let chat = PinkieDirectChat(transport: { turns, _ in
            if turns.last?.content == "PPT 怎么开场" {
                #expect(turns.first?.content.contains("PPT 怎么开场") == true)
                #expect(turns.first?.content.contains("<computer_task>") == false)
                return "先问大家一个问题。"
            }
            return raw
        })
        var computer = DirectComputer.ready
        var dispatched: [String] = []
        chat.setComputerBridge(availability: { computer }, onDispatch: { task in
            dispatched.append(task.title)
            computer = .busy
            return true
        })
        #expect(chat.send("写报告", timetable: Timetable()))
        await chat.waitForIdle()
        #expect(chat.send("PPT 怎么开场", timetable: Timetable()))
        await chat.waitForIdle()
        #expect(chat.messages.last?.text == "先问大家一个问题。")
        for state in [DirectComputer.busy, .draft] {
            computer = state
            #expect(chat.send("再写一篇", timetable: Timetable()))
            await chat.waitForIdle()
            #expect(chat.messages.last?.text == state.blocked)
        }
        #expect(dispatched == ["报告"])
    }

    @MainActor @Test func computerMustBeReadyAtBothEndsOfTheStream() async {
        var computer = DirectComputer.ready
        var calls = 0
        let chat = PinkieDirectChat(transport: { _, _ in
            #"<computer_task>{"title":"报告","prompt":"写报告"}</computer_task>"#
        })
        chat.setComputerBridge(availability: { computer }, onDispatch: { _ in
            calls += 1
            return true
        })
        // send captures availability now. Its main actor task cannot finish before the next await.
        for _ in 0..<2 {
            #expect(chat.send("写报告", timetable: Timetable()))
            computer = computer == .ready ? .busy : .ready
            await chat.waitForIdle()
            #expect(chat.messages.last?.text == DirectComputer.busy.blocked)
        }
        #expect(calls == 0)
    }

    @Test @MainActor func computerReceiptDoesNotStealPhoneRetryOrInterruptRecovery() async {
        let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let chat = PinkieDirectChat(file: file)
        chat.bind(username: "a")
        #expect(chat.send("几点下课？", timetable: Timetable()))
        chat.appendComputerResult(title: "报告", text: "第一份", runKey: "1")
        let restored = PinkieDirectChat(file: file)
        restored.bind(username: "a")
        #expect(restored.canRetry)
        #expect(restored.messages.last?.text == "几点下课？")

        // The default test transport fails. A second receipt must not hide the retry either.
        await chat.waitForIdle()
        #expect(chat.canRetry)
        chat.appendComputerResult(title: "报告", text: "第二份", runKey: "2")
        #expect(chat.canRetry)
        #expect(chat.messages.filter { $0.fromComputer == true }.allSatisfy { $0.failed != true })
        chat.setTransport { turns, _ in turns.last?.content == "几点下课？" ? "两点。" : "错位" }
        #expect(chat.retry(timetable: Timetable()))
        await chat.waitForIdle()
        #expect(chat.messages.map(\.text) == ["【电脑完成 · 报告】\n第一份", "【电脑完成 · 报告】\n第二份", "几点下课？", "两点。"])
    }
}
