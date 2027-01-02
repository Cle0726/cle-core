import Foundation

/// What signin.js tells about the page: "form", "qr", "clear" or "signin".
func pageSays(_ message: String) -> String? { ((try? JSONSerialization.jsonObject(with: Data(message.utf8))) as? [String: Any])?["action"] as? String }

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
    /// Where the classes were read, for schools whose script needs that very page.
    var page = ""
    var desktop = false
    /// What the user answered the script, by question, so it need not ask again.
    var answers: [String: String] = [:]

    var forRefresh: LastSchool {
        guard self.id == "LZZY" || self.script == "PINKIE-any.js" else { return self }
        let start = self.id == "LZZY" ? "https://zfjw.lzzy.net/sso/jziotlogin" : Self.route(self.address)
        let target = self.id == "LZZY" && self.script != "PINKIE-any.js" ? "" : Self.route(self.page)
        let menus = self.answers.filter { key, choice in
            guard key.hasPrefix("菜单：") else { return false }
            let labels = String(key.dropFirst(3)).components(separatedBy: "|")
            return (2...8).contains(labels.count) && labels.allSatisfy(Self.menuNames.contains) && labels.contains(choice)
        }
        return LastSchool(id: self.id, script: "PINKIE-any.js", address: start.isEmpty ? target : start, page: target, desktop: self.desktop, answers: menus)
    }

    static let menuNames: Set<String> = ["信息查询", "教学信息", "学业服务", "学习中心", "应用中心", "我的应用", "全部应用", "学生服务", "教学服务", "综合服务", "校园门户", "信息门户", "智慧校园", "教务系统", "教学管理", "教务管理"]

    private static let safeRouteQueryKeys: Set<String> = ["gnmkdm", "layout", "dotype", "menuid", "tab", "page"]

    // Let the browser handle sign-in. Keep only static menu/layout parameters, never tickets or tokens.
    static func route(_ raw: String) -> String {
        guard var url = URLComponents(string: raw), let scheme = url.scheme, ["http", "https"].contains(scheme),
              let host = url.host, !host.isEmpty, url.user == nil, url.password == nil, !SchoolSite.isSearchEngine(raw) else { return "" }
        let authPattern = #"login|token|auth|ticket|callback|logout|signout|qrcode|/\.\."#
        func path(_ value: String) -> String {
            guard value.range(of: #"^(/[a-zA-Z0-9_.-]{0,48}){1,8}$"#, options: .regularExpression) != nil,
                  value.range(of: authPattern, options: [.regularExpression, .caseInsensitive]) == nil else { return "/" }
            return value
        }
        let rawPath = url.percentEncodedPath
        if rawPath.range(of: authPattern, options: [.regularExpression, .caseInsensitive]) != nil {
            url.query = nil
        } else {
            let safeQuery = (url.queryItems ?? []).filter { item in
                guard Self.safeRouteQueryKeys.contains(item.name.lowercased()),
                      let value = item.value,
                      value.range(of: #"^[A-Za-z0-9_.-]{1,32}$"#, options: .regularExpression) != nil else { return false }
                return true
            }.prefix(4)
            url.queryItems = safeQuery.isEmpty ? nil : Array(safeQuery)
        }
        url.path = path(rawPath)
        let hash = path(url.percentEncodedFragment ?? "")
        url.fragment = hash == "/" ? nil : hash
        return url.string ?? ""
    }
}

/// Schools forget their visitors after minutes; this does not. It lives in the keychain of this device:
/// nothing here is sent anywhere but back to the page of the same school.
@MainActor
final class SchoolMemory {
    private struct Remembered: Codable {
        var keep = true
        var signIns: [String: SchoolSignIn] = [:]
        var last: LastSchool?
        /// Messages of the school the user already knows.
        var told: [String] = []
        var checkedAt: Date?
        var lostSignIn = false
        /// Fingerprints of timetable pages already read.
        var tables: [String]?
        /// A page that reads differently from the saved classes and waits for the user.
        var changed: String?
        var failedAt: Date?
        /// The last week the user was told about, and the one the system holds a reminder for.
        var weekSent: String?
        var weekPlanned: String?
        var moves: [Move]?
        var exams: [String]?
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
        get { self.kept.last?.forRefresh }
        set { self.kept.last = newValue?.forRefresh }
    }

    var checkedAt: Date? {
        get { self.kept.checkedAt }
        set { self.kept.checkedAt = newValue }
    }

    /// The school wants the user to sign in by hand.
    var lostSignIn: Bool {
        get { self.kept.lostSignIn }
        set { if self.kept.lostSignIn != newValue { self.kept.lostSignIn = newValue } }
    }

    /// The messages among `texts` not seen before; from now on they count as seen.
    func untold(_ texts: [String]) -> [String] {
        var seen = Set(self.kept.told)
        let new = texts.filter { seen.insert($0).inserted }
        if !new.isEmpty {
            var next = self.kept
            next.told = (next.told + new).suffix(100)
            next.exams = ((next.exams ?? []) + new.filter { $0.contains("考试") }).suffix(10)
            self.kept = next
        }
        return new
    }

    /// True the first time since the school last let us in: the one time to tell the user.
    func signInLost() -> Bool {
        let first = !self.lostSignIn
        self.lostSignIn = true
        return first
    }

    #if DEBUG
    func forget() { self.kept = Remembered() }
    #endif

    var changed: Bool { self.kept.changed != nil }

    func knows(_ table: String) -> Bool { self.kept.tables?.contains(table) == true || table == self.kept.changed }

    /// The user saw or saved this page, or it says what is saved already.
    func read(_ table: String) {
        var next = self.kept
        next.tables = ((next.tables ?? []).filter { $0 != table } + [table]).suffix(6)
        next.changed = nil
        self.kept = next
    }

    func forgetChange() { if let changed = self.kept.changed { self.read(changed) } }

    /// True the first time for this page: the one time to tell the user.
    func differs(_ table: String) -> Bool {
        let first = self.kept.changed == nil
        self.kept.changed = table
        return first
    }

    var failedAt: Date? {
        get { self.kept.failedAt }
        set { self.kept.failedAt = newValue }
    }

    var weekSent: String {
        get { self.kept.weekSent ?? "" }
        set { self.kept.weekSent = newValue }
    }

    var weekPlanned: String? {
        get { self.kept.weekPlanned }
        set { if self.kept.weekPlanned != newValue { self.kept.weekPlanned = newValue } }
    }

    var moves: [Move] { self.kept.moves ?? [] }
    var exams: [String] { self.kept.exams ?? [] }

    func moved(_ moves: [Move], today: String) {
        var seen = Set<Move>()
        self.kept.moves = (self.moves + moves).filter { $0.date >= today && seen.insert($0).inserted }.suffix(40)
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
    /// A form this visit cannot get past by itself.
    private(set) var stuck = false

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
            self.stuck = false
        case "form":
            // The form again right after the user filled it in: the school said no.
            if self.typed != nil {
                self.typed = nil
                return nil
            }
            let known = self.memory[origin]
            self.stuck = known == nil || known?.works == false || self.tried != nil
            guard let saved = known else { return nil }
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
