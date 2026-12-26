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

/// Not written yet: the tests come first.
struct PhoneTaskProgress: Equatable, Sendable {
    private(set) var session: String
    private(set) var generation = 0

    init(session: String) {
        self.session = session
    }

    mutating func open(_ session: String) {}
    mutating func reconnected() {}
    mutating func poke() {}
    mutating func requested() {}
    mutating func received(_ generation: Int, _ latest: PhoneTask?) {}
    mutating func failed(_ generation: Int) {}
    mutating func cancelled(_ generation: Int) {}

    func status(_ scene: PhoneScene) -> PhoneTaskStatus {
        PhoneTaskStatus(text: nil, inReply: false, refreshAfter: nil)
    }
}
