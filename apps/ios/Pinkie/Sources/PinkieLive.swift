import Foundation
import Observation

/// One picture of the computer's screen.
struct PinkieFrame: Equatable, Sendable {
    var id: String
    var jpeg: Data
    var width: Int
    var height: Int
    var desktop = true
}

struct PinkieLiveState: Codable, Equatable, Sendable {
    struct Working: Codable, Equatable, Sendable {
        var tool: String?
        var session: String?
        var since: Int64?
        var step: String?
    }
    struct Control: Codable, Equatable, Sendable {
        var mine: Bool?
        var name: String?
        var since: Int64?
    }

    var rev: Int64 = 0
    /// The computer allows this phone to look and take over.
    var available = false
    /// Set while Pinkie is operating the computer; the floating window follows this.
    var working: Working?
    var control: Control?

    var mine: Bool { self.control?.mine == true }
    /// When the current reason to show the small window began; 0 when there is none.
    var since: Int64 {
        if let working { return max(1, working.since ?? 1) }
        if let control { return max(1, control.since ?? 1) }
        return 0
    }

    var label: String {
        if self.mine { return "你在操作" }
        if let control { return "\(control.name ?? "另一台手机") 在操作" }
        if let step = self.working?.step?.trimmingCharacters(in: .whitespacesAndNewlines), !step.isEmpty { return "Pinkie · \(step)" }
        if self.working?.tool == "app_browser" { return "Pinkie 在看网页" }
        return self.working == nil ? "空闲" : "Pinkie 在操作"
    }
}

/// Position on the computer's screen as fractions, so picture size never matters.
struct ScreenPoint: Equatable, Sendable {
    var x: Double
    var y: Double
}

/// One action for the computer.
struct PinkieInput: Equatable, Sendable {
    enum Value: Equatable, Sendable {
        case text(String)
        case number(Double)
        case count(Int)
    }

    var fields: [String: Value]

    static func click(_ at: ScreenPoint, button: String = "left", double: Bool = false) -> Self {
        Self(fields: ["kind": .text("click"), "x": .number(at.x), "y": .number(at.y), "button": .text(button), "count": .count(double ? 2 : 1)])
    }

    static func move(_ at: ScreenPoint) -> Self {
        Self(fields: ["kind": .text("move"), "x": .number(at.x), "y": .number(at.y)])
    }

    static func drag(from: ScreenPoint, to: ScreenPoint) -> Self {
        Self(fields: ["kind": .text("drag"), "x": .number(from.x), "y": .number(from.y), "x2": .number(to.x), "y2": .number(to.y)])
    }

    /// Natural scrolling: dragging up reveals what is below. Nil when too short to count.
    static func scroll(_ at: ScreenPoint, dx: Double, dy: Double, step: Double = 24) -> Self? {
        let vertical = abs(dy) >= abs(dx)
        let notches = Int((abs(vertical ? dy : dx) / step).rounded())
        guard notches > 0 else { return nil }
        let direction = vertical ? (dy < 0 ? "down" : "up") : (dx < 0 ? "right" : "left")
        return Self(fields: ["kind": .text("scroll"), "x": .number(at.x), "y": .number(at.y), "direction": .text(direction), "amount": .count(min(20, notches))])
    }

    static func text(_ value: String) -> Self { Self(fields: ["kind": .text("text"), "text": .text(value)]) }

    /// Key combination such as "enter" or "ctrl+c".
    static func keys(_ combo: String) -> Self { Self(fields: ["kind": .text("key"), "keys": .text(combo)]) }

    var json: String {
        jsonText(self.fields.mapValues { value -> Any in
            switch value {
            case let .text(text): text
            case let .number(number): number
            case let .count(count): count
            }
        })
    }
}

/// Serializes remote computer actions while coalescing mouse moves so fast trackpad slides never lag clicks.
@MainActor
final class PinkieInputQueue {
    private var actions: [PinkieInput] = []
    private var pendingMove: ScreenPoint?
    private var waiter: CheckedContinuation<PinkieInput?, Never>?
    private var closed = false

