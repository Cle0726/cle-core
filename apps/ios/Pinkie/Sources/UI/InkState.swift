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
        case .write: "正在写作"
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

    // The caption describes what is happening, never a tool ID or raw argument.
    func caption(scope: String, tool: String?) -> String {
        switch self {
        case .name: ""
        case .memory: "正在查\(scope)"
        case .search: tool == "code_search" ? "正在搜代码" : "正在搜索网页"
        case .read:
            switch tool {
            case "pinkie_session_list": "正在查看子会话"
            case "watch_changes": "正在检查变化"
            case "read": "正在读文件"
            case "school_timetable": "正在看课表"
            case "web_fetch", "browser": "正在看网页"
            default: self.label
            }
        case .write:
            switch tool {
            case "cron": "正在处理定时任务"
            case "pinkie_session_start": "正在创建子会话"
            case "pinkie_mode_ask": "正在请求协作"
            case "pinkie_session_message": "正在发送消息"
            case "phone_todo": "正在整理待办"
            case "phone_room": "正在处理子聊天"
            case "exec", "process", "bash": "正在运行命令"
            case "write", "edit", "apply_patch", "code_edit": "正在写文件"
            case "clekk_memory": "正在整理记忆"
            case "phone_card": "正在写确认卡"
            case "ask_user": "正在准备问题"
            case "daily_briefing": "正在写简报"
            default: self.label
            }
        default: self.label
        }
    }

    var busy: Bool { self != .name && self != .offline && self != .control && self != .waiting && self.endingMs == 0 }

    static let firstPhase = 0.29
    static let firstBeatMs = 480

    static func phoneActivity(reading: Bool, status: String?) -> Self? {
        if reading { return .read }
        if status == "正在撰写" || status == "正在保存" { return .write }
        return status == nil ? nil : .thinking
    }

    func firstBeatDelay(from shown: Self, elapsedMs: Int) -> Int {
        guard shown.busy, self == .done || self == .name else { return 0 }
        return max(0, Self.firstBeatMs - max(0, elapsedMs))
    }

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
        if self == .reply && shown == .thinking { return 0 }
        if !shown.busy && self.busy { return 0 }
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
        case "read", "web_fetch", "browser", "school_timetable", "pinkie_session_list", "watch_changes": return .read
        case "image_generate", "imagegen", "image_generation": return .paint
        case "exec", "process", "bash", "write", "edit", "apply_patch", "code_edit",
             "phone_card", "daily_briefing", "ask_user", "cron", "phone_todo", "phone_room",
             "pinkie_session_start", "pinkie_mode_ask", "pinkie_session_message": return .write
        case nil, "":
            if replying { return .reply }
            return operating ? .pointer : .thinking
        default: return .thinking
        }
    }
}
