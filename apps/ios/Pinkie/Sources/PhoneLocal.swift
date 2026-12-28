import CryptoKit
import Foundation

enum PhoneLocal {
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

    static func visible(_ text: String, streaming: Bool = false) -> String {
        var body = text
        for tag in ["<todo", "</todo", "<remember", "</remember"] {
            if let start = body.range(of: tag, options: .caseInsensitive) { body = String(body[..<start.lowerBound]) }
            for n in (1..<tag.count).reversed() where body.lowercased().hasSuffix(tag.prefix(n)) {
                body.removeLast(n)
                break
            }
        }
        if streaming, let match = body.range(of: "记下|记好|记住了|已记|已保存|已添加|已安排|会提醒|记上了", options: .regularExpression) {
            body = String(body[..<match.lowerBound])
        }
        return body.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