    func enqueue(_ input: PinkieInput) {
        guard !self.closed else { return }
        // A click, scroll, drag, or key supersedes any older queued pointer move.
        self.pendingMove = nil
        if let waiter = self.waiter {
            self.waiter = nil
            waiter.resume(returning: input)
        } else {
            self.actions.append(input)
        }
    }

    func enqueueMove(_ point: ScreenPoint) {
        guard !self.closed else { return }
        let clamped = ScreenPoint(x: min(1, max(0, point.x)), y: min(1, max(0, point.y)))
        if let waiter = self.waiter {
            self.waiter = nil
            waiter.resume(returning: .move(clamped))
        } else {
            self.pendingMove = clamped
        }
    }

    func next() async -> PinkieInput? {
        if !self.actions.isEmpty {
            return self.actions.removeFirst()
        }
        if let move = self.pendingMove {
            self.pendingMove = nil
            return .move(move)
        }
        if self.closed || Task.isCancelled { return nil }
        return await withTaskCancellationHandler {
            await withCheckedContinuation { cont in
                if !self.actions.isEmpty {
                    cont.resume(returning: self.actions.removeFirst())
                } else if let move = self.pendingMove {
                    self.pendingMove = nil
                    cont.resume(returning: .move(move))
                } else if self.closed || Task.isCancelled {
                    cont.resume(returning: nil)
                } else {
                    self.waiter = cont
                }
            }
        } onCancel: {
            Task { @MainActor in self.finish() }
        }
    }

    func finish() {
        self.closed = true
        self.actions.removeAll()
        self.pendingMove = nil
        if let waiter = self.waiter {
            self.waiter = nil
            waiter.resume(returning: nil)
        }
    }
}

/// Maps view points to the computer's screen. The picture is drawn aspect-fit, then the whole view is
/// zoomed about its centre and moved by the pan.
///
/// Adapted from Penlink's VideoMapper (MIT, https://github.com/Michael-Ivlev/penlink).
struct ScreenMapper: Equatable {
    var view: CGSize
    var picture: CGSize
    var zoom: CGFloat = 1
    var pan: CGSize = .zero

    /// Nil when the touch is outside the picture, so a tap on the black border never clicks an edge.
    func point(_ at: CGPoint) -> ScreenPoint? {
        guard self.picture.width > 0, self.picture.height > 0, self.view.width > 0, self.view.height > 0 else { return nil }
        let scale = min(self.view.width / self.picture.width, self.view.height / self.picture.height)
        let fit = CGSize(width: self.picture.width * scale, height: self.picture.height * scale)
        let x = ((at.x - self.pan.width - self.view.width / 2) / self.zoom + fit.width / 2) / fit.width
        let y = ((at.y - self.pan.height - self.view.height / 2) / self.zoom + fit.height / 2) / fit.height
        guard (0...1).contains(x), (0...1).contains(y) else { return nil }
        return ScreenPoint(x: x, y: y)
    }

    /// Maps normalized computer screen coordinates back to view coordinates for drawing the virtual cursor.
    func viewPoint(_ at: ScreenPoint) -> CGPoint? {
        guard self.picture.width > 0, self.picture.height > 0, self.view.width > 0, self.view.height > 0 else { return nil }
        let scale = min(self.view.width / self.picture.width, self.view.height / self.picture.height)
        let fit = CGSize(width: self.picture.width * scale, height: self.picture.height * scale)
        let x = (CGFloat(at.x) * fit.width - fit.width / 2) * self.zoom + self.view.width / 2 + self.pan.width
        let y = (CGFloat(at.y) * fit.height - fit.height / 2) * self.zoom + self.view.height / 2 + self.pan.height
        return CGPoint(x: x, y: y)
    }

