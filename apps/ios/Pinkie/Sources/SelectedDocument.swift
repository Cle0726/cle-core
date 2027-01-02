import Foundation
import ImageIO
import PDFKit
import Vision

/// The binary remains local. Only a page selected later can be sent for Q&A.
enum SelectedDocument: Equatable, Sendable {
    case text(String)
    case preview

    static let limit = 8 * 1024 * 1024

    static func read(_ url: URL) throws -> Self {
        guard url.isFileURL else { throw PinkieProblem(text: "请选择本地文件。") }
        let ext = url.pathExtension.lowercased()
        guard ["docx", "xlsx", "pdf", "jpg", "jpeg", "png"].contains(ext) else {
            return .text(try LocalNotice.read(url))
        }
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        var bytes = Data()
        while bytes.count <= Self.limit {
            try Task.checkCancellation()
            guard let part = try file.read(upToCount: Self.limit + 1 - bytes.count), !part.isEmpty else { break }
            bytes.append(part)
        }
        guard bytes.count <= Self.limit else { throw PinkieProblem(text: "文件超过 8 MB。") }
        guard !bytes.isEmpty else { throw PinkieProblem(text: "文件是空的。") }
        switch ext {
        case "docx", "xlsx":
            guard bytes.starts(with: [0x50, 0x4B, 0x03, 0x04]) else { throw PinkieProblem(text: "文件格式不符。") }
            return .preview
        case "pdf":
            guard let pdf = PDFDocument(data: bytes), !pdf.isLocked, pdf.allowsCopying,
                  pdf.pageCount > 0, pdf.pageCount <= 40 else { return .preview }
            var text = ""
            for index in 0..<pdf.pageCount {
                try Task.checkCancellation()
                guard let page = pdf.page(at: index), let content = page.string,
                      !content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return .preview }
                guard text.utf8.count + content.utf8.count + 1 <= LocalNotice.limit else { return .preview }
                text += content + "\n"
            }
            return .text(try LocalNotice.decode(Data(text.utf8)))
        default:
            // Bound the decoded bitmap independently from the compressed file size.
            let options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceThumbnailMaxPixelSize: 2400,
                kCGImageSourceCreateThumbnailWithTransform: true,
            ]
            guard let src = CGImageSourceCreateWithData(bytes as CFData, nil),
                  let image = CGImageSourceCreateThumbnailAtIndex(src, 0, options as CFDictionary) else {
                throw PinkieProblem(text: "图片无法读取。")
            }
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.recognitionLanguages = ["zh-Hans", "en-US"]
            try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
            try Task.checkCancellation()
            let text = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
            guard !text.isEmpty, text.utf8.count <= LocalNotice.limit else { return .preview }
            return .text(try LocalNotice.decode(Data(text.utf8)))
        }
    }
}
