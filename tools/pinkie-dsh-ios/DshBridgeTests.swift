import Foundation
import XCTest
@testable import Pinkie

// Copied into the test target only by run.sh. The endpoint is generated on the same Mac for this run.
private let bridge: PinkieRequest = { method, params, timeout in
    var call = URLRequest(url: URL(string: dshTestURL + "/" + method)!)
    call.httpMethod = "POST"
    call.timeoutInterval = TimeInterval(timeout)
    call.setValue(dshTestID, forHTTPHeaderField: "X-Test-ID")
    call.httpBody = Data(params.utf8)
    let (data, response) = try await URLSession.shared.data(for: call)
    guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
    return data
}

final class DshBridgeTests: XCTestCase {
    @MainActor
    func testSimulatorDocuments() async throws {
        let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let room = "agent:main:pinkie-phone-" + UUID().uuidString.lowercased()
        var queue: [ComputerTaskRequest] = []
        @MainActor func openChat() -> PinkieDirectChat {
            let chat = PinkieDirectChat(file: file)
            chat.bind(username: "simulator")
            chat.setComputerBridge(availability: { .ready }, onDispatch: { job in
                queue.append(job)
                return true
            })
            return chat
        }
        var chat = openChat()
        @MainActor func dispatch(_ task: ComputerTaskRequest, loseReply: Bool = false, stop: Bool = false) async throws {
            let child = PhoneWorker(parent: room, request: bridge)
            let ticket = DshTicket(id: child.id.uuidString.lowercased(), host: "mac", title: task.title)
            XCTAssertTrue(chat.reserveDsh(ticket))
            var job = DshJob(ticket: ticket, resume: false)
            let request: PinkieRequest = { method, params, timeout in
                let data = try await bridge(method, params, timeout)
                if method == "pinkie.dsh.submit" {
                    if stop { await child.stop() }
                    // Simulate losing the connection AFTER the host has actually accepted the request.
                    if loseReply { throw URLError(.networkConnectionLost) }
                }
                return data
            }
            var receipt = try await job.run(child: child, task: task, request: request) { _ in }
            if loseReply {
                XCTAssertTrue(receipt.pending)
                XCTAssertTrue(chat.receiveDsh(ticket, receipt))
                let onDisk = try String(contentsOf: file, encoding: .utf8)
                XCTAssertFalse(onDisk.contains("只发这一页"))
                chat = openChat()
                XCTAssertNil(chat.pendingDsh("another-computer"))
                let saved = try XCTUnwrap(chat.pendingDsh("mac"))
                XCTAssertEqual(saved.id, ticket.id)
                job = DshJob(ticket: saved, resume: true)
                receipt = try await job.run(child: PhoneWorker(parent: room, request: bridge),
                    task: ComputerTaskRequest(title: saved.title, prompt: ""), request: bridge) { _ in }
            }
            XCTAssertTrue(receipt.archived, receipt.text)
            XCTAssertEqual(receipt.result, stop ? .stopped : .replied)
            guard chat.receiveDsh(ticket, receipt) else { return XCTFail("no durable phone receipt") }
            await job.acknowledge(bridge)
            chat = openChat()
            XCTAssertNil(chat.pendingDsh("mac"))
        }

        XCTAssertNil(chat.sendOutline("只发这一页"))
        try await dispatch(try XCTUnwrap(queue.popLast()), loseReply: true)
        let original = try XCTUnwrap(PaperEntry.recent(chat.messages).first)
        XCTAssertNil(chat.sendRevision(original, request: "缩为一句"))
        try await dispatch(try XCTUnwrap(queue.popLast()))
        XCTAssertNil(chat.sendNotice(title: "读书交流", time: "2032-04-01 09:30"))
        try await dispatch(try XCTUnwrap(queue.popLast()))
        let draft = try XCTUnwrap(PhoneLocal.computerTask(from:
            #"<computer_task>{"title":"写稿","prompt":"报告阅读进度和预算","engine":"draft"}</computer_task>"#))
        try await dispatch(draft)
        try await dispatch(ComputerTaskRequest(title: "整理文稿", prompt: "停止这次测试", engine: "draft"), stop: true)
        let papers = PaperEntry.recent(chat.messages).map(\.paper)
        XCTAssertEqual(papers.map(\.name), ["文稿", "活动通知", "修订稿", "本页提纲"])
        XCTAssertEqual(papers.last, original.paper)
        XCTAssertEqual(papers.first?.content, "阅读进度 95%，预算 1,200.50 元。\n")
        let contents = try JSONEncoder().encode(papers.map(\.content))
        _ = try await bridge("verify", String(decoding: contents, as: UTF8.self), 10)
    }
}
