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
