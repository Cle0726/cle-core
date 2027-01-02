import CryptoKit
import Foundation

struct ComputerTaskRequest: Codable, Equatable, Sendable {
    var title: String
    var prompt: String
    var engine: String? = nil
}

enum PhoneLocal {
    private static let computerTaskPattern = try! NSRegularExpression(
        pattern: #"<computer_task>\s*(\{[\s\S]*?\})\s*</computer_task>"#,
        options: [.caseInsensitive]
    )

    static func computerTask(from reply: String) -> ComputerTaskRequest? {
        let range = NSRange(reply.startIndex..<reply.endIndex, in: reply)
        let matches = Self.computerTaskPattern.matches(in: reply, options: [], range: range)
        guard let last = matches.last, let jsonRange = Range(last.range(at: 1), in: reply) else { return nil }
        guard let data = String(reply[jsonRange]).data(using: .utf8),
              let decoded = try? JSONDecoder().decode(ComputerTaskRequest.self, from: data) else { return nil }
        let prompt = decoded.prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !prompt.isEmpty else { return nil }
        if let engine = decoded.engine {
            guard engine == "draft", prompt.utf16.count <= 1800 else { return nil }
            return ComputerTaskRequest(title: "整理文稿", prompt: prompt, engine: "draft")
        }
        let title = decoded.title.trimmingCharacters(in: .whitespacesAndNewlines)
        return ComputerTaskRequest(title: title.isEmpty ? String(prompt.prefix(18)) : title, prompt: prompt)
    }

    static func directory(_ username: String, _ computer: String?, defaults: UserDefaults) -> URL {
        func digest(_ text: String) -> String { SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined() }
        let account = digest(username)
        let host = computer.map(digest) ?? defaults.string(forKey: "last.\(account)")
        let first = defaults.string(forKey: "first.\(account)") ?? host
        if let host {
            defaults.set(first, forKey: "first.\(account)")
            defaults.set(host, forKey: "last.\(account)")
        }
        return URL.applicationSupportDirectory.appending(path: "Pinkie/\(account)/\(host == first ? "local" : host ?? "local")", directoryHint: .isDirectory)
    }

    static func save<T: Encodable>(_ rows: T, to file: URL) throws {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(rows).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    private static let confirmation = "记下[了啦咯]|记好[了啦]|记住[了啦]|帮你记下|已记|已保存|已添加|已安排|会提醒|记上了"

    static func unsavedReply(_ body: String) -> String {
        let promise = body.range(of: self.confirmation, options: .regularExpression)
        var kept = body
        if let promise {
            let prefix = body[..<promise.lowerBound]
            kept = prefix.lastIndex(where: { "。！？\n".contains($0) }).map { String(prefix[...$0]) } ?? ""
            kept = kept.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        if ["", "好", "好的", "收到", "没问题"].contains(kept.trimmingCharacters(in: CharacterSet(charactersIn: "。！，"))) { return "没记上。" }
        return promise == nil ? kept : kept + "\n没记上。"
    }

    static func visible(_ text: String, streaming: Bool = false) -> String {
        var body = text
        for tag in ["<todo", "</todo", "<remember", "</remember", "<computer_task", "</computer_task"] {
            if let start = body.range(of: tag, options: .caseInsensitive) { body = String(body[..<start.lowerBound]) }
            for n in (1..<tag.count).reversed() where body.lowercased().hasSuffix(tag.prefix(n)) {
                body.removeLast(n)
                break
            }
        }
        if streaming, let match = body.range(of: self.confirmation, options: .regularExpression) {
            body = String(body[..<match.lowerBound])
        }
        return body.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
