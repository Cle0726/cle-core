/// Raw values also index the shared, local engraving/flourishes.json score.
enum InkState: String, CaseIterable, Sendable {
    case name, thinking, search, memory, read, write, pointer, paint, reply, waiting, control, offline, done, failed, stopped

    var label: String {
        switch self {
        case .name: "Pinkie"
        case .thinking: "正在思考"
        case .search: "正在搜索"
        case .memory: "正在回忆"
        case .read: "正在阅读"
        case .write: "正在写作或运行代码"
        case .pointer: "正在操作电脑"
        case .paint: "正在绘制"
        case .reply: "正在回复"
        case .waiting: "等你确认"
        case .control: "手动接管中"
        case .offline: "电脑未连接"
        case .done: "本轮完成"
        case .failed: "执行失败"
        case .stopped: "已停止"
        }
    }

    var busy: Bool { self != .name && self != .offline && self != .control && self != .waiting && self.endingMs == 0 }

    var endingMs: Int {
        switch self {
        case .done: 1650
        case .failed: 2530
        case .stopped: 1930
        default: 0
        }
    }

    // Only a stable candidate changes the drawing, not each new tool ID or text delta.
    func delayMs(from shown: Self) -> Int {
        if self == shown || self.endingMs > 0 || self == .control || self == .waiting { return 0 }
        if self == .offline { return 450 }
        if shown == .offline || shown == .control || shown == .waiting || shown.endingMs > 0 { return 165 }
        if self == .name { return 320 }
        if shown == .name { return 220 }
        return self == .thinking ? 730 : 480
    }

    static func ending(_ state: String) -> Self? {
        switch state {
        case "final": .done
        case "aborted": .stopped
        case "error": .failed
        default: nil
        }
    }

    static func choose(
        pending: Bool, operating: Bool, controlled: Bool, connected: Bool = true,
        waiting: Bool = false, tool: String? = nil, action: String? = nil, replying: Bool = false
    ) -> Self {
        if !connected { return .offline }
        if controlled { return .control }
        if waiting { return .waiting }
        // The machine-wide live feed stays warm for 4 s. Don't revive a finished turn.
        if !pending { return .name }
        switch tool {
        case "computer", "computer_flow", "app_browser": return .pointer
        case "pinkie_search", "web_search", "code_search": return .search
        case "memory_search", "memory_get": return .memory
        case "clekk_memory": return action == "search" || action == "list" ? .memory : .write
        case "read", "web_fetch", "browser", "school_timetable": return .read
        case "image_generate", "imagegen", "image_generation": return .paint
        case "exec", "process", "bash", "write", "edit", "apply_patch", "code_edit",
             "phone_card", "daily_briefing", "ask_user": return .write
        case nil, "":
            if replying { return .reply }
            return operating ? .pointer : .thinking
        default: return .thinking
        }
    }
}
