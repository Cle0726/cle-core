import Foundation

/// Receipt address only: no prompt, excerpt, account credentials or replayable request.
struct DshTicket: Codable, Equatable, Sendable {
    let id: String
    let host: String
    let title: String
    var startedAt = Date()

    var valid: Bool { (0...86400).contains(Date().timeIntervalSince(self.startedAt)) }
}

@MainActor
struct DshJob {
    let ticket: DshTicket
    let resume: Bool

    private var ref: String { jsonText(["runId": self.ticket.id]) }

    func acknowledge(_ request: PinkieRequest) async {
        _ = try? await request("pinkie.dsh.ack", self.ref, 5)
    }

    func run(
        child: PhoneWorker, task: ComputerTaskRequest, request: PinkieRequest,
        progress: @MainActor (String) -> Void
    ) async throws -> WorkReceipt {
        let unknown = WorkReceipt(text: "暂未收到文稿，重连后再查。", result: .offline, pending: true)
        let failed = "未能生成文稿，请检查电脑的 DSH 执行端。"
        var submit = !self.resume
        var stopped = false
        var recovered = false
        progress(self.resume ? "正在取回文稿" : "正在派发")
        do {
            for _ in 0...64 {
                try Task.checkCancellation()
                let cancel = child.stopping && !stopped
                if cancel && submit { return WorkReceipt(text: "未派出。", result: .stopped) }
                let method = submit ? "submit" : cancel ? "cancel" : "status"
                var params = self.ref
                if submit {
                    guard self.ticket.id == child.id.uuidString.lowercased(), let kind = task.engine else {
                        return WorkReceipt(text: failed, result: .failed)
                    }
                    params = jsonText(["runId": self.ticket.id, "sessionKey": child.key, "kind": kind, "message": task.prompt])
                }
                let data: Data
                do {
                    data = try await request("pinkie.dsh." + method, params, 10)
                } catch let problem as PinkieProblem where problem.code == nil && !recovered {
                    // A missing response is not a rejected request. Only check the original ID.
                    try Task.checkCancellation()
                    recovered = true
                    submit = false
                    if cancel { stopped = true }
                    progress("正在核对进度")
                    try await Task.sleep(for: .milliseconds(450))
                    continue
                }
                try Task.checkCancellation()
                submit = false
                if cancel { stopped = true }
                guard let row = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                      row["engine"] as? String == "dsh", row["runId"] as? String == self.ticket.id else { return unknown }
                switch row["status"] as? String {
                case "done":
                    guard let text = row["text"] as? String, text.utf16.count <= 1500,
                          !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                        return WorkReceipt(text: failed, result: .failed)
                    }
                    return WorkReceipt(text: text, result: .replied, archived: true)
                case "failed", "interrupted": return WorkReceipt(text: failed, result: .failed, archived: true)
                case "stopped": return WorkReceipt(text: "任务已停止。", result: .stopped, archived: true)
                case "unknown", "acknowledged": return WorkReceipt(text: "未找到待收文稿，没有重新执行。", result: .failed)
                case "running":
                    switch row["stage"] as? String {
                    case "writing": progress("正在撰写")
                    case "saving": progress("正在保存")
                    case "stopping": progress("正在停止")
                    default: progress("正在准备")
                    }
                    if method == "status" { try await Task.sleep(for: .milliseconds(150)) }
                default: return unknown
                }
            }
        } catch let problem as PinkieProblem where submit && problem.code != nil {
            return WorkReceipt(text: failed, result: .failed)
        } catch {
            try Task.checkCancellation()
        }
        return unknown
    }
}
