import Foundation

/// What the user signed in to a school's site with. `works` is false from an attempt until the school lets them in.
struct SchoolSignIn: Codable, Equatable, Sendable {
    var name: String
    var secret: String
    var works: Bool
}

/// The school the user last imported from.
struct LastSchool: Codable, Equatable, Sendable {
    var id: String
    var script: String
    var address: String
}

/// Schools forget their visitors after minutes; this does not. It lives in the keychain of this device:
/// nothing here is sent anywhere but back to the page of the same school.
@MainActor
final class SchoolMemory {
    private struct Remembered: Codable {
        var keep = true
        var signIns: [String: SchoolSignIn] = [:]
        var last: LastSchool?
    }

    private let write: (Data) -> Void
    private var kept: Remembered { didSet { if let data = try? JSONEncoder().encode(self.kept) { self.write(data) } } }

    init(read: () -> Data?, write: @escaping (Data) -> Void) {
        self.write = write
        self.kept = read().flatMap { try? JSONDecoder().decode(Remembered.self, from: $0) } ?? Remembered()
    }

    convenience init(vault: PinkieVault = PinkieVault(account: "schools")) {
        self.init(read: { vault.read() }, write: { vault.write($0) })
    }

    var keep: Bool {
        get { self.kept.keep }
        set {
            var next = self.kept
            next.keep = newValue
            if !newValue { next.signIns = [:] }
            self.kept = next
        }
    }

    var last: LastSchool? {
        get { self.kept.last }
        set { self.kept.last = newValue }
    }

    subscript(origin: String) -> SchoolSignIn? {
        get { self.kept.signIns[origin] }
        set { if self.keep, self.kept.signIns[origin] != newValue { self.kept.signIns[origin] = newValue } }
    }
}

/// One visit to a school's site: hears from signin.js and answers with the script to run in the page, if any.
@MainActor
final class SchoolVisit {
    private let memory: SchoolMemory
    private var typed: (origin: String, signIn: SchoolSignIn)?
    private var tried: String?

    init(_ memory: SchoolMemory) { self.memory = memory }

    func receive(_ origin: String, _ text: String) -> String? {
        guard let message = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] else { return nil }
        switch message["action"] as? String {
        case "signin":
            let data = message["data"] as? [String: Any]
            if let name = data?["name"] as? String, let secret = data?["secret"] as? String, !name.isEmpty, !secret.isEmpty {
                self.typed = (origin, SchoolSignIn(name: name, secret: secret, works: true))
            }
        case "clear":
            if let typed = self.typed { self.memory[typed.origin] = typed.signIn } else if let tried = self.tried { self.memory[tried]?.works = true }
            self.typed = nil
        case "form":
            // The form again right after the user filled it in: the school said no.
            if self.typed != nil {
                self.typed = nil
                return nil
            }
            guard let saved = self.memory[origin] else { return nil }
            // Schools lock an account after a few wrong passwords: one try a visit, none after a failed one.
            let go = saved.works && self.tried == nil
            if go {
                self.tried = origin
                self.memory[origin]?.works = false
            }
            guard let words = try? JSONEncoder().encode([origin, saved.name, saved.secret]) else { return nil }
            return "window.pinkieFillSignIn(...\(String(decoding: words, as: UTF8.self)), \(go))"
        default: break
        }
        return nil
    }
}
