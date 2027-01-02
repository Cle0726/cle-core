import Foundation
import Testing
@testable import Pinkie

struct ReplyReadingTests {
    @Test func anUnformattedAnswerGetsALeadWithoutChangingWords() {
        let lead = "先把开场和演示练熟。"
        let long = lead + String(repeating: "先计时讲一遍，重点看开头能不能在半分钟内说清楚问题和结果。", count: 4)
        let parts = ReplyReading(long).markdown.components(separatedBy: "\n\n")
        #expect(parts.first == "**\(lead)**")
        #expect(parts.count == 3)
        #expect(parts.joined().replacingOccurrences(of: "**", with: "") == long)
        #expect(ReplyReading(long, streaming: true).markdown == long)
        for text in [lead, "    \(long)", "【引文】\(long)", "**注意**\(long)", "\(long)\n- 已完成",
                     "\(long) https://example.org", "~~~\n\(long)\n~~~", String(repeating: long, count: 40)] {
            #expect(ReplyReading(text).markdown == text)
        }
    }

    @Test func captionsOnlyComeFromWorkerMessages() {
        let text = "【电脑回复 · 整理资料】\n正文"
        #expect(ReplyReading(text).caption == nil)
        #expect(ReplyReading("【电脑回复 · 整理资料】", fromComputer: true).caption == nil)
        #expect(ReplyReading("【其他标题】\n正文", fromComputer: true).caption == nil)
        let reading = ReplyReading(text, fromComputer: true)
        #expect(reading.caption == "电脑回复 · 整理资料")
        #expect(reading.markdown == "正文")
    }
}
