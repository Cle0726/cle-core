import Foundation
import Observation
import Photos
import UIKit
import WebKit

/// The school's own site. The user signs in there; what they typed stays in this phone's keychain (SchoolMemory).
@MainActor
@Observable
final class SchoolSite: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    /// Something the page itself says, and what to do with the user's answer.
    struct Notice: Identifiable {
        let id = UUID()
        var text: String
        var yes: String
        var no: String?
        var answer: (Bool) -> Void
    }

    var address = ""
    private(set) var loading = false
    private(set) var desktop = false
    private(set) var canGoBack = false
    private(set) var canGoForward = false
    private(set) var progress: Double = 0
    /// The page did not come: no network, or nobody at that address.
    private(set) var unreachable = false
    @ObservationIgnored private var failed: URL?
    @ObservationIgnored private var httpFallbackURL: URL?
    @ObservationIgnored private var browserMode = false
    @ObservationIgnored private var progressObservation: NSKeyValueObservation?
    var notice: Notice?
    @ObservationIgnored let view: WKWebView
    /// Where the user went in, before the school sent them on.
    @ObservationIgnored private(set) var entrance = ""
    @ObservationIgnored var onMessage: (_ origin: String, _ message: String) -> Void = { _, _ in }
    /// Nobody is looking: whatever the page asks is declined.
    @ObservationIgnored var quiet = false
    @ObservationIgnored private var trusted: Set<String> = []

    override init() {
        let setup = WKWebViewConfiguration()
        // Keep persistent login cookies and local storage across visits.
        setup.websiteDataStore = .default()
        setup.defaultWebpagePreferences.allowsContentJavaScript = true
        setup.allowsInlineMediaPlayback = true
        // By default iOS halts the scripts of a page that is in no window, and a look by itself would never end.
        setup.preferences.inactiveSchedulingPolicy = .none
        setup.preferences.javaScriptCanOpenWindowsAutomatically = true
        self.view = WKWebView(frame: .zero, configuration: setup)
        super.init()
        self.view.navigationDelegate = self
        self.view.uiDelegate = self
        self.view.allowsBackForwardNavigationGestures = true
        self.progressObservation = self.view.observe(\.estimatedProgress, options: [.new]) { [weak self] _, change in
            guard let next = change.newValue else { return }
            Task { @MainActor [weak self] in
                guard let self, self.loading, abs(self.progress - next) >= 0.01 else { return }
                self.progress = next
            }
        }
    }

    /// The page keeps its message handler, and with it this object, alive until `close`.
    func listen(browser: Bool = false) {
        self.browserMode = browser
        let pages = self.view.configuration.userContentController
        pages.add(self, name: "pinkieTimetable")
        if let script = try? SchoolScripts.signIn(browser: browser) { pages.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true)) }
    }

    /// For a look by itself: behind everything in the app's window, where the page runs at full speed.
    func hide() {
        self.quiet = true
        // Pages lay themselves out only for a window with a size.
        self.view.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
        self.view.isUserInteractionEnabled = false
        self.view.accessibilityElementsHidden = true
        let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first }.first
        window?.insertSubview(self.view, at: 0)
    }

    func close() {
        if self.quiet { self.view.removeFromSuperview() }
        self.progressObservation?.invalidate()
        self.progressObservation = nil
        self.cancelNotice()
        self.view.stopLoading()
        self.view.configuration.userContentController.removeScriptMessageHandler(forName: "pinkieTimetable")
    }

    func cancelNotice() {
        guard let pending = self.notice else { return }
        self.notice = nil
        pending.answer(false)
    }

    /// Normalizes a user-typed address into a loadable URL, noting whether `https://` was inferred
    /// so campus sites that only speak plain HTTP can fall back automatically.
    nonisolated static func normalizeURL(_ typed: String) -> (url: URL, assumedHTTPS: Bool)? {
        let trimmed = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let lower = trimmed.lowercased()
        let hasScheme = lower.hasPrefix("http://") || lower.hasPrefix("https://")
        let assumedHTTPS: Bool
        let raw: String
        if hasScheme {
            assumedHTTPS = false
            raw = trimmed
        } else {
            let hostPart = trimmed.split(separator: "/", maxSplits: 1).first.map(String.init)?.lowercased() ?? ""
            let bareHost = hostPart.split(separator: ":", maxSplits: 1).first.map(String.init) ?? hostPart
            let isLocalOrLAN = bareHost == "localhost"
                || bareHost == "127.0.0.1"
                || bareHost.hasPrefix("10.")
                || bareHost.hasPrefix("192.168.")
                || bareHost.range(of: #"^172\.(1[6-9]|2\d|3[0-1])\."#, options: .regularExpression) != nil
            assumedHTTPS = !isLocalOrLAN
            raw = (isLocalOrLAN ? "http://" : "https://") + trimmed
        }
        let parsed = URL(string: raw)
            ?? raw.addingPercentEncoding(withAllowedCharacters: .urlFragmentAllowed).flatMap(URL.init(string:))
        guard let url = parsed, let host = url.host, !host.isEmpty else { return nil }
        return (url, assumedHTTPS)
    }

    nonisolated static let defaultSearchHome = "https://cn.bing.com/"

    private nonisolated static let searchHosts: [String] = [
        "bing.com",
        "baidu.com",
        "google.com",
        "sogou.com",
        "so.com",
        "duckduckgo.com",
        "quark.cn",
    ]

    private nonisolated static let multiPartSuffixes: Set<String> = [
        "edu.cn", "ac.cn", "gov.cn", "com.cn", "org.cn", "net.cn",
        "edu.hk", "edu.tw", "edu.mo", "edu.au", "ac.uk", "co.uk",
        "ac.jp", "co.jp", "edu.sg", "edu.my",
    ]

    private nonisolated static let sharedServiceRoots: Set<String> = [
        "bing.com", "baidu.com", "google.com", "sogou.com", "so.com",
        "duckduckgo.com", "quark.cn", "qq.com", "chaoxing.com",
        "zhihuishu.com", "icourse163.org", "yuketang.cn",
        "xueyinonline.com", "chsi.com.cn", "github.com", "apple.com",
    ]

    private nonisolated static let ssoHostPrefixes: [String] = [
        "authserver.", "ids.", "cas.", "sso.", "pass.", "login.",
        "iam.", "oauth.", "unified.", "auth.",
    ]

    /// True when the URL belongs to a general web search engine rather than a school platform.
    nonisolated static func isSearchEngine(_ urlString: String) -> Bool {
        guard let host = URL(string: urlString)?.host?.lowercased(), !host.isEmpty else { return false }
        return Self.searchHosts.contains { host == $0 || host.hasSuffix("." + $0) }
    }

    /// Extracts the institutional root domain (e.g. `authserver.demo.edu.cn` -> `demo.edu.cn`,
    /// `authserver.demo.net` -> `demo.net`), excluding IPs, localhost, and shared third-party hosts.
    nonisolated static func rootDomain(of rawHost: String) -> String? {
        let host = rawHost.trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
            .trimmingCharacters(in: CharacterSet(charactersIn: "."))
        guard !host.isEmpty, host != "localhost" else { return nil }
        if host.range(of: #"^\d{1,3}(?:\.\d{1,3}){3}$"#, options: .regularExpression) != nil { return nil }
        let labels = host.split(separator: ".").map(String.init)
        guard labels.count >= 2 else { return nil }
        let lastTwo = labels.suffix(2).joined(separator: ".")
        let root: String
        if Self.multiPartSuffixes.contains(lastTwo) {
            guard labels.count >= 3 else { return nil }
            root = labels.suffix(3).joined(separator: ".")
        } else {
            root = lastTwo
        }
        return Self.sharedServiceRoots.contains(root) ? nil : root
    }

    /// True when the URL is a campus CAS/SSO authentication or account-management landing page
    /// rather than an academic system page.
    nonisolated static func isSSOLanding(_ urlString: String) -> Bool {
        guard let url = URL(string: urlString), let host = url.host?.lowercased(), !host.isEmpty else { return false }
        if Self.ssoHostPrefixes.contains(where: { host.hasPrefix($0) }) { return true }
        let path = url.path.lowercased()
        return path.contains("/personalinfo") || path.contains("/personcenter") || path.contains("/authserver")
    }

    /// Candidate academic/portal URLs under the same institutional root domain when an unknown school
    /// lands on an SSO account page without a direct link to the timetable system.
    nonisolated static func portalCandidates(for urlString: String) -> [String] {
        guard let url = URL(string: urlString),
              let host = url.host?.lowercased(),
              let root = Self.rootDomain(of: host) else { return [] }
        let prefixes = ["jwxt", "zfjw", "jwgl", "ehall", "portal", "my", "jw"]
        return prefixes.compactMap { sub in
            let candidateHost = "\(sub).\(root)"
            guard candidateHost != host else { return nil }
            return "https://\(candidateHost)/"
        }
    }

    /// Probes candidate portal URLs concurrently with a short timeout and returns the highest-priority
    /// candidate whose server responds (HTTP 2xx/3xx/401/403), avoiding navigating the WebView to dead hosts.
    nonisolated static func probeFirstReachablePortal(_ candidates: [String]) async -> String? {
        guard !candidates.isEmpty else { return nil }
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 3.0
        config.timeoutIntervalForResource = 3.5
        config.waitsForConnectivity = false
        let session = URLSession(configuration: config)
        defer { session.finishTasksAndInvalidate() }
        let reachable = await withTaskGroup(of: (Int, String)?.self) { group in
            for (index, candidate) in candidates.enumerated() {
                group.addTask {
                    guard let url = URL(string: candidate) else { return nil }
                    for probeURL in Self.probeVariants(for: url) {
                        var request = URLRequest(url: probeURL)
                        request.httpMethod = "HEAD"
                        request.timeoutInterval = 3.0
                        if let (_, response) = try? await session.data(for: request),
                           let http = response as? HTTPURLResponse,
                           (200..<500).contains(http.statusCode),
                           http.statusCode != 404 {
                            return (index, probeURL.absoluteString)
                        }
                    }
                    return nil
                }
            }
            var hits: [(Int, String)] = []
            for await hit in group {
                if let hit { hits.append(hit) }
            }
            return hits.min { $0.0 < $1.0 }?.1
        }
        return reachable
    }

    private nonisolated static func probeVariants(for url: URL) -> [URL] {
        var list = [url]
        if url.scheme?.lowercased() == "https", var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) {
            parts.scheme = "http"
            if let httpURL = parts.url { list.append(httpURL) }
        }
        return list
    }

    /// Resolves browser address-bar input like a normal browser: URLs/domains/IPs navigate directly,
    /// while plain school names or search keywords open a web search.
    nonisolated static func resolveInput(_ typed: String) -> (url: URL, assumedHTTPS: Bool)? {
        let trimmed = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let lower = trimmed.lowercased()
        let isExplicitURL = lower.hasPrefix("http://") || lower.hasPrefix("https://")
        let isLocalhost = !trimmed.contains(where: \.isWhitespace)
            && (lower == "localhost" || lower.hasPrefix("localhost:") || lower.hasPrefix("localhost/"))
        if isExplicitURL || isLocalhost || SchoolScripts.looksLikeURL(trimmed) {
            return Self.normalizeURL(trimmed)
        }
        var parts = URLComponents(string: "https://cn.bing.com/search")
        parts?.queryItems = [URLQueryItem(name: "q", value: trimmed)]
        guard let searchURL = parts?.url else { return nil }
        return (searchURL, false)
    }

    /// Updates the remembered school entrance when the user navigates from a search engine into a real school portal.
    func recordSchoolEntrance(_ urlString: String) {
        guard let normalized = Self.normalizeURL(urlString), !Self.isSearchEngine(normalized.url.absoluteString) else { return }
        self.entrance = normalized.url.absoluteString
    }

    func go(_ typed: String) {
        guard let normalized = Self.resolveInput(typed) else { return }
        self.unreachable = false
        self.failed = nil
        self.loading = true
        if !self.browserMode, normalized.assumedHTTPS, var parts = URLComponents(url: normalized.url, resolvingAgainstBaseURL: false) {
            parts.scheme = "http"
            self.httpFallbackURL = parts.url
        } else {
            self.httpFallbackURL = nil
        }
        let target = normalized.url.absoluteString
        if !Self.isSearchEngine(target) {
            self.entrance = target
        }
        self.address = target
        self.view.load(URLRequest(url: normalized.url))
    }

    func goBack() {
        guard self.view.canGoBack else { return }
        self.unreachable = false
        self.view.goBack()
    }

    func goForward() {
        guard self.view.canGoForward else { return }
        self.unreachable = false
        self.view.goForward()
    }

    func stopOrReload() {
        if self.loading {
            self.view.stopLoading()
            self.loading = false
            self.syncNavigationState()
        } else {
            self.retry()
        }
    }

    /// The page that did not come, again; a failed first load leaves nothing to reload.
    func retry() {
        self.unreachable = false
        self.loading = true
        if let failed {
            self.view.load(URLRequest(url: failed))
        } else if self.view.url != nil {
            self.view.reload()
        } else if !self.address.isEmpty {
            self.go(self.address)
        } else {
            self.loading = false
        }
    }

    /// The code on the page goes to the photos: a phone cannot scan its own screen.
    func saveCode() async -> Bool {
        guard let picture = try? await self.view.takeSnapshot(configuration: nil),
              await PHPhotoLibrary.requestAuthorization(for: .addOnly) == .authorized else { return false }
        return await Self.keep(picture)
    }

    private nonisolated static func keep(_ picture: UIImage) async -> Bool {
        do {
            try await PHPhotoLibrary.shared().performChanges { PHAssetChangeRequest.creationRequestForAsset(from: picture) }
            return true
        } catch { return false }
    }

    func switchPages() {
        self.desktop.toggle()
        self.view.reload()
    }

    func run(_ script: String) { self.view.evaluateJavaScript(script, completionHandler: nil) }

    func userContentController(_: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let text = message.body as? String else { return }
        let from = message.frameInfo.securityOrigin
        self.onMessage("\(from.protocol)://\(from.host)" + (from.port == 0 ? "" : ":\(from.port)"), text)
    }

    func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction, preferences: WKWebpagePreferences) async -> (WKNavigationActionPolicy, WKWebpagePreferences) {
        preferences.preferredContentMode = self.desktop ? .desktop : .mobile
        // Links into other apps stay out; school sites live in the web page.
        let allowed = ["http", "https", "about", "data", "blob"].contains(action.request.url?.scheme?.lowercased() ?? "about")
        return (allowed ? .allow : .cancel, preferences)
    }

    private func syncNavigationState() {
        self.canGoBack = self.view.canGoBack
        self.canGoForward = self.view.canGoForward
    }

    func webView(_ view: WKWebView, didStartProvisionalNavigation _: WKNavigation!) {
        self.loading = true
        self.unreachable = false
        self.syncNavigationState()
    }

    func webView(_ view: WKWebView, didCommit _: WKNavigation!) {
        self.unreachable = false
        self.httpFallbackURL = nil
        self.address = view.url?.absoluteString ?? self.address
        self.syncNavigationState()
    }

    func webView(_ view: WKWebView, didFinish _: WKNavigation!) {
        self.loading = false
        self.unreachable = false
        self.failed = nil
        self.httpFallbackURL = nil
        self.address = view.url?.absoluteString ?? self.address
        self.syncNavigationState()
        if !self.browserMode { self.keepSignIn() }
    }

    func webView(_: WKWebView, didFail _: WKNavigation!, withError error: Error) { self.stopped(error, provisional: false) }
    func webView(_: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError error: Error) { self.stopped(error, provisional: true) }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard webView === self.view else { return }
        self.loading = false
        self.failed = nil
        self.httpFallbackURL = nil
        self.unreachable = true
        self.cancelNotice()
        // Keep the existing retry affordance. Never replay a form submission automatically.
    }

    private func stopped(_ error: Error, provisional: Bool) {
        self.loading = false
        self.syncNavigationState()
        let nsError = error as NSError
        if (error as? URLError)?.code == .cancelled { return }
        if nsError.domain == "WebKitErrorDomain", nsError.code == 102 { return }
        guard nsError.domain == NSURLErrorDomain else { return }
        if provisional, let fallback = self.httpFallbackURL {
            self.httpFallbackURL = nil
            self.entrance = fallback.absoluteString
            self.address = fallback.absoluteString
            self.loading = true
            self.view.load(URLRequest(url: fallback))
            return
        }
        NSLog("PinkieTimetable: page not opened: %@", error.localizedDescription)
        if self.quiet { return }
        if !provisional, self.view.url != nil { return }
        self.failed = (error as? URLError)?.failingURL ?? URL(string: self.entrance)
        self.unreachable = true
    }

    /// iOS drops sign-ins without an expiry when the app closes. Giving them one keeps the user signed in.
    private func keepSignIn() {
        let store = self.view.configuration.websiteDataStore.httpCookieStore
        Task {
            for cookie in await store.allCookies() where cookie.isSessionOnly {
                var properties = cookie.properties ?? [:]
                properties[.discard] = nil
                properties[.maximumAge] = nil
                properties[.expires] = Date(timeIntervalSinceNow: 365 * 86400)
                if let kept = HTTPCookie(properties: properties) { await store.setCookie(kept) }
            }
        }
    }

    /// Pages that open a second window get the same one when it carries a real web URL.
    func webView(_ view: WKWebView, createWebViewWith _: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures _: WKWindowFeatures) -> WKWebView? {
        if let scheme = action.request.url?.scheme?.lowercased(), scheme == "http" || scheme == "https" {
            view.load(action.request)
        }
        return nil
    }

    func webView(_: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame _: WKFrameInfo) async {
        _ = await self.ask(message, yes: "好", no: nil)
    }

    func webView(_: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame _: WKFrameInfo) async -> Bool {
        await self.ask(message, yes: "确定", no: "取消")
    }

    func webView(_: WKWebView, respondTo challenge: URLAuthenticationChallenge) async -> (URLSession.AuthChallengeDisposition, URLCredential?) {
        if self.browserMode { return (.performDefaultHandling, nil) }
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust, let trust = challenge.protectionSpace.serverTrust else { return (.performDefaultHandling, nil) }
        let host = challenge.protectionSpace.host
        let good = await Task.detached { [trust = Trust(trust)] in SecTrustEvaluateWithError(trust.value, nil) }.value
        if good { return (.performDefaultHandling, nil) }
        if !self.trusted.contains(host) {
            guard await self.ask("\(host) 的安全证书有问题", yes: "仍然打开", no: "不打开") else { return (.cancelAuthenticationChallenge, nil) }
            self.trusted.insert(host)
        }
        return (.useCredential, URLCredential(trust: trust))
    }

    private struct Trust: @unchecked Sendable {
        let value: SecTrust
        init(_ value: SecTrust) { self.value = value }
    }

    private func ask(_ text: String, yes: String, no: String?) async -> Bool {
        if self.quiet { return false }
        // One at a time; a second question answers the first with no.
        self.notice?.answer(false)
        return await withCheckedContinuation { reply in self.notice = Notice(text: text, yes: yes, no: no) { reply.resume(returning: $0) } }
    }
}
