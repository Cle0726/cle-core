import Testing
@testable import Pinkie

@Test func allMobileActionsChooseTheExpectedSignature() {
    let actions: [String: InkCue] = [
        "pinkie_search": .web,
        "web_search": .web,
        "code_search": .code,
        "memory_search": .recall,
        "memory_get": .recall,
        "read": .file,
        "web_fetch": .page,
        "browser": .page,
        "school_timetable": .schedule,
        "image_generate": .draw,
        "imagegen": .draw,
        "image_generation": .draw,
        "computer": .computer,
        "computer_flow": .computer,
        "app_browser": .computer,
        "exec": .terminal,
        "process": .terminal,
        "bash": .terminal,
        "write": .compose,
        "edit": .compose,
        "apply_patch": .compose,
        "code_edit": .compose,
        "clekk_memory": .organize,
        "phone_card": .card,
        "ask_user": .ask,
        "daily_briefing": .brief,
        "cron": .timer,
        "pinkie_session_start": .start,
        "pinkie_mode_ask": .consult,
        "pinkie_session_message": .send,
        "pinkie_session_list": .sessions,
        "phone_todo": .todo,
        "phone_room": .room,
        "watch_changes": .watch,
    ]
    #expect(actions.count == 34)
    for (tool, expected) in actions {
        let state = InkState.choose(pending: true, operating: true, controlled: false, tool: tool, replying: true)
        #expect(InkCue.choose(state, tool: tool) == expected)
        #expect(state != .thinking)
        #expect((1...8).contains(state.caption(scope: "手机记忆", tool: tool).count))
        #expect(InkCue.choose(.waiting, tool: tool) == .confirm)
        #expect(InkCue.choose(.name, tool: tool) == .idle)
    }
    let recall = InkState.choose(pending: true, operating: false, controlled: false, tool: "clekk_memory", action: "search")
    #expect(InkCue.choose(recall, tool: "clekk_memory") == .recall)
}

@Test func mobileMarksAndMotionLoopsAreWellFormed() {
    let marks = Set(InkCue.allCases.map { $0.score.mark })
    #expect(marks.count == 31)
    for cue in InkCue.allCases {
        for stroke in cue.score.mark.split(separator: " ") {
            #expect(stroke.count >= 4 && stroke.count.isMultiple(of: 2))
        }
        for i in 0...20 {
            let position = Double(i) / 20
            #expect(cue.light(at: position, phase: 0) == 0)
            #expect(cue.light(at: position, phase: 1) == 0)
        }
    }
}
