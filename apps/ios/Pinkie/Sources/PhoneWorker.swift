import Foundation

struct WorkReceipt {
    let text: String
    let result: ComputerResult
    var archived = false
    var pending = false
}

/// One dispatch owns a fresh internal session. Never write to or archive the user room.
@MainActor
final class PhoneWorker {
    let id: UUID
    let key: String
    private let request: PinkieRequest
    private var consumed = false
    private(set) var stopping = false

    init(parent: String, request: @escaping PinkieRequest) {
        let parts = parent.split(separator: ":", maxSplits: 2)
        let agent = parts.count == 3 && parts[0] == "agent" &&
            parts[1].range(of: #"^[a-zA-Z0-9_-]+$"#, options: .regularExpression) != nil ? String(parts[1]) : "main"
        let scope = parts.count == 3 &&
            parts[2].range(of: #"^pinkie-phone(?:-[a-fA-F0-9-]{36})?$"#, options: .regularExpression) != nil
            ? String(parts[2]) : "pinkie-phone"
        let id = UUID()
        self.id = id
        self.key = "agent:\(agent):subagent:\(scope):work-\(id.uuidString.lowercased())"
        self.request = request
    }

    func stop() { self.stopping = true }

    private func call(_ name: String, _ params: [String: Any], timeout: Int = 15) async throws -> [String: Any] {
        let data = try await self.request(name, jsonText(params), timeout)
        try Task.checkCancellation()
        return try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
    }

    private func readReply() async throws -> String? {
        let response = try await self.call("chat.history", ["sessionKey": self.key, "limit": 12])
        guard let rows = response["messages"] as? [[String: Any]],
              let row = rows.last(where: { $0["role"] as? String == "assistant" }),
              !["error", "aborted", "toolUse", "tool_calls"].contains(row["stopReason"] as? String ?? "") else { return nil }
        let text: String
        if let body = row["content"] as? String {
            text = body
        } else {
            let blocks = row["content"] as? [[String: Any]] ?? []
            text = blocks.filter { $0["type"] as? String == "text" }.compactMap { $0["text"] as? String }.joined(separator: "\n")
        }
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return clean.isEmpty || clean == "NO_REPLY" ? nil : clean
    }

    // A terminal snapshot can arrive just before the active-run guard is released.
    // Only an explicit refusal is retryable, never a lost acknowledgement.
    private func archive() async throws -> Bool {
        for attempt in 0..<3 {
            try Task.checkCancellation()
            do {
                let reply = try await self.call("sessions.patch", ["key": self.key, "archived": true], timeout: 5)
                return reply["ok"] as? Bool == true
            } catch let problem as PinkieProblem where problem.code != nil &&
                problem.text == "Cannot archive a session with an active run." && attempt < 2 {
                try await Task.sleep(for: .milliseconds(350 * (attempt + 1)))
            } catch {
                try Task.checkCancellation()
                return false
            }
        }
        return false
    }

    func run(_ prompt: String, progress: @MainActor (String) async -> Void) async throws -> WorkReceipt {
        let unknown = WorkReceipt(text: "暂未确认执行结果，没有自动重发。", result: .failed)
        guard !self.consumed else { return unknown }
        self.consumed = true
        let run = self.id.uuidString.lowercased()
        var receipt = unknown
        var terminal = false
        do {
            await progress("正在派发")
            try Task.checkCancellation()
            if self.stopping { return WorkReceipt(text: "未派出。", result: .stopped) }
            let ack = try await self.call("chat.send", [
                "sessionKey": self.key, "message": prompt, "deliver": false, "idempotencyKey": run,
            ])
            guard ack["runId"] as? String == run,
                  ["started", "in_flight", "ok"].contains(ack["status"] as? String ?? "") else { return unknown }
            var sentStop = false
            var rechecked = false
            for _ in 0..<150 {
                if self.stopping && !sentStop {
                    await progress("正在请求停止")
                    _ = try await self.call("chat.abort", ["sessionKey": self.key, "runId": run])
                    sentStop = true
                }
                await progress(sentStop ? "等待停止确认" : "电脑处理中")
                let state: [String: Any]
                do {
                    state = try await self.call("agent.wait", ["runId": run, "timeoutMs": 4000], timeout: 15)
                } catch let problem as PinkieProblem where problem.code == nil && !rechecked {
                    // Only the status read can be repeated. No second send, stop or archive.
                    try Task.checkCancellation()
                    rechecked = true
                    try await Task.sleep(for: .milliseconds(450))
                    continue
                }
                guard state["runId"] as? String == run, let status = state["status"] as? String else { return unknown }
                let stopped = ["rpc", "stop", "aborted"].contains(state["stopReason"] as? String ?? "")
                if status == "timeout" && !stopped && state["endedAt"] as? NSNumber == nil {
                    try await Task.sleep(for: .milliseconds(250))
                    continue
                }
                guard ["ok", "error", "timeout"].contains(status) else { return unknown }
                terminal = true
                if stopped {
                    receipt = WorkReceipt(text: "任务已停止。", result: .stopped)
                } else if status != "ok" {
                    receipt = WorkReceipt(text: "这次执行没有完成。", result: .failed)
                } else {
                    await progress("正在收取结果")
                    for attempt in 0..<3 {
                        if attempt > 0 { try await Task.sleep(for: .milliseconds(500 * attempt)) }
                        if let text = try await self.readReply() {
                            receipt = WorkReceipt(text: text, result: .forReply(text))
                            break
                        }
                    }
                }
                break
            }
        } catch {
            // A lost acknowledgement is not permission to send the task a second time.
            try Task.checkCancellation()
        }
        guard terminal else { return unknown }
        await progress("正在归档")
        receipt.archived = try await self.archive()
        return receipt
    }
}
