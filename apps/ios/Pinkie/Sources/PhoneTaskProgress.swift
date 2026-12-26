import Foundation

/// The newest task of one conversation, as the computer reports it.
struct PhoneTask: Equatable, Sendable {
    let id: String
    /// "running", "done" or "stopped".
    let state: String
    var stage = ""
    var steps = 0
    var failed = 0
    var hasWork = false
}

/// What the page knows at this moment.
struct PhoneScene: Equatable, Sendable {
    /// The conversation is still waiting for its reply to finish.
    var pending = false
    /// Some of that reply's text is already on screen.
    var replying = false
    /// Someone has taken over the computer.
    var takenOver = false
    var foreground = true
    var connected = true
}

struct PhoneTaskStatus: Equatable, Sendable {
    /// One short line about the task, or nil when there is nothing to say.
    let text: String?
    /// The chat may show `text` where the reply will go; false once the reply's text starts.
    let inReply: Bool
    /// Ask the computer again after this long; nil means don't.
    let refreshAfter: Duration?
}

/// The one rule the task page and the chat share: what a task is doing and when to ask about it again.
/// It holds no timer and sends nothing. The page waits `PhoneTaskStatus.refreshAfter`, calls
/// `requested()`, and hands the outcome back with the `generation` it asked in.
struct PhoneTaskProgress: Equatable, Sendable {
    private(set) var session: String
    private(set) var generation = 0
    private(set) var task: PhoneTask?
    private(set) var failures = 0
    private var ended: Set<String> = []
    private var due = true
    private var asking = false

    private static let every = 3
    private static let slowest = 30
    private static let tries = 3

    init(session: String) {
        self.session = session
    }

    /// Another conversation on screen: nothing from the old one carries over.
    mutating func open(_ session: String) {
        guard session != self.session else { return }
        let next = self.generation + 1
        self = PhoneTaskProgress(session: session)
        self.generation = next
    }

    /// The link dropped and came back: what was asked over the old one is no longer awaited.
    mutating func reconnected() {
        self.generation += 1
        self.failures = 0
        self.due = true
        self.asking = false
    }

    /// Ask once more: back on screen, a message sent, a reply finished, or a tap on refresh.
    mutating func poke() {
        self.failures = 0
        self.due = true
    }

    mutating func requested() {
        self.due = false
        self.asking = true
    }

    mutating func received(_ generation: Int, _ latest: PhoneTask?) {
        guard generation == self.generation else { return }
        self.failures = 0
        self.asking = false
        // An end is final: a "running" that comes late for the same task changes nothing.
        if let latest, latest.state == "running", self.ended.contains(latest.id) { return }
        self.task = latest
        if let latest, latest.state == "done" || latest.state == "stopped" { self.ended.insert(latest.id) }
    }

    mutating func failed(_ generation: Int) {
        guard generation == self.generation else { return }
        self.failures += 1
        self.due = true
        self.asking = false
    }

    /// The page dropped the request itself, by leaving or going to the background.
    mutating func cancelled(_ generation: Int) {
        guard generation == self.generation else { return }
        self.due = true
        self.asking = false
    }

    func status(_ scene: PhoneScene) -> PhoneTaskStatus {
        let active = scene.pending || self.task?.state == "running"
        return PhoneTaskStatus(
            text: self.text(scene, active: active),
            inReply: scene.pending && !scene.replying && scene.connected && !scene.takenOver,
            refreshAfter: self.wait(scene, active: active))
    }

    private func text(_ scene: PhoneScene, active: Bool) -> String? {
        if active && !scene.connected { return "电脑未连接" }
        if active && scene.takenOver { return "电脑接管中" }
        if self.failures >= Self.tries && (active || self.task == nil) { return "暂时读不到进度" }
        if let task = self.task, task.state == "running" {
            let stage = task.stage.trimmingCharacters(in: .whitespacesAndNewlines)
            return stage.isEmpty ? Self.working(task.steps) : stage
        }
        // Whatever ended before this message is not its outcome.
        if scene.pending { return scene.replying ? nil : Self.working(0) }
        switch self.task?.state {
        case "done"?: return self.task.map(Self.ending)
        case "stopped"?: return "已停止"
        default: return nil
        }
    }

    private static func working(_ steps: Int) -> String {
        steps > 0 ? "正在处理 · 已做 \(steps) 步" : "正在处理"
    }

    // "有作品" and no more: a finished task says nothing about whether a file can be opened yet.
    private static func ending(_ task: PhoneTask) -> String {
        var parts = ["已完成"]
        if task.failed > 0 { parts.append("\(task.failed) 步失败") }
        if task.hasWork { parts.append("有作品") }
        return parts.joined(separator: " · ")
    }

    private func wait(_ scene: PhoneScene, active: Bool) -> Duration? {
        guard scene.foreground, scene.connected, !self.asking, self.due || active else { return nil }
        if self.failures == 0 { return self.due ? Duration.zero : Duration.seconds(Self.every) }
        // Nothing known to be going on: stop after a few tries and wait to be poked.
        if !active && self.failures >= Self.tries { return nil }
        return .seconds(min(Self.every << min(self.failures, 4), Self.slowest))
    }
}
