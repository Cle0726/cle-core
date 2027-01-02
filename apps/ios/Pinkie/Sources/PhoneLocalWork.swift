import Foundation
import Observation

/// One independent model request per selected page or share. No main chat history, tools or previous turn.
@MainActor
@Observable
final class PhoneLocalWork {
    private(set) var reading: String?
    @ObservationIgnored private var job: Task<Void, Never>?

    func read(
        _ input: @escaping @Sendable () async throws -> [DirectChatTurn],
        failure: String,
        transport: @escaping PinkieDirectChat.Transport,
        report: @escaping @MainActor (String, String, String) -> Void
    ) -> Bool {
        guard self.job == nil else { return false }
        let id = UUID().uuidString
        self.reading = id
        self.job = Task { @MainActor [weak self] in
            let partial = PageDeltas()
            let response: String?
            do {
                try Task.checkCancellation()
                let turns = try await input()
                try Task.checkCancellation()
                response = try await transport(turns) { delta in await partial.append(delta) }
            } catch {
                response = nil
            }
            guard let self, self.reading == id, !Task.isCancelled else { return }
            let body = response?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let raw = response == nil ? "" : body.isEmpty ? partial.text : body
            let safe = PhoneLocal.visible(raw, streaming: true).trimmingCharacters(in: .whitespacesAndNewlines)
            self.reading = nil
            self.job = nil
            report(id, safe.isEmpty ? failure : safe, safe.isEmpty ? "error" : "final")
        }
        return true
    }

    func cancel() {
        self.job?.cancel()
        self.job = nil
        self.reading = nil
    }

    func waitForIdle() async { await self.job?.value }
}

@MainActor private final class PageDeltas {
    private(set) var text = ""
    func append(_ delta: String) { self.text += delta }
}

/// Native effects are short, one-shot jobs. They never open a model session or retain text.
@MainActor
final class LocalAction {
    let id = UUID().uuidString
    private var used = false

    func saveNotice(todos: PhoneTodos, title: String, review: NoticeReview, minutes: Int) throws -> Bool {
        guard !self.used else { throw PinkieProblem(text: "请重新确认。") }
        self.used = true
        let reminders = try review.reminder(minutes, now: TodoTime.now())
        let receipt = try todos.add(title, due: review.due, timed: true, remind: reminders)
        return receipt.before == nil
    }

    func settle(user: String, reply: String, memories: LocalMemory?, todos: PhoneTodos?) -> String {
        guard !self.used else { return "" }
        self.used = true
        @MainActor func apply(_ value: String) -> String { todos?.keepFrom(value) ?? PhoneLocal.visible(value) }
        return memories?.finish(user, reply, otherwise: apply) ?? apply(reply)
    }
}
