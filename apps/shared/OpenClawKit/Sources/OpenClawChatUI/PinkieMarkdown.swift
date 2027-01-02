import Foundation
import SwiftUI

/// Message text for Pinkie's own pages, drawn by the same renderer as the built-in chat.
@MainActor
public struct PinkieMarkdown: View {
    private let text: String
    private let color: Color
    private let isComplete: Bool
    private let accent: Color

    public init(text: String, color: Color, isComplete: Bool = true, accent: Color? = nil) {
        self.text = text
        self.color = color
        self.isComplete = isComplete
        self.accent = accent ?? color
    }

    public var body: some View {
        ChatMarkdownRenderer(
            text: self.text, context: .assistant, variant: .standard,
            font: OpenClawChatTypography.body, textColor: self.color,
            isComplete: self.isComplete, paperAccent: self.accent)
    }
}

public enum PinkieChatText {
    /// Removes the envelope and routing hints the gateway adds around a message.
    public static func clean(_ text: String) -> String {
        ChatMarkdownPreprocessor.preprocess(markdown: text).cleaned
    }
}
