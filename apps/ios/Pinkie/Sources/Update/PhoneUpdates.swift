import Foundation
import Observation
import UserNotifications

/// A newer release for this phone. The app cannot install it: iOS forbids self-updating an unsigned IPA,
/// so the app opens the official iOS update page (direct mirror + SideStore / AltStore source).
struct PhoneRelease: Equatable, Sendable, Identifiable {
    var id: String { self.version }
    let version: String
    let notes: [String]

    /// Reads `phone-latest.json`. Nil when the release carries no iPhone package.
    static func parse(_ data: Data) throws -> PhoneRelease? {
        guard let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              root["schema"] as? Int == 1,
              let version = root["version"] as? String,
              version.wholeMatch(of: /[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}/) != nil
        else { throw UpdateProblem.unreadable }
        guard let entry = root["ios"] else { return nil }
        guard let package = entry as? [String: Any], package["file"] as? String == "super-pinkie-ios-\(version).ipa" else {
            throw UpdateProblem.unreadable
        }
        let notes = (root["notes"] as? [Any] ?? [])
            .compactMap { ($0 as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .prefix(6)
            .map { String($0.prefix(120)) }
        return PhoneRelease(version: version, notes: Array(notes))
    }

    static func isNewer(_ one: String, than other: String) -> Bool {
        let left = one.split(separator: ".").map { Int($0) ?? 0 }
        let right = other.split(separator: ".").map { Int($0) ?? 0 }
        for index in 0..<max(left.count, right.count) {
            let a = index < left.count ? left[index] : 0
            let b = index < right.count ? right[index] : 0
            if a != b { return a > b }
        }
        return false
    }
}

enum UpdateProblem: Error, Equatable, Sendable {
    case offline, busy, missing, unreadable, foreign

    var words: String {
        switch self {
        case .offline: "连不上更新服务器，检查网络后再试"
        case .busy: "查询太频繁，稍后再试"
        case .missing: "暂时没有手机版更新信息"
        case .unreadable: "更新信息读不懂，稍后再试"
        case .foreign: "下载地址异常，已停止"
        }
    }
}

/// One way of reaching the releases page: GitHub itself, or one of the public download accelerators the
/// computer version already uses.
struct UpdateRoute: Equatable, Sendable {
    var prefix = ""
    var base: String

    var manifest: URL? { URL(string: "\(self.prefix)\(self.base)/latest/download/phone-latest.json") }
}

struct UpdateRoutes: Sendable {
    static let releases = "https://github.com/Cle0726/super-pinkie/releases"
    static let officialDownloadPage = "https://cle0726.cv/ios/"
    static let altStoreSource = "https://cle0726.cv/altstore-source.json"
    static let accelerators = ["https://ghfast.top/", "https://gh-proxy.com/", "https://ghproxy.net/"]

    let routes: [UpdateRoute]
    /// The only places a redirect may lead.
    let hosts: Set<String>
    var plainHost: String?
    var downloadPageBase: String?

    /// `override` points a test build at a local stand-in.
    static func from(_ override: String? = nil) -> UpdateRoutes {
        if let override, let url = URL(string: override), let host = url.host() {
            return UpdateRoutes(
                routes: [UpdateRoute(base: override)],
                hosts: [host],
                plainHost: url.scheme == "http" ? host : nil,
                downloadPageBase: nil)
        }
        let hosts = ["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"]
            + self.accelerators.compactMap { URL(string: $0)?.host() }
        return UpdateRoutes(
            routes: [UpdateRoute(base: self.releases)] + self.accelerators.map { UpdateRoute(prefix: $0, base: self.releases) },
            hosts: Set(hosts),
            downloadPageBase: Self.officialDownloadPage)
    }

    func allows(_ url: URL) -> Bool {
        guard let host = url.host(), self.hosts.contains(host) else { return false }
        return url.scheme == "https" || (url.scheme == "http" && host == self.plainHost)
    }

    /// The page to open, built here and never taken from the manifest.
    func page(_ version: String) -> URL {
        if let base = self.downloadPageBase, let url = URL(string: "\(base)?v=\(version)") {
            return url
        }
        return URL(string: "\(self.routes[0].base)/tag/v\(version)") ?? URL(string: Self.releases)!
    }
}

enum UpdateAnswer: Sendable {
    case read(PhoneRelease?, Data)
    case failed(UpdateProblem)
}

protocol UpdateChecking: Sendable {
    func check() async -> UpdateAnswer
}

struct UpdateClient: UpdateChecking {
    let routes: UpdateRoutes
    var wait: TimeInterval = 8

    func check() async -> UpdateAnswer {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = self.wait
        configuration.timeoutIntervalForResource = self.wait * 2
        let session = URLSession(configuration: configuration)
        defer { session.finishTasksAndInvalidate() }
        var problem = UpdateProblem.offline
        for route in self.routes.routes {
            guard let url = route.manifest, self.routes.allows(url) else { continue }
            let gate = RedirectGate(routes: self.routes)
            do {
                let (data, response) = try await session.data(from: url, delegate: gate)
                if gate.refused {
                    problem = .foreign
                    continue
                }
                switch (response as? HTTPURLResponse)?.statusCode {
                case 200:
                    if data.count <= 64 * 1024 {
                        do {
                            return .read(try PhoneRelease.parse(data), data)
                        } catch {}
                    }
                    problem = .unreadable
                case 404:
                    // GitHub itself saying there is no such file settles it; an accelerator saying so does not.
                    if route.prefix.isEmpty { return .failed(.missing) }
                    problem = .missing
                case 403, 429:
                    problem = .busy
                default:
                    break
                }
            } catch {
                if Task.isCancelled { break }
            }
        }
        return .failed(problem)
    }
}

/// Lets a redirect through only to the addresses the releases are really served from.
private final class RedirectGate: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    private let routes: UpdateRoutes
    private let lock = NSLock()
    private var blocked = false

    init(routes: UpdateRoutes) { self.routes = routes }

    var refused: Bool { self.lock.withLock { self.blocked } }

    func urlSession(
        _: URLSession, task _: URLSessionTask, willPerformHTTPRedirection _: HTTPURLResponse, newRequest request: URLRequest,
        completionHandler: @escaping @Sendable (URLRequest?) -> Void)
    {
        if let url = request.url, self.routes.allows(url) {
            completionHandler(request)
        } else {
            self.lock.withLock { self.blocked = true }
            completionHandler(nil)
        }
    }
}

@MainActor
@Observable
final class PhoneUpdates {
    static let shared = PhoneUpdates.standard()

