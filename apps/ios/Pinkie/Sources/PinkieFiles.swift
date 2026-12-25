import Foundation
import OpenClawChatUI
import UIKit
import UniformTypeIdentifiers

/// Same as on Android.
enum FileLimit {
    /// What the files of one message may weigh together. The computer takes 20 MB a file and 25 MB a message
    /// (src/gateway/chat-attachments.ts, server-constants.ts), but files travel as text a third longer, and the
    /// Android phone's connection drops a message over 16 MB.
    static let messageBytes = 10 * 1024 * 1024
    static let picked = 8
}

enum FileProblem: Equatable, Sendable {
    /// The computer leaves an empty file out without a word.
    case empty
    case unreadable, tooBig, tooMany

    var words: String {
        switch self {
        case .empty: "文件是空的"
        case .unreadable: "打不开"
        case .tooBig: "一次最多发 10 MB"
        case .tooMany: "一次最多选 \(FileLimit.picked) 个"
        }
    }
}

/// What became of one picked file.
enum PickedFile: Equatable, Sendable {
    case ready(name: String, mimeType: String, data: Data)
    case refused(name: String, problem: FileProblem)
}

/// Reads what was picked: pictures are made smaller, everything else goes as it is. Not for the main thread.
func readPickedFiles(_ urls: [URL]) -> [PickedFile] {
    urls.enumerated().map { index, url in
        index < FileLimit.picked ? readPickedFile(url) : .refused(name: url.lastPathComponent, problem: .tooMany)
    }
}

private func readPickedFile(_ url: URL) -> PickedFile {
    let name = url.lastPathComponent
    let opened = url.startAccessingSecurityScopedResource()
    defer { if opened { url.stopAccessingSecurityScopedResource() } }
    var picked = PickedFile.refused(name: name, problem: .unreadable)
    // Fetches a file that is still in iCloud.
    NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: nil) { place in
        picked = readFile(place, name: name)
    }
    return picked
}

private func readFile(_ place: URL, name: String) -> PickedFile {
    let kind = UTType(filenameExtension: (name as NSString).pathExtension)
    let isPicture = kind?.conforms(to: .image) == true
    let size = (try? place.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
    // A picture is made smaller first.
    if !isPicture, size > FileLimit.messageBytes { return .refused(name: name, problem: .tooBig) }
    guard let data = try? Data(contentsOf: place) else { return .refused(name: name, problem: .unreadable) }
    if data.isEmpty { return .refused(name: name, problem: .empty) }
    if isPicture {
        guard let jpeg = smallPicture(data) else { return .refused(name: name, problem: .unreadable) }
        return .ready(name: (name as NSString).deletingPathExtension + ".jpg", mimeType: "image/jpeg", data: jpeg)
    }
    if data.count > FileLimit.messageBytes { return .refused(name: name, problem: .tooBig) }
    return .ready(name: name, mimeType: kind?.preferredMIMEType ?? "application/octet-stream", data: data)
}

/// The computer reads JPEG everywhere; phone photos are often HEIC and far larger than needed.
func smallPicture(_ data: Data) -> Data? {
    guard let image = UIImage(data: data) else { return nil }
    let scale = min(1, 1600 / max(image.size.width, image.size.height))
    let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    return UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.8) { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
}

@MainActor
private func weight(_ chat: OpenClawChatViewModel) -> Int {
    chat.attachments.reduce(0) { $0 + $1.data.count }
}

/// Puts what was picked into the message being written, as far as one message can carry it.
/// Answers which file is not there, and why.
@MainActor
func addFiles(_ picked: [PickedFile], to chat: OpenClawChatViewModel) -> String? {
    var refused: [(name: String, problem: FileProblem)] = []
    for one in picked {
        switch one {
        case let .refused(name, problem):
            refused.append((name: name, problem: problem))
        case let .ready(name, mimeType, data):
            if weight(chat) + data.count > FileLimit.messageBytes {
                refused.append((name: name, problem: .tooBig))
            } else {
                chat.attachments.append(OpenClawPendingAttachment(url: nil, data: data, fileName: name, mimeType: mimeType, preview: nil))
            }
        }
    }
    guard let first = refused.first else { return nil }
    let name = first.name.count <= 16 ? first.name : "\(first.name.prefix(7))…\(first.name.suffix(8))"
    let others = refused.count > 1 ? "等 \(refused.count) 个" : ""
    return "「\(name)」\(others)没加上：\(first.problem.words)。"
}

/// Sends what the composer holds. Answers why it did not try.
@MainActor
func sendDraft(_ chat: OpenClawChatViewModel) -> String? {
    // Files picked while a failing send waited end up next to those it gave back.
    if weight(chat) > FileLimit.messageBytes { return "一次最多发 10 MB，请去掉一个文件。" }
    chat.send()
    return nil
}

/// Why the words are still in the composer.
func unsentLine(refused: Bool, hasFile: Bool) -> String {
    if !refused { return "没发出去，连上电脑后再发。" }
    // The computer may take less than usual, e.g. 5 MB a file when it works in a sandbox.
    return hasFile ? "没发出去，去掉文件再试。" : "没发出去，请重试。"
}

func isPicture(_ mimeType: String?) -> Bool { mimeType?.lowercased().hasPrefix("image/") == true }

/// The files the user sent with a message, by name; pictures are shown as pictures.
func sentFiles(_ message: OpenClawChatMessage) -> [String] {
    guard message.role.lowercased() == "user" else { return [] }
    return message.content.filter { $0.type == "file" && !isPicture($0.mimeType) }.map { part in
        let last = (part.fileName ?? "").split { $0 == "/" || $0 == "\\" }.last.map { String($0) } ?? ""
        // The computer keeps "报告.pdf" as "报告---<uuid>.pdf".
        let name = last.replacing(/---[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}(?=\.[^.]*$|$)/, with: "")
        return name.isEmpty ? "文件" : name
    }
}

/// The words to show with files: none when the user wrote none and the chat put its own in.
func caption(_ text: String, with files: [String]) -> String {
    !files.isEmpty && text == "See attached." ? "" : text
}
