import SwiftUI

/// Message text for Pinkie's own pages, drawn by the same renderer as the built-in chat.
@MainActor
public struct PinkieMarkdown: View {
    private let text: String
    private let color: Color
    private let isComplete: Bool

    public init(text: String, color: Color, isComplete: Bool = true) {
        self.text = text
        self.color = color
        self.isComplete = isComplete
    }

    public var body: some View {
        ChatMarkdownRenderer(text: self.text, context: .assistant, variant: .standard, font: .body, textColor: self.color, isComplete: self.isComplete)
    }
}

public enum PinkieChatText {
    /// Removes the envelope and routing hints the gateway adds around a message.
    public static func clean(_ text: String) -> String {
        ChatMarkdownPreprocessor.preprocess(markdown: text).cleaned
    }
}
