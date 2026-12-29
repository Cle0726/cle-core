import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Words and pictures shared from another app, kept in the folder both the share sheet and the app can reach.
struct ShareInbox: Sendable {
    struct Draft: Equatable, Sendable {
        var text = ""
        var pictures: [Data] = []
        var isEmpty: Bool { self.text.isEmpty && self.pictures.isEmpty }
    }

    /// Named after the app, so whoever signs it under a name of their own gets a folder of their own.
    static let group = groupName(for: Bundle.main.bundleIdentifier ?? "cv.cle0726.pinkie")
    static let mostPictures = 8
    let folder: URL

    init(folder: URL) { self.folder = folder }

    /// nil when the app was signed without the shared folder.
    init?() {
        guard let shared = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.group) else { return nil }
        self.folder = shared.appending(path: "Shares", directoryHint: .isDirectory)
    }

    /// The share sheet's name is the app's with ".share" after it; both must arrive at the same folder.
    static func groupName(for bundle: String) -> String {
        "group." + (bundle.hasSuffix(".share") ? String(bundle.dropLast(".share".count)) : bundle)
    }

    func put(_ draft: Draft, at now: Date = Date()) throws {
        let files = FileManager.default
        try files.createDirectory(at: self.folder, withIntermediateDirectories: true)
        let name = String(format: "%015.0f-", now.timeIntervalSince1970 * 1000) + UUID().uuidString
        // The app may look at any moment, so a share only appears once all of it is written.
        let draftFolder = self.folder.appending(path: ".\(name)"), protection = Data.WritingOptions.completeFileProtectionUntilFirstUserAuthentication
        do {
            try files.createDirectory(at: draftFolder, withIntermediateDirectories: false)
            try Data(draft.text.utf8).write(to: draftFolder.appending(path: "text"), options: protection)
            for (index, picture) in draft.pictures.prefix(Self.mostPictures).enumerated() {
                try picture.write(to: draftFolder.appending(path: "\(index).jpg"), options: protection)
            }
            try files.moveItem(at: draftFolder, to: self.folder.appending(path: name))
        } catch {
            try? files.removeItem(at: draftFolder)
            throw error
        }
    }

    /// One text-only share per model call. Never join links from separate shares.
    func takeText() -> String? {
        let files = FileManager.default
        let waiting = (try? files.contentsOfDirectory(atPath: self.folder.path)) ?? []
        for name in waiting.filter({ !$0.hasPrefix(".") }).sorted() {
            let share = self.folder.appending(path: name)
            guard !files.fileExists(atPath: share.appending(path: "0.jpg").path),
                  let text = try? String(contentsOf: share.appending(path: "text"), encoding: .utf8),
                  !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
            do { try files.removeItem(at: share); return text } catch { continue }
        }
        return nil
    }

    /// Everything waiting, oldest first, as one draft. What is taken is gone from the folder.
    func take() -> Draft {
        let files = FileManager.default
        let waiting = (try? files.contentsOfDirectory(atPath: self.folder.path)) ?? []
        var all = Draft()
        for name in waiting.filter({ !$0.hasPrefix(".") }).sorted() {
            let share = self.folder.appending(path: name)
            if let text = try? String(contentsOf: share.appending(path: "text"), encoding: .utf8) { all.text = joinLines(all.text, text) }
            for index in 0 ..< Self.mostPictures {
                if let picture = try? Data(contentsOf: share.appending(path: "\(index).jpg")) { all.pictures.append(picture) }
            }
            try? files.removeItem(at: share)
        }
        return all
    }

    /// A JPEG no larger than the computer needs. Read piece by piece: a share sheet that uses much memory is closed by the system.
    static func shrink(_ data: Data, longest: Int = 1600) -> Data? {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: longest,
        ]
        let out = NSMutableData()
        guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              let target = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil)
        else { return nil }
        CGImageDestinationAddImage(target, image, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
        return CGImageDestinationFinalize(target) ? out as Data : nil
    }
}

func joinLines(_ first: String, _ second: String) -> String {
    first.isEmpty ? second : second.isEmpty ? first : "\(first)\n\(second)"
}

/// A page's title and address, without saying the title twice.
func sharedText(title: String?, body: String?) -> String {
    let title = (title ?? "").trimmingCharacters(in: .whitespacesAndNewlines), body = (body ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    if title.isEmpty || body.isEmpty { return joinLines(title, body) }
    return body.contains(title) ? body : title.contains(body) ? title : joinLines(title, body)
}
