import Foundation
import OpenClawChatUI

enum FileLimit {
    static let messageBytes = 10 * 1024 * 1024
    static let picked = 8
}

enum FileProblem: Equatable, Sendable {
    case empty, unreadable, tooBig, tooMany
}

/// What became of one picked file.
enum PickedFile: Equatable, Sendable {
    case ready(name: String, mimeType: String, data: Data)
    case refused(name: String, problem: FileProblem)
}

func readPickedFiles(_ urls: [URL]) -> [PickedFile] {
    urls.map { .refused(name: $0.lastPathComponent, problem: .unreadable) }
}

/// Puts what was picked into the message being written. Answers which file is not there, and why.
@MainActor
func addFiles(_ picked: [PickedFile], to chat: OpenClawChatViewModel) -> String? {
    for case let .ready(name, mimeType, data) in picked {
        chat.attachments.append(OpenClawPendingAttachment(url: nil, data: data, fileName: name, mimeType: mimeType, preview: nil))
    }
    return nil
}

/// Sends what the composer holds. Answers why it did not try.
@MainActor
func sendDraft(_ chat: OpenClawChatViewModel) -> String? {
    chat.send()
    return nil
}

/// Why the words are still in the composer.
func unsentLine(refused: Bool, hasFile _: Bool) -> String {
    refused ? "没发出去，请重试。" : "没发出去，连上电脑后再发。"
}

func sentFiles(_: OpenClawChatMessage) -> [String] { [] }

func caption(_ text: String, with _: [String]) -> String { text }
