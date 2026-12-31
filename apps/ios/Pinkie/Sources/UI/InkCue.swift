// One pen drawing per action. Pairs are x/y on a 0–9 grid; spaces lift the pen.
enum InkCue: CaseIterable, Sendable {
    case idle
    case think
    case web
    case code
    case recall
    case file
    case page
    case schedule
    case draw
    case computer
    case terminal
    case compose
    case organize
    case card
    case ask
    case brief
    case timer
    case start
    case consult
    case send
    case sessions
    case todo
    case room
    case watch
    case respond
    case confirm
    case manual
    case away
    case complete
    case error
    case stop

    enum Wave: Sendable { case sweep, scan, inward, reverse, step, ripple, tap, orbit, outward, still }

    var score: (wave: Wave, periodMs: Int, mark: String) {
        switch self {
        case .idle: (.sweep, 2850, "0423365476859664826334251404")
        case .think: (.sweep, 2850, "054450548554495405")
        case .web: (.scan, 2460, "02102042534225140402 4298")
        case .code: (.inward, 2020, "210538 719558 6248")
        case .recall: (.reverse, 3100, "041335547385627180516043261305 00100424")
        case .file: (.step, 3300, "107194991910 718383 3565 3767")
        case .page: (.scan, 3220, "0191980801 0393 1121")
        case .schedule: (.step, 2570, "0292980802 2092 0393 6063 4555 7585")
        case .draw: (.ripple, 3460, "1081891910 1725476388 6263")
        case .computer: (.tap, 2320, "115986664511 6689")
        case .terminal: (.step, 1540, "124518 5898")
        case .compose: (.sweep, 1970, "0870903908 5999")
        case .organize: (.inward, 2750, "178708 0471942804 2262 4464")
        case .card: (.tap, 2570, "0191980801 244663")
        case .ask: (.ripple, 2360, "124071825456 5859")
        case .brief: (.step, 3050, "0181880801 2333362623 5373 5575 2777")
        case .timer: (.orbit, 3500, "30609296895918060130 525557")
        case .start: (.outward, 2320, "145594 5159")
        case .consult: (.inward, 2420, "002537 905567")
        case .send: (.sweep, 1650, "0590794605 4690")
        case .sessions: (.scan, 2700, "0212 3292 0515 3595 0818 3898")
        case .todo: (.step, 2230, "012341 6191 062846 6696")
        case .room: (.outward, 2680, "0181855547251501 7696996878")
        case .watch: (.ripple, 3060, "041452859475583504 4445")
        case .respond: (.outward, 2000, "300539 0595")
        case .confirm: (.still, 0, "0191980801 5255 5758")
        case .manual: (.still, 0, "063646485989939370534041431315")
        case .away: (.still, 0, "0843 5681 0099")
        case .complete: (.still, 0, "052891")
        case .error: (.still, 0, "1188 8118")
        case .stop: (.still, 0, "2128 7178")
        }
    }

    static func choose(_ state: InkState, tool: String?) -> Self {
        switch state {
        case .name: .idle
        case .thinking: .think
        case .search:
            switch tool {
            case "code_search": .code
            default: .web
            }
        case .memory: .recall
        case .read:
            switch tool {
            case "web_fetch", "browser": .page
            case "school_timetable": .schedule
            case "pinkie_session_list": .sessions
            case "watch_changes": .watch
            default: .file
            }
        case .paint: .draw
        case .pointer: .computer
        case .write:
            switch tool {
            case "exec", "process", "bash": .terminal
            case "clekk_memory": .organize
            case "phone_card": .card
            case "ask_user": .ask
            case "daily_briefing": .brief
            case "cron": .timer
            case "pinkie_session_start": .start
            case "pinkie_mode_ask": .consult
            case "pinkie_session_message": .send
            case "phone_todo": .todo
            case "phone_room": .room
            default: .compose
            }
        case .reply: .respond
        case .waiting: .confirm
        case .control: .manual
        case .offline: .away
        case .done: .complete
        case .failed: .error
        case .stopped: .stop
        }
    }

    func light(at x: Double, phase: Double) -> Double {
        func ease(_ t: Double) -> Double {
            let p = min(1, max(0, t))
            return p * p * (3 - 2 * p)
        }
        func shine(_ position: Double, _ time: Double) -> Double {
            ease(1 - abs(position - (time * 1.72 - 0.36)) / 0.3)
        }
        let arc = 1 - abs(phase * 2 - 1)
        let edge = abs(x * 2 - 1)
        switch self.score.wave {
        case .sweep: return shine(x, phase)
        case .scan: return shine(x, ease(arc))
        case .inward: return shine(1 - edge, phase)
        case .reverse: return shine(1 - x, phase)
        case .step: return shine(Double(Int(x * 5)) / 5, phase)
        case .ripple: return shine(edge, ease(arc))
        case .tap: return shine(x < 0.5 ? 0.2 : 0.8, phase)
        case .orbit: return max(shine(x, phase), shine(1 - x, phase) * 0.38)
        case .outward: return shine(edge, phase)
        case .still: return 0
        }
    }
}
