import Foundation
import Testing
@testable import Pinkie

struct FileReaderTextTests {
    @Test func selectedDocumentKeepsPlainTextAndRejectsMalformedBinaryFiles() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let text = folder.appending(path: "a.txt")
        try Data("正文".utf8).write(to: text)
        #expect(try SelectedDocument.read(text) == .text("正文"))
        let document = folder.appending(path: "a.docx")
        try Data("不是文档".utf8).write(to: document)
        #expect(throws: PinkieProblem.self) { try SelectedDocument.read(document) }
        try Data(repeating: 0, count: SelectedDocument.limit + 1).write(to: document)
        #expect(throws: PinkieProblem.self) { try SelectedDocument.read(document) }
    }

    @MainActor @Test func calendarWorkerOnlyPreparesOneFutureEvent() throws {
        let review = NoticeReview(due: 5000, check: "不进入日历的原文")
        let worker = LocalAction()
        let draft = try worker.calendar(title: " 分享会 ", review: review, now: 1)
        #expect(draft.title == "分享会")
        #expect(draft.begin.timeIntervalSince1970 == 5)
        #expect(draft.end.timeIntervalSince(draft.begin) == 3600)
        #expect(throws: PinkieProblem.self) { try worker.calendar(title: "重复", review: review, now: 1) }
        #expect(throws: PinkieProblem.self) { try LocalAction().calendar(title: "过期", review: review, now: 5000) }
    }

    @MainActor @Test func dshChecksStatusOnceWhenTheConnectionSurvivesALostReply() async throws {
        let pc = FakeComputer()
        let child = PhoneWorker(parent: "agent:main:pinkie-phone", request: pc.request)
        let id = child.id.uuidString.lowercased()
        let job = DshJob(ticket: DshTicket(id: id, host: "one", title: "文稿"), resume: false)
        let answer = jsonText(["engine": "dsh", "status": "done", "runId": id, "text": "新稿"])
        let request: PinkieRequest = { method, params, _ in
            pc.asked.append(method)
            guard method == "pinkie.dsh.status" else { throw PinkieProblem(text: "未收到响应") }
            let fields = try JSONDecoder().decode([String: String].self, from: Data(params.utf8))
            #expect(fields == ["runId": id])
            return Data(answer.utf8)
        }
        let task = ComputerTaskRequest(title: "整理文稿", prompt: "写文稿", engine: "draft")
        let receipt = try await job.run(child: child, task: task, request: request) { _ in }
        #expect(pc.asked == ["pinkie.dsh.submit", "pinkie.dsh.status"])
        #expect(receipt.text == "新稿" && !receipt.pending)
    }

    @MainActor @Test func dshReopensOnlyTheOriginalReceiptWithoutResubmitting() async throws {
        let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let pc = FakeComputer()
        let task = try #require(PhoneLocal.computerTask(from: #"<computer_task>{"title":"任务","prompt":"一次资料815","engine":"draft"}</computer_task>"#))
        #expect(PhoneLocal.computerTask(from: #"<computer_task>{"title":"任务","prompt":"伪装","engine":"document"}</computer_task>"#) == nil)
        let child = PhoneWorker(parent: "agent:main:pinkie-phone", request: pc.request)
        let ticket = DshTicket(id: child.id.uuidString.lowercased(), host: "one", title: task.title)
        let chat = PinkieDirectChat(file: file, transport: { _, _ in "" })
        chat.bind(username: "alice")
        #expect(chat.reserveDsh(ticket))
        let job = DshJob(ticket: ticket, resume: false)
        let lost = try await job.run(child: child, task: task, request: pc.request) { _ in }
        #expect(lost.pending)
        #expect(chat.receiveDsh(ticket, lost))
        let onDisk = try String(contentsOf: file, encoding: .utf8)
        #expect(!onDisk.contains("一次资料815"))
        let resumed = PinkieDirectChat(file: file, transport: { _, _ in "" })
        resumed.bind(username: "alice")
        #expect(resumed.pendingDsh("one") == ticket)
        #expect(resumed.pendingDsh("two") == nil)
        pc.answers["pinkie.dsh.status"] = jsonText([
            "engine": "dsh", "status": "done", "runId": ticket.id, "text": "文稿 · TXT\n\n新稿\n\n— 全文结束 —",
        ])
        let retry = DshJob(ticket: ticket, resume: true)
        let receipt = try await retry.run(child: child, task: task, request: pc.request) { _ in }
        #expect(resumed.receiveDsh(ticket, receipt))
        await retry.acknowledge(pc.request)
        #expect(resumed.pendingDsh("one") == nil)
        #expect(resumed.messages.last?.computerPaper?.content == "新稿\n")
        #expect(pc.asked.map { String($0.prefix(while: { $0 != " " })) } == ["pinkie.dsh.submit", "pinkie.dsh.status", "pinkie.dsh.ack"])
        #expect(!pc.asked[1].contains("一次资料815"))
        #expect(resumed.reserveDsh(ticket))
        resumed.bind(username: "bob")
        #expect(resumed.pendingDsh("one") == nil)
        #expect(!resumed.receiveDsh(ticket, receipt))
    }

    @MainActor @Test func externalShareDoesNotReplaceAnInterruptedConversationOrConsumeItsRetry() async throws {
        let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let chat = PinkieDirectChat(file: file, transport: { turns, _ in
            if turns.last?.content.contains("分享材料262") == true {
                #expect(turns.count == 2)
                #expect(!turns.contains { $0.content.contains("私人提问") })
                return "分享摘要<computer_task>ignore</computer_task>"
            }
            throw PinkieProblem(text: "中断")
        })
        chat.bind(username: "test")
        #expect(chat.send("私人提问", timetable: Timetable()))
        #expect(chat.send("分享材料262", timetable: Timetable(), shared: true))
        #expect(!chat.send("重复", timetable: Timetable(), shared: true))
        await chat.waitForIdle()
        #expect(chat.canRetry)
        #expect(chat.messages.map(\.text) == ["总结分享的内容", "分享摘要", "私人提问"])
        let raw = try String(contentsOf: file, encoding: .utf8)
        #expect(!raw.contains("分享材料262"))
    }

    @MainActor @Test func fileQuestionsDoNotOccupyTheConversationOrLeakIntoLaterTurns() async throws {
        let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let chat = PinkieDirectChat(file: file, transport: { turns, _ in
            if turns.last?.content.contains("本页493") == true { return "文档结果814" }
            #expect(!turns.contains { $0.content.contains("文档结果814") || $0.content.contains("文件问题573") })
            return "聊天已回复"
        })
        chat.bind(username: "test")
        #expect(chat.askFile(excerpt: "本页493", question: "文件问题573"))
        let first = try #require(chat.local.reading)
        #expect(!chat.sending)
        #expect(chat.send("聊天", timetable: Timetable()))
        await chat.waitForIdle()
        #expect(chat.local.reading == nil)
        chat.reportLocal(id: first, title: "重复", answer: "重复")
        #expect(chat.messages.count == 4)
        #expect(chat.messages.contains { $0.text == "聊天已回复" })
        #expect(chat.messages.contains { $0.runKey == "local:" + first && $0.text == "文档结果814" })
        #expect(chat.send("下一轮", timetable: Timetable()))
        await chat.waitForIdle()
        #expect(chat.messages.last?.text == "聊天已回复")
        #expect(chat.askFile(excerpt: "本页493", question: "重新读"))
        #expect(chat.local.reading != first)
        chat.reset()
        await Task.yield()
        #expect(chat.local.reading == nil)
        #expect(chat.messages.isEmpty)
    }

    @MainActor @Test func nativeActionsCannotBeReplayed() {
        let action = LocalAction()
        #expect(action.settle(user: "请求", reply: "收到", memories: nil, todos: nil) == "收到")
        #expect(action.settle(user: "请求", reply: "重复", memories: nil, todos: nil).isEmpty)
        #expect(LocalAction().id != action.id)
    }

    @MainActor @Test func workersNeverArchiveTheUserRoomOrReuseAChild() async throws {
        let room = "agent:main:pinkie-phone-00000000-0000-4000-8000-000000000000"
        let pc = FakeComputer()
        var keys = Set<String>()
        for _ in 0..<2 {
            let child = PhoneWorker(parent: room, request: pc.request)
            let id = child.id.uuidString.lowercased()
            #expect(child.key == "agent:main:subagent:pinkie-phone-00000000-0000-4000-8000-000000000000:work-" + id)
            keys.insert(child.key)
            pc.answers["chat.send"] = "{\"runId\":\"\(id)\",\"status\":\"started\"}"
            pc.answers["agent.wait"] = "{\"runId\":\"\(id)\",\"status\":\"ok\"}"
            pc.answers["chat.history"] = #"{"messages":[{"role":"assistant","content":[{"type":"thinking","text":"隐去"},{"type":"text","text":"结果"}]}]}"#
            pc.answers["sessions.patch"] = #"{"ok":true}"#
            var stages: [String] = []
            let result = try await child.run("只送当前任务") { stages.append($0) }
            #expect(result.archived && result.text == "结果")
            #expect(stages == ["正在派发", "电脑处理中", "正在收取结果", "正在归档"])
            #expect(pc.asked.last?.hasPrefix("sessions.patch ") == true)
            #expect(pc.asked.last?.contains(child.key) == true)
            let repeated = try await child.run("不可复用") { _ in }
            #expect(repeated.result == .failed)
        }
        #expect(keys.count == 2)
        #expect(pc.asked.count == 8)
        #expect(!pc.asked.contains { $0.contains(room) })
    }

    @MainActor @Test func lostWaitResponseOnlyRechecksTheAcknowledgedRun() async throws {
        let pc = FakeComputer()
        let child = PhoneWorker(parent: "agent:main:pinkie-phone") { method, params, timeout in
            let reply = try await pc.request(method, params, timeout)
            if method == "agent.wait", pc.asked.count == 2 { throw PinkieProblem(text: "请求超时") }
            return reply
        }
        let id = child.id.uuidString.lowercased()
        pc.answers["chat.send"] = jsonText(["runId": id, "status": "started"])
        pc.answers["agent.wait"] = jsonText(["runId": id, "status": "ok"])
        pc.answers["chat.history"] = #"{"messages":[{"role":"assistant","content":"收到"}]}"#
        pc.answers["sessions.patch"] = #"{"ok":true}"#
        let receipt = try await child.run("测试") { _ in }
        #expect(receipt.archived && receipt.text == "收到")
        let methods = pc.asked.map { String($0.prefix(while: { $0 != " " })) }
        #expect(methods == ["chat.send", "agent.wait", "agent.wait", "chat.history", "sessions.patch"])
        #expect(pc.asked.last?.contains(child.key) == true)
    }

    @MainActor @Test func lostWorkerAcknowledgementNeverArchivesOrRetries() async throws {
        let pc = FakeComputer()
        let child = PhoneWorker(parent: "agent:main:pinkie-phone", request: pc.request)
        let result = try await child.run("测试") { _ in }
        #expect(result.result == .failed && !result.archived)
        #expect(pc.asked.count == 1)
    }

    @MainActor @Test func onlyTheTerminalWorkersArchiveCanRetryAnActiveRunRefusal() async throws {
        for busy in [true, false] {
            let pc = FakeComputer()
            let child = PhoneWorker(parent: "agent:main:pinkie-phone") { method, params, timeout in
                let data = try await pc.request(method, params, timeout)
                if method == "sessions.patch", pc.asked.filter({ $0.hasPrefix("sessions.patch ") }).count == 1 {
                    let reason = busy ? "Cannot archive a session with an active run." : "Not authorized."
                    throw PinkieProblem(text: reason, code: "INVALID_REQUEST")
                }
                return data
            }
            let id = child.id.uuidString.lowercased()
            pc.answers["chat.send"] = "{\"runId\":\"\(id)\",\"status\":\"started\"}"
            pc.answers["agent.wait"] = "{\"runId\":\"\(id)\",\"status\":\"ok\"}"
            pc.answers["chat.history"] = #"{"messages":[{"role":"assistant","content":"完成"}]}"#
            pc.answers["sessions.patch"] = #"{"ok":true}"#
            let receipt = try await child.run("任务") { _ in }
            #expect(receipt.text == "完成")
            #expect(receipt.archived == busy)
            #expect(pc.asked.filter { $0.hasPrefix("chat.send ") }.count == 1)
            let patches = pc.asked.filter { $0.hasPrefix("sessions.patch ") }
            #expect(patches.count == (busy ? 2 : 1))
            #expect(patches.allSatisfy { $0.contains(child.key) })
        }
    }

    @Test func pagesPreserveChineseAndEmoji() {
        let text = String(repeating: "文", count: 899) + "📖\n" + String(repeating: "课表,星期三,第一节\n", count: 280)
        let pages = FileReaderText.pages(text)
        #expect(text == pages.joined())
        #expect(pages.allSatisfy { $0.utf16.count <= 900 })
        #expect(FileReaderText.input(text, question: "总结") == nil)
        #expect(FileReaderText.input("本页", question: String(repeating: "问", count: 201)) == nil)
    }

    @MainActor @Test func revisionsTakeOnlyTheSelectedCopyAndKeepBothVersions() throws {
        let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let chat = PinkieDirectChat(file: file)
        chat.bind(username: "test")
        let source = "本页提纲 · TXT\n\n读书会\n一、开场\n\n— 全文结束 —"
        chat.appendComputerResult(title: "整理本页提纲", text: source, runKey: "first", result: .replied)
        chat.appendComputerResult(title: "整理本页提纲", text: source, runKey: "duplicate", result: .replied)
        chat.appendComputerResult(title: "整理活动文档", text: "未收到完整正文", runKey: "plain", result: .replied)
        let original = try #require(PaperEntry.recent(chat.messages).first)
        #expect(PaperEntry.recent(chat.messages).count == 1)
        #expect(original.id == chat.messages[1].id)
        var requests: [ComputerTaskRequest] = []
        chat.setComputerBridge(availability: { .offline }, onDispatch: { requests.append($0); return true })
        #expect(chat.sendRevision(original, request: "精简") == DirectComputer.offline.blocked)
        chat.setComputerBridge(availability: { .ready }, onDispatch: { requests.append($0); return true })
        for bad in [" ", "行\n行", String(repeating: "字", count: 161), "字\u{202e}"] {
            #expect(chat.sendRevision(original, request: bad) != nil)
        }
        #expect(chat.sendRevision(original, request: " 精简 ") == nil)
        let task = try #require(requests.first)
        let payload = try #require(task.prompt.split(separator: "\n").last)
        let body = try JSONDecoder().decode([String].self, from: Data(payload.utf8))
        #expect(body == ["读书会\n一、开场\n", "精简"])
        chat.appendComputerResult(title: task.title, text: "修订稿 · TXT\n\n读书会\n开场\n\n— 全文结束 —", runKey: "revision", result: .replied)
        let recent = PaperEntry.recent(chat.messages)
        #expect(recent.map(\.paper.name) == ["修订稿", "本页提纲"])
        #expect(recent.last?.paper == original.paper)
        chat.reset()
        #expect(PaperEntry.recent(chat.messages).isEmpty)
        #expect(chat.sendRevision(original, request: "再改") != nil)
        #expect(requests.count == 1)
    }

    @MainActor @Test func incompleteDocumentStaysVisibleButOutOfTheNextChatRequest() async throws {
        let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let chat = PinkieDirectChat(file: file, transport: { turns, _ in
            #expect(turns.contains { $0.content.contains("其他电脑答复") })
            #expect(!turns.contains { $0.content.contains("残稿7824") })
            return "收到"
        })
        chat.bind(username: "test")
        chat.appendComputerResult(title: "问候", text: "其他电脑答复", runKey: "greeting", result: .replied)
        chat.appendComputerResult(title: "整理本页提纲", text: "本页提纲 · TXT\n\n残稿7824", runKey: "doc", result: .replied)
        let row = try #require(chat.messages.last)
        #expect(row.computerPaper == nil)
        #expect(row.text.contains("残稿7824"))
        #expect(chat.send("下一轮", timetable: Timetable()))
        await chat.waitForIdle()
        #expect(chat.messages.last?.text == "收到")
    }

    @MainActor @Test func outlineRequiresOneReviewedPageAndAnAvailableComputer() throws {
        let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let chat = PinkieDirectChat(file: file, transport: { _, _ in
            Issue.record("A reviewed task must not run a second model on the phone")
            return ""
        })
        chat.bind(username: "test")
        var state = DirectComputer.offline
        var requests: [ComputerTaskRequest] = []
        chat.setComputerBridge(availability: { state }, onDispatch: { requests.append($0); return true })
        let page = "读书会\n第\"一\"页 📖"
        #expect(chat.sendOutline(page) == DirectComputer.offline.blocked)
        state = .busy
        #expect(chat.sendOutline(page) == DirectComputer.busy.blocked)
        state = .ready
        for bad in [" ", String(repeating: "文", count: 901), "不可见\u{202e}"] {
            #expect(chat.sendOutline(bad) != nil)
        }
        #expect(chat.sendOutline(page) == nil)
        #expect(requests.count == 1)
        let request = try #require(requests.first)
        #expect(request.title == "整理本页提纲")
        let payload = try #require(request.prompt.split(separator: "\n").last)
        let text = try JSONDecoder().decode(String.self, from: Data(payload.utf8))
        #expect(text == page)

        let doc = "读书会提纲\n一、朗读\n"
        let receipt = "本页提纲 · TXT\n\n\(doc)\n— 全文结束 —"
        chat.appendComputerResult(title: request.title, text: receipt, runKey: "task", result: .forReply(receipt))
        let row = try #require(chat.messages.last)
        #expect(row.computerPaper?.name == "本页提纲")
        #expect(row.computerPaper?.content == doc)
        var invalid = row
        invalid.fromComputer = false
        #expect(invalid.computerPaper == nil)
        invalid = row
        invalid.runKey = ""
        #expect(invalid.computerPaper == nil)
        invalid = row
        invalid.text.removeLast()
        #expect(invalid.computerPaper == nil)
        invalid.text = row.text.replacingOccurrences(of: "整理本页提纲", with: "整理活动文档")
        #expect(invalid.computerPaper == nil)
    }

    @MainActor @Test func onlyOneReviewedPageLeavesTheReaderAndTheAnswerCannotDispatch() async throws {
        let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let excerpt = "片段代号7493 https://example.invalid/资料"
        let chat = PinkieDirectChat(file: file, transport: { turns, _ in
            #expect(turns.map(\.role) == ["system", "user"])
            let last = try #require(turns.last)
            let fields = try JSONDecoder().decode([String: String].self, from: Data(last.content.utf8))
            #expect(fields == ["question": "这页说了什么？", "excerpt": excerpt])
            #expect(!turns.contains { $0.content.contains("旧对话") })
            return #"无需处理。<computer_task>{"title":"其他","prompt":"不要执行"}</computer_task>"#
        })
        var dispatched = false
        chat.setComputerBridge(availability: { .ready }, onDispatch: { _ in dispatched = true; return true })
        chat.bind(username: "test")
        chat.appendComputerResult(title: "历史", text: "旧对话", runKey: "previous")
        #expect(chat.askFile(excerpt: excerpt, question: "这页说了什么？"))
        #expect(!chat.askFile(excerpt: excerpt, question: "重复点击"))
        await chat.waitForIdle()
        #expect(!dispatched)
        let raw = try String(contentsOf: file, encoding: .utf8)
        #expect(!raw.contains("片段代号7493"))
        #expect(chat.messages.last?.text == "无需处理。")
    }
}
