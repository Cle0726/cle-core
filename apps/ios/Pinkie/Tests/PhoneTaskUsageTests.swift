import Foundation
import Testing
@testable import Pinkie

@Test func phoneTaskIncludesDelegatedWorkWithoutAddingTheLastTurnTwice() throws {
    let payload = #"{"calls":1,"totalTokens":1100,"taskUsage":{"id":"job","complete":true,"totalTokens":32500,"parts":[{"phase":"phone","totalTokens":4200},{"phase":"project","totalTokens":24000},{"phase":"retry","totalTokens":3200},{"phase":"summary","totalTokens":1100}]},"today":{"complete":false,"missing":1,"knownTokens":32500},"last7Days":{"missing":1}}"#
    let usage = try JSONDecoder().decode(PhoneUsage.self, from: Data(payload.utf8))
    #expect(usage.totalTokens == 1100)
    let task = try #require(usage.taskUsage)
    #expect(task.caption == "32500 tokens")
    let parts = try #require(task.parts)
    #expect(parts.count == 4)
    #expect(parts[1].caption == "电脑执行 · 24000 tokens")
    #expect(parts[2].caption == "重试 · 3200 tokens")
    #expect(usage.today?.caption == "已记录 32500 tokens（部分统计）")
    #expect(usage.last7Days?.caption == "用量待补齐")
}

@Test @MainActor func onlyAnExplicitLivePhoneRouteMaySelectLiteChats() async {
    let old = "agent:main:pinkie-phone"
    let lite = "agent:phone:pinkie-phone"
    let cases = [
        (#"{"routing":"pinkie-phone"}"#, old),
        (#"{"routing":"pinkie-phone","liteSession":"agent:project:main"}"#, old),
        (#"{"routing":"other","liteSession":"agent:phone:pinkie-phone"}"#, old),
        (#"{"routing":"pinkie-phone","liteSession":"agent:phone:pinkie-phone"}"#, lite),
    ]
    for (payload, expected) in cases {
        let memory = PinkieMemory { _, _, _ in Data(payload.utf8) }
        await memory.checkRouting()
        #expect(memory.newPhoneMain(fallback: old) == expected)
        memory.clear()
        #expect(memory.newPhoneMain(fallback: old) == old)
    }
}

@Test func taskUsageOnDeskIsOptionalAndNeverInferredFromTurnCounters() throws {
    let payload = #"{"tasks":[{"id":"c","stage":"完成","state":"done","since":1,"at":1,"steps":0,"failed":0,"taskUsage":{"complete":true,"totalTokens":32500}},{"id":"p","stage":"完成","state":"done","since":1,"at":1,"steps":1,"failed":0}],"files":[]}"#
    let shelf = try JSONDecoder().decode(PocketShelf.self, from: Data(payload.utf8))
    #expect(shelf.tasks.first?.taskUsage?.caption == "32500 tokens")
    #expect(shelf.tasks.last?.taskUsage == nil)
}

@Test func deskSupportsSeparateRevisionsAndOversizedFilesWithoutLosingTheList() async throws {
    let client = PocketWorkClient { _, params, _ in
        struct Options: Decodable { let deliveryVersions: Bool }
        let request = try JSONDecoder().decode(Options.self, from: Data(params.utf8))
        #expect(request.deliveryVersions)
        return Data(#"{"tasks":[{"id":"r","stage":"已交付","restored":true,"state":"done","since":1,"at":1,"steps":0,"failed":0}],"files":[{"id":"a","title":"ppt.pptx","kind":"doc","run":"r","sha":"x","at":2,"v":2,"size":3072000000,"ready":false},{"id":"a","title":"ppt.pptx","kind":"doc","run":"q","sha":"y","at":1,"v":1,"size":38,"ready":true}]}"#.utf8)
    }
    let shelf = try await client.list("session")
    #expect(shelf.tasks.first?.restored == true)
    #expect(shelf.files.map(\.versionKey) == ["a:2", "a:1"])
    #expect(shelf.files.first?.unavailable == "超过 20 MiB · 请在电脑查看或拆分")
}

private actor ChunkProbe {
    var requests: [String] = []

    func read(_ params: String, denied: Bool = false) throws -> Data {
        self.requests.append(params)
        if denied { throw PinkieProblem(text: "已撤销") }
        switch self.requests.count {
        case 1: return Data(#"{"offset":0,"data":"YQ=="}"#.utf8)
        case 2: throw URLError(.networkConnectionLost)
        default: return Data(#"{"offset":1,"data":"YmM="}"#.utf8)
        }
    }
}

@Test func interruptedReadResumesAtTheSameVersionAndOffsetButARefusalStops() async throws {
    let item = PocketFile(id: "a", title: "a.txt", kind: "doc", run: "r", sha: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", v: 4, size: 3, at: 1, ready: true)
    let probe = ChunkProbe()
    let reader = PocketWorkClient { _, params, _ in try await probe.read(params) }
    let file = try await reader.fetch(item, session: "original") { _ in }
    defer { try? FileManager.default.removeItem(at: file) }
    #expect(try Data(contentsOf: file) == Data("abc".utf8))
    let requests = await probe.requests
    try #require(requests.count == 3)
    #expect(requests[1] == requests[2])
    let denied = ChunkProbe()
    let revoked = PocketWorkClient { _, params, _ in try await denied.read(params, denied: true) }
    await #expect(throws: PinkieProblem.self) {
        _ = try await revoked.fetch(item, session: "original") { _ in }
    }
    let attempts = await denied.requests
    #expect(attempts.count == 1)
}

@Test func phoneTaskDoesNotInventZeroUsageOnOlderHosts() throws {
    let old = try JSONDecoder().decode(PhoneUsage.self, from: Data(#"{"calls":1}"#.utf8))
    #expect(old.taskUsage == nil)
    func label(_ payload: String) throws -> String {
        try JSONDecoder().decode(TaskUsage.self, from: Data(payload.utf8)).caption
    }
    #expect(try label(#"{"missing":0}"#) == "暂无记录")
    #expect(try label(#"{"complete":true,"totalTokens":0}"#) == "0 tokens")
    #expect(try label(#"{"complete":false,"totalTokens":42}"#) == "用量待补齐")
}
