import Foundation
import Testing
@testable import Pinkie

@MainActor
struct LocalMemoryTests {
    @Test func scopeRecoveryAndRelevance() throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let memory = LocalMemory()
        memory.bind(dir)
        let reply = "好\n<remember>喜欢蓝色</remember>"
        #expect(memory.finish("说个故事", reply) { $0 } == "没记上。")
        #expect(memory.finish("记住", "记下了\n<remember>半截") { $0 } == "没记上。")
        #expect(memory.finish("记住", "明天放假。\n<remember>半截") { $0 } == "明天放假。")
        #expect(memory.finish("记住", "明天放假。记住了。\n<remember>半截") { $0 } == "明天放假。\n没记上。")
        #expect(memory.records.isEmpty)
        #expect(memory.finish("记住我喜欢蓝色", reply) { $0 } == "好")
        try memory.save(text: "简短回答", pinned: true)
        memory.bind(nil)
        #expect(memory.records.isEmpty)
        memory.bind(dir)
        #expect(memory.prompt("喜欢什么颜色").contains("蓝色"))
        #expect(memory.prompt("无关").contains("简短回答"))
    }

    @Test func clearOnlyForgetsKnownIds() async throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let memory = LocalMemory()
        memory.bind(dir)
        try memory.save(text: "旧")
        try await memory.sync { _, _, _ in Data(#"{"count":1,"records":[{"id":"a","text":"旧"}]}"#.utf8) }
        try await memory.sync { _, _, _ in Data(#"{"count":501,"records":[]}"#.utf8) }
        #expect(memory.records.count == 1)
        try memory.clearAll()
        try await memory.sync { method, params, _ in
            if method.hasSuffix(".list") { return Data(#"{"count":2,"records":[{"id":"a","text":"旧"},{"id":"b","text":"新"}]}"#.utf8) }
            #expect(method.hasSuffix(".forget"))
            #expect(params.contains(#""a""#))
            return Data("{}".utf8)
        }
        #expect(memory.records.map(\.text) == ["新"])
    }
}
