import Testing
@testable import Pinkie

@Test func firstBeatIsVisibleOnShortJobsWithoutDelayingStopsOrConfirmation() {
    #expect(InkCue.think.light(at: 0.14, phase: InkState.firstPhase) > 0.9)
    #expect(InkState.write.delayMs(from: .done) == 0)
    #expect(InkState.done.firstBeatDelay(from: .thinking, elapsedMs: 45) == 435)
    #expect(InkState.done.firstBeatDelay(from: .thinking, elapsedMs: 590) == 0)
    #expect(InkState.waiting.firstBeatDelay(from: .write, elapsedMs: 1) == 0)
    #expect(InkState.stopped.firstBeatDelay(from: .thinking, elapsedMs: 1) == 0)
    #expect(InkState.phoneActivity(reading: true, status: nil) == .read)
    #expect(InkState.phoneActivity(reading: false, status: "正在撰写") == .write)
    #expect(InkState.phoneActivity(reading: false, status: nil) == nil)
}

@Test func titleUsesTheCurrentToolBeforeAnOldDesktopSignal() {
    let cases: [String: InkState] = [
        "web_search": .search, "read": .read, "exec": .write, "edit": .write, "phone_card": .write,
        "app_browser": .pointer, "computer_flow": .pointer, "image_generate": .paint, "unclassified": .thinking,
    ]
    for (tool, expected) in cases {
        #expect(InkState.choose(pending: true, operating: true, controlled: false, tool: tool, replying: true) == expected)
        #expect(InkState.choose(pending: false, operating: true, controlled: false, tool: tool, replying: true) == .name)
    }
}

@Test func memoryLookupsAreNotWebSearchOrMemoryMaintenance() {
    for tool in ["memory_search", "memory_get"] {
        #expect(InkState.choose(pending: true, operating: false, controlled: false, tool: tool) == .memory)
    }
    for action in ["list", "search"] {
        #expect(InkState.choose(pending: true, operating: false, controlled: false, tool: "clekk_memory", action: action) == .memory)
        #expect(toolStatusLabel(name: "clekk_memory", args: ["action": action]) == "正在回忆")
    }
    for action in ["remember", "forget", nil] {
        #expect(InkState.choose(pending: true, operating: false, controlled: false, tool: "clekk_memory", action: action) == .write)
    }
}

@Test func titleExplainsActionsAndOnlyMemoryLookupNeedsTheScope() {
    for scope in ["手机记忆", "电脑记忆"] {
        #expect(InkState.name.caption(scope: scope, tool: "read").isEmpty)
        #expect(InkState.memory.caption(scope: scope, tool: "memory_get") == "正在查\(scope)")
        #expect(InkState.read.caption(scope: scope, tool: "read") == "正在读文件")
        #expect(InkState.read.caption(scope: scope, tool: "web_fetch") == "正在看网页")
        #expect(InkState.search.caption(scope: scope, tool: "web_search") == "正在搜索网页")
        #expect(InkState.search.caption(scope: scope, tool: "code_search") == "正在搜代码")
        #expect(InkState.write.caption(scope: scope, tool: "exec") == "正在运行命令")
        #expect(InkState.write.caption(scope: scope, tool: "edit") == "正在写文件")
        #expect(InkState.waiting.caption(scope: scope, tool: "exec") == "等你确认")
        #expect(InkState.allCases.filter { $0 != .name }.allSatisfy { (1...7).contains($0.caption(scope: scope, tool: "unclassified").count) })
    }
}

@Test func titleAbsorbsShortPausesAndHandlesHandoffsImmediately() {
    #expect(InkState.read.delayMs(from: .read) == 0)
    #expect(InkState.search.delayMs(from: .read) > 400)
    #expect(InkState.thinking.delayMs(from: .pointer) > 650)
    #expect(InkState.offline.delayMs(from: .write) > 300)
    #expect(InkState.waiting.delayMs(from: .write) == 0)
    #expect(InkState.control.delayMs(from: .pointer) == 0)
    #expect(InkState.reply.delayMs(from: .thinking) == 0)
    #expect(InkState.done.delayMs(from: .write) == 0)
    #expect(InkState.thinking.delayMs(from: .name) == 0)
    #expect(InkState.thinking.delayMs(from: .done) == 0)
}

@Test func titleNeverAssumesAnIdleSessionSucceeded() {
    #expect(InkState.ending("idle") == nil)
    #expect(InkState.ending("disconnect") == nil)
    #expect(InkState.ending("delta") == nil)
    #expect(InkState.ending("final") == .done)
    #expect(InkState.ending("error") == .failed)
    #expect(InkState.ending("aborted") == .stopped)
    #expect(InkState.allCases.filter { $0.endingMs > 0 } == [.done, .failed, .stopped])
}