    /// Translates a relative finger swipe in view points into updated normalized mouse coordinates.
    func moveCursor(_ current: ScreenPoint, by delta: CGSize, sensitivity: CGFloat = 1.35) -> ScreenPoint {
        guard self.picture.width > 0, self.picture.height > 0, self.view.width > 0, self.view.height > 0 else { return current }
        let scale = min(self.view.width / self.picture.width, self.view.height / self.picture.height)
        let fitWidth = max(1, self.picture.width * scale * self.zoom)
        let fitHeight = max(1, self.picture.height * scale * self.zoom)
        let nx = min(1, max(0, current.x + Double(delta.width * sensitivity / fitWidth)))
        let ny = min(1, max(0, current.y + Double(delta.height * sensitivity / fitHeight)))
        return ScreenPoint(x: nx, y: ny)
    }

    /// Pan that still keeps the zoomed view covering the window.
    var clampedPan: CGSize {
        func limit(_ value: CGFloat, _ size: CGFloat) -> CGFloat {
            let most = max(0, (self.zoom - 1) * size / 2)
            return min(most, max(-most, value))
        }
        return CGSize(width: limit(self.pan.width, self.view.width), height: limit(self.pan.height, self.view.height))
    }
}

/// Picks the size of the full-screen picture: sharper while zoomed in, one step smaller while pictures
/// arrive slowly. Zoomed and unzoomed are judged apart, so a slow sharp picture does not blur the
/// ordinary view.
struct PinkiePictureQuality: Sendable {
    static let slow = 1.5
    static let fast = 0.6

    /// Longest side and JPEG quality to ask the computer for.
    struct Ask: Equatable, Sendable {
        var maxEdge: Int
        var quality: Int

        static let small = Ask(maxEdge: 640, quality: 50)
        static let stepped = Ask(maxEdge: 960, quality: 50)
        static let full = Ask(maxEdge: 1280, quality: 60)
        static let sharp = Ask(maxEdge: 1920, quality: 60)
    }

    private struct Pace: Sendable {
        var slow = false
        var slowInARow = 0
        var fastInARow = 0

        mutating func took(_ seconds: Double) {
            self.slowInARow = seconds >= PinkiePictureQuality.slow ? self.slowInARow + 1 : 0
            self.fastInARow = seconds <= PinkiePictureQuality.fast ? self.fastInARow + 1 : 0
            if self.slowInARow >= 2 { self.slow = true }
            if self.fastInARow >= 4 { self.slow = false }
        }
    }

    private var normal = Pace()
    private var close = Pace()

    /// [seconds] runs from asking to the picture arriving, with no wait for the screen to change in it.
    mutating func arrived(after seconds: Double, zoomed: Bool) {
        if zoomed { self.close.took(seconds) } else { self.normal.took(seconds) }
    }

    func fullScreen(zoomed: Bool) -> Ask {
        if !zoomed { return self.normal.slow ? .stepped : .full }
        return self.normal.slow || self.close.slow ? .full : .sharp
    }

    /// Whether the finger zoom is close enough to need the sharp picture; the gap keeps a pinch from flapping.
    static func closeUp(_ was: Bool, zoom: CGFloat) -> Bool { was ? zoom > 1.15 : zoom >= 1.4 }
}

/// Watches one connected computer and hands input over while the user is in control.
@MainActor
@Observable
final class PinkieLive {
    enum Size {
        /// Floating window.
        case small
        /// Full screen, sharp enough to read and tap.
        case full
    }

    private(set) var state = PinkieLiveState()
    private(set) var frame: PinkieFrame?
    private(set) var problem: String?
    private let request: PinkieRequest
    @ObservationIgnored private var pictures = PinkiePictureQuality()
    /// Seconds that only go forward.
    @ObservationIgnored private let clock: @MainActor () -> Double

    init(request: @escaping PinkieRequest, clock: @escaping @MainActor () -> Double = { ProcessInfo.processInfo.systemUptime }) {
        self.request = request
        self.clock = clock
    }

