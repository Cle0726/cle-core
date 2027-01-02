import Foundation
import Testing
@testable import OpenClawChatUI

@MainActor
struct PinkieProseTests {
    @Test func groupsByBlockRatherThanInlineStyles() {
        let input = """
        ### 今晚

        先**练习**，再看[资料](https://example.org/)。

        1. 开场
        2. 结束

        - 带学生证
        """
        let prose = ChatMarkdownProse(markdown: input, isComplete: true, preparesReveal: false)
        let rows = PinkieProse.rows(prose.attributed)
        #expect(rows.map { String($0.words.characters) } == ["今晚", "先练习，再看资料。", "开场", "结束", "带学生证"])
        #expect(rows.first?.heading == true)
        #expect(rows.compactMap(\.marker) == ["1.", "2.", "•"])
        let links = rows.flatMap { $0.words.runs.compactMap { $0.link?.host } }
        #expect(links == ["example.org"])
    }
}