    enum Status: Equatable {
        case idle, checking, upToDate
        case failed(UpdateProblem)
    }

    private enum Key {
        static let manifest = "pinkie.update.manifest"
        static let checked = "pinkie.update.checkedAt"
        static let tried = "pinkie.update.triedAt"
        static let later = "pinkie.update.later"
        static let notified = "pinkie.update.notified"
        static let all = [manifest, checked, tried, later, notified]
    }

    private(set) var available: PhoneRelease?
    private(set) var status = Status.idle
    private(set) var putOff: String?

    let installed: String
    @ObservationIgnored let routes: UpdateRoutes
    @ObservationIgnored private let client: any UpdateChecking
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let automatic: Bool
    @ObservationIgnored private let now: () -> Date
    @ObservationIgnored private var running: Task<Void, Never>?

    init(
        client: any UpdateChecking, routes: UpdateRoutes, defaults: UserDefaults, installed: String, automatic: Bool,
        now: @escaping () -> Date = { Date() })
    {
        self.client = client
        self.routes = routes
        self.defaults = defaults
        self.installed = installed
        self.automatic = automatic
        self.now = now
        self.putOff = defaults.string(forKey: Key.later)
        if let data = defaults.data(forKey: Key.manifest), let saved = try? PhoneRelease.parse(data),
           PhoneRelease.isNewer(saved.version, than: installed)
        {
            self.available = saved
        }
    }

    private static func standard() -> PhoneUpdates {
        let defaults = UserDefaults.standard
        var override: String?
        var automatic = true
        #if DEBUG
        // Test builds only look by themselves when pointed at a stand-in, so they never get in another test's way.
        let arguments = ProcessInfo.processInfo.arguments
        if let at = arguments.firstIndex(of: "--update-url"), at + 1 < arguments.count { override = arguments[at + 1] }
        if arguments.contains("--update-reset") { Key.all.forEach { defaults.removeObject(forKey: $0) } }
        automatic = override != nil
        #endif
        let routes = UpdateRoutes.from(override)
        let installed = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        return PhoneUpdates(client: UpdateClient(routes: routes), routes: routes, defaults: defaults, installed: installed, automatic: automatic)
    }

    /// The reminder is for a version not yet put off.
    var banner: Bool { self.available != nil && self.available?.version != self.putOff }

    func checkIfDue() async {
        guard self.automatic else { return }
        let time = self.now()
        if let last = self.defaults.object(forKey: Key.checked) as? Date, time.timeIntervalSince(last) < 6 * 3600 { return }
        if let last = self.defaults.object(forKey: Key.tried) as? Date, time.timeIntervalSince(last) < 15 * 60 { return }
        await self.check(manual: false)
    }

    /// Automatic checks stay silent whatever happens; a manual one always answers.
    func check(manual: Bool) async {
        if manual { self.status = .checking }
        if let running = self.running {
            await running.value
            return
        }
        let task = Task { await self.look() }
        self.running = task
        await task.value
        self.running = nil
    }

    private func look() async {
        self.defaults.set(self.now(), forKey: Key.tried)
        let answer = await self.client.check()
        // Asked for by hand while it was already on the way counts as manual.
        let asked = self.status == .checking
        switch answer {
        case let .read(release, data):
            let newer = release.flatMap { PhoneRelease.isNewer($0.version, than: self.installed) ? $0 : nil }
            self.defaults.set(self.now(), forKey: Key.checked)
            if newer == nil {
                self.defaults.removeObject(forKey: Key.manifest)
            } else {
                self.defaults.set(data, forKey: Key.manifest)
            }
            self.available = newer
            self.status = newer == nil && asked ? .upToDate : .idle
        case let .failed(problem):
            self.status = asked ? .failed(problem) : .idle
        }
    }

    func later() {
        guard let version = self.available?.version else { return }
        self.defaults.set(version, forKey: Key.later)
        self.putOff = version
    }

    /// For the background refresh: says once per version that there is a new one.
    func notifyIfNew() async {
        await self.checkIfDue()
        guard let release = self.available, release.version != self.putOff,
              self.defaults.string(forKey: Key.notified) != release.version
        else { return }
        let content = UNMutableNotificationContent()
        content.title = "Pinkie 有新版本 \(release.version)"
        content.body = release.notes.first ?? "点开更新"
        content.sound = .default
        let request = UNNotificationRequest(identifier: "update-\(release.version)", content: content, trigger: nil)
        guard (try? await UNUserNotificationCenter.current().add(request)) != nil else { return }
        self.defaults.set(release.version, forKey: Key.notified)
    }
}
