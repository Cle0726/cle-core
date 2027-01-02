import Foundation
import Testing
@testable import Pinkie

struct FileReaderTextTests {
    @Test func pagesPreserveChineseAndEmoji() {
        let text = String(repeating: "文", count: 899) + "📖\n" + String(repeating: "课表,星期三,第一节\n", count: 280)
        let pages = FileReaderText.pages(text)
        #expect(text == pages.joined())
        #expect(pages.allSatisfy { $0.utf16.count <= 900 })
        #expect(FileReaderText.input(text, question: "总结") == nil)
        #expect(FileReaderText.input("本页", question: String(repeating: "问", count: 201)) == nil)
    }

    @MainActor @Test func onlyOneReviewedPageLeavesTheReaderAndTheAnswerCannotDispatch() async throws {
        let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: file) }
        let excerpt = "片段代号7493 https://example.invalid/资料"
        let chat = PinkieDirectChat(file: file, transport: { turns, _ in
            #expect(turns.map(\.role) == ["system", "user"])
            let last = try #require(turns.last)
            let fields = try JSONDecoder().decode([String: String].self, from: Data(last.content.utf8))
            #expect(fields == ["question": "这页说了什么？", "excerpt": excerpt])
            #expect(!turns.contains { $0.content.contains("旧对话") })
            return #"无需处理。<computer_task>{"title":"其他","prompt":"不要执行"}</computer_task>"#
        })
        var dispatched = false
        chat.setComputerBridge(availability: { .ready }, onDispatch: { _ in dispatched = true; return true })
        chat.bind(username: "test")
        chat.appendComputerResult(title: "历史", text: "旧对话", runKey: "previous")
        #expect(chat.askFile(excerpt: excerpt, question: "这页说了什么？"))
        #expect(!chat.askFile(excerpt: excerpt, question: "重复点击"))
        await chat.waitForIdle()
        #expect(!dispatched)
        let raw = try String(contentsOf: file, encoding: .utf8)
        #expect(!raw.contains("片段代号7493"))
        #expect(chat.messages.last?.text == "无需处理。")
    }
}
