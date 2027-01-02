import Foundation
import SwiftUI

/// Text draws inline traits, not the block hierarchy. Group by presentation intent, not by
/// formatting runs: bold, code and room links must not break a sentence into separate rows.
struct PinkieProse: View {
    let attributed: AttributedString
    let ink: Color
    let accent: Color

    struct Row {
        let words: AttributedString
        let heading: Bool
        let marker: String?
        let depth: Int
    }

    static func rows(_ source: AttributedString) -> [Row] {
        var rows: [Row] = []
        var previousItem: Int?
        for (intent, range) in source.runs[\.presentationIntent] {
            let chars = source[range].characters
            guard let first = chars.firstIndex(where: { !$0.isNewline }),
                  let last = chars.lastIndex(where: { !$0.isNewline }) else { continue }
            var heading = false
            var ordered = false
            var item: Int?
            var ordinal = 1
            var depth = 0
            // Foundation lists innermost components first.
            for component in intent?.components ?? [] {
                switch component.kind {
                case .header: heading = true
                case let .listItem(number) where item == nil:
                    ordinal = number
                    item = component.identity
                case .orderedList, .unorderedList:
                    if depth == 0, case .orderedList = component.kind { ordered = true }
                    depth += 1
                default: break
                }
            }
            var marker: String?
            if item != nil, item != previousItem { marker = ordered ? "\(ordinal)." : "•" }
            previousItem = item
            let words = AttributedString(source[first..<chars.index(after: last)])
            rows.append(Row(words: words, heading: heading, marker: marker, depth: depth))
        }
        return rows
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(Self.rows(self.attributed).enumerated()), id: \.offset) { index, row in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    if row.depth > 0 {
                        Text(verbatim: row.marker ?? "")
                            .font(OpenClawChatTypography.headline)
                            .foregroundStyle(self.accent)
                            .fixedSize()
                            .frame(minWidth: row.marker == "•" ? 10 : 16, alignment: .leading)
                    }
                    ChatMarkdownProse.markingSideChats(row.words, accent: self.accent)
                        .font(row.heading
                            ? OpenClawChatTypography.display(size: 19, weight: .bold, relativeTo: .headline)
                            : OpenClawChatTypography.body)
                        .foregroundStyle(row.heading ? self.accent : self.ink)
                        .lineSpacing(row.heading ? 4 : 7)
                        .tint(self.accent)
                        .textSelection(.enabled)
                }
                .padding(.leading, CGFloat(max(0, min(2, row.depth - 1))) * 14)
                .padding(.top, index == 0 ? 0 : (row.heading ? 17 : (row.depth > 0 ? 9 : 13)))
            }
        }
    }
}