    func clear() {
        self.state = PinkieLiveState()
        self.frame = nil
        self.problem = nil
        self.pictures = PinkiePictureQuality()
    }

    /// Follows whether Pinkie is using the computer. Runs until cancelled; cheap enough to keep on.
    func followState() async {
        await self.repeating {
            self.state = try await self.call(PinkieLiveState.self, "status", ["rev": self.state.rev, "waitMs": 20000], wait: 20)
        }
    }

    /// Streams pictures while the caller keeps it running, i.e. only while a window is on screen.
    /// [gap] slows a glance that stays open, such as the home card: a busy screen would otherwise
    /// send several pictures a second for as long as the app is open. [zoomed] asks for a sharper full
    /// screen picture while the finger zoom is close up.
    func followScreen(_ size: Size, gap: Duration = .zero, focus: Bool = false, zoomed: Bool = false) async {
        struct Reply: Decodable {
            var id: String?
            var data: String?
            var width: Int?
            var height: Int?
            var source: String?
        }
        // The full screen first asks without waiting: how long that takes says how fast pictures arrive.
        var waitMs = size == .full ? 0 : 8000
        await self.repeating {
            let ask = size == .full ? self.pictures.fullScreen(zoomed: zoomed) : PinkiePictureQuality.Ask.small
            var params: [String: Any] = ["maxEdge": ask.maxEdge, "quality": ask.quality]
            params["source"] = focus && self.state.control == nil ? "focus" : "desktop"
            params["waitMs"] = waitMs
            if let last = self.frame?.id { params["after"] = last }
            let timed = size == .full && waitMs == 0
            let asked = self.clock()
            let reply: Reply
            do {
                reply = try await self.call(Reply.self, "frame", params, wait: 8)
            } catch {
                // A picture that never made it counts as slow too.
                let spent = self.clock() - asked
                if timed, !Task.isCancelled, spent >= PinkiePictureQuality.slow { self.pictures.arrived(after: spent, zoomed: zoomed) }
                throw error
            }
            if timed, !Task.isCancelled, reply.data != nil { self.pictures.arrived(after: self.clock() - asked, zoomed: zoomed) }
            // Nothing new yet: wait on the computer for the screen to change, then go back to timing.
            if size == .full { waitMs = timed && reply.data == nil ? 8000 : 0 }
            let desktop = (reply.source ?? "desktop") == "desktop"
            if !Task.isCancelled, self.state.control == nil || desktop, let text = reply.data, let jpeg = Data(base64Encoded: text) {
                self.frame = PinkieFrame(id: reply.id ?? "", jpeg: jpeg, width: reply.width ?? 0, height: reply.height ?? 0, desktop: desktop)
                try await Task.sleep(for: gap)
            }
        }
    }

    func takeOver() async throws {
        if self.frame?.desktop == false { self.frame = nil }
        self.state = try await self.call(PinkieLiveState.self, "control", ["action": "take"])
    }

    func handBack() async throws { self.state = try await self.call(PinkieLiveState.self, "control", ["action": "release"]) }

    func send(_ input: PinkieInput) async throws { _ = try await self.request("pinkie.live.input", input.json, 12) }

    private func repeating(_ step: () async throws -> Void) async {
        while !Task.isCancelled {
            do {
                try await step()
                self.problem = nil
            } catch {
                if Task.isCancelled { return }
                self.problem = (error as? PinkieProblem)?.text ?? "画面断开了，正在重连。"
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }

    private func call<T: Decodable>(_: T.Type, _ method: String, _ params: [String: Any], wait: Int = 0) async throws -> T {
        let data = try await self.request("pinkie.live.\(method)", jsonText(params), wait + 12)
        guard let value = try? JSONDecoder().decode(T.self, from: data) else { throw PinkieProblem(text: "电脑返回的内容不完整。") }
        return value
    }
}
