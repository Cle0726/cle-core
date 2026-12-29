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
    /// The page did not come: no network, or nobody at that address.
    private(set) var unreachable = false
    @ObservationIgnored private var failed: URL?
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
        // By default iOS halts the scripts of a page that is in no window, and a look by itself would never end.
        setup.preferences.inactiveSchedulingPolicy = .none
        self.view = WKWebView(frame: .zero, configuration: setup)
        super.init()
        self.view.navigationDelegate = self
        self.view.uiDelegate = self
        self.view.allowsBackForwardNavigationGestures = true
    }

    /// The page keeps its message handler, and with it this object, alive until `close`.
    func listen() {
        let pages = self.view.configuration.userContentController
        pages.add(self, name: "pinkieTimetable")
        if let script = try? SchoolScripts.signIn() { pages.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true)) }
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
        self.notice?.answer(false)
        self.notice = nil
        self.view.stopLoading()
        self.view.configuration.userContentController.removeScriptMessageHandler(forName: "pinkieTimetable")
    }

    func go(_ typed: String) {
        let wanted = typed.trimmingCharacters(in: .whitespaces)
        guard !wanted.isEmpty, let url = URL(string: wanted.hasPrefix("http://") || wanted.hasPrefix("https://") ? wanted : "https://\(wanted)") else { return }
        self.entrance = url.absoluteString
        self.view.load(URLRequest(url: url))
    }

    /// The page that did not come, again; a failed first load leaves nothing to reload.
    func retry() {
        if let failed { self.view.load(URLRequest(url: failed)) } else { self.view.reload() }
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

    func webView(_ view: WKWebView, didStartProvisionalNavigation _: WKNavigation!) { self.loading = true }

    func webView(_ view: WKWebView, didCommit _: WKNavigation!) { self.address = view.url?.absoluteString ?? self.address }

    func webView(_ view: WKWebView, didFinish _: WKNavigation!) {
        self.loading = false
        self.unreachable = false
        self.failed = nil
        self.address = view.url?.absoluteString ?? self.address
        self.keepSignIn()
    }

    func webView(_: WKWebView, didFail _: WKNavigation!, withError error: Error) { self.stopped(error) }
    func webView(_: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError error: Error) { self.stopped(error) }

    private func stopped(_ error: Error) {
        self.loading = false
        guard (error as? URLError)?.code != .cancelled, (error as NSError).domain == NSURLErrorDomain else { return }
        NSLog("PinkieTimetable: page not opened: %@", error.localizedDescription)
        if self.quiet { return }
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

    /// Pages that open a second window get the same one.
    func webView(_ view: WKWebView, createWebViewWith _: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures _: WKWindowFeatures) -> WKWebView? {
        view.load(action.request)
        return nil
    }

    func webView(_: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame _: WKFrameInfo) async {
        _ = await self.ask(message, yes: "好", no: nil)
    }

    func webView(_: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame _: WKFrameInfo) async -> Bool {
        await self.ask(message, yes: "确定", no: "取消")
    }

    func webView(_: WKWebView, respondTo challenge: URLAuthenticationChallenge) async -> (URLSession.AuthChallengeDisposition, URLCredential?) {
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
