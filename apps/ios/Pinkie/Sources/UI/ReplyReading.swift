import Foundation

/// Presentation only: never feed these paragraph breaks back to the model or a document.
struct ReplyReading {
    let caption: String?
    let markdown: String

    init(_ text: String, fromComputer: Bool = false, streaming: Bool = false) {
        if !streaming, fromComputer, let newline = text.firstIndex(of: "\n") {
            let title = text[..<newline]
            let body = String(text[text.index(after: newline)...])
            if (6...128).contains(title.count), title.hasSuffix("】"),
               ComputerResult.allCases.contains(where: { title.hasPrefix("【\($0.rawValue) · ") }),
               !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            {
                self.caption = String(title.dropFirst().dropLast())
                self.markdown = Self.spaceProse(body)
                return
            }
        }
        self.caption = nil
        self.markdown = streaming ? text : Self.spaceProse(text)
    }

    // Keep in sync with Android ReplyReading. Only unformatted, single-line Chinese answers.
    private static func spaceProse(_ text: String) -> String {
        guard (64...4096).contains(text.utf16.count), text.contains("。"),
              !text.hasPrefix(" "), !text.hasSuffix(" "), !text.contains("  "),
              text.range(of: #"[^一-鿿A-Za-z0-9，。！？、：； ,]"#, options: .regularExpression) == nil
        else { return text }
        let chars = Array(text)
        var start = 0
        var result = ""
        for i in chars.indices where chars[i] == "。" {
            let end = i + 1
            guard chars.count - end >= 18, chars[end] != " " else { continue }
            let lead = start == 0 && (6...32).contains(end)
                && chars.firstIndex(where: { "？！。".contains($0) }) == i
            guard lead || end - start >= 44 else { continue }
            let part = String(chars[start..<end])
            result += (lead ? "**\(part)**" : part) + "\n\n"
            start = end
        }
        return result + String(chars[start...])
    }
}
