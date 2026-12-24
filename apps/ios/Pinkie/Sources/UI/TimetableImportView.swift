import SwiftUI
import WebKit

struct SchoolsView: View {
    private struct Source: Hashable {
        var school: School
        var adapter: SchoolAdapter
    }

    let store: TimetableStore
    let onClose: () -> Void
    let onDone: (_ needsSetup: Bool) -> Void
    @State private var schools: [School] = []
    @State private var typed = ""
    /// A school with several systems asks which one.
    @State private var open: String?
    @State private var source: Source?
    @State private var memory = SchoolMemory()

    var body: some View {
        ZStack {
            Backdrop()
            if let source {
                SchoolSiteView(store: self.store, memory: self.memory, school: source.school, adapter: source.adapter, onBack: { self.source = nil }, onDone: self.onDone)
            } else {
                self.list
            }
        }
        .foregroundStyle(Glass.ink)
        .tint(Glass.accent)
        .task {
            let all = (try? SchoolScripts.schools()) ?? [], last = self.memory.last?.id
            // The user's own school first.
            self.schools = all.filter { $0.id == last } + all.filter { $0.id != last }
        }
    }

    private var list: some View {
        ScrollView {
            LazyVStack(spacing: 6) {
                ForEach(SchoolScripts.matching(self.schools, self.typed)) { school in
                    VStack(spacing: 0) {
                        self.row(school.name, .body) {
                            if school.adapters.count == 1 { self.source = Source(school: school, adapter: school.adapters[0]) } else { self.open = self.open == school.id ? nil : school.id }
                        }
                        if self.open == school.id {
                            ForEach(school.adapters, id: \.self) { adapter in
                                self.row(adapter.name, .subheadline) { self.source = Source(school: school, adapter: adapter) }.padding(.leading, 12).foregroundStyle(Glass.inkSoft)
                            }
                        }
                    }
                    .cell()
                }
            }
            .padding(.horizontal, 16)
        }
        .scrollDismissesKeyboard(.immediately)
        .safeAreaInset(edge: .top, spacing: 0) {
            HStack(spacing: 12) {
                RoundButton(icon: "chevron.left", label: "返回", action: self.onClose)
                Field(label: "搜学校", text: self.$typed).autocorrectionDisabled().textInputAutocapitalization(.never)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
        }
    }

    private func row(_ title: String, _ font: Font, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { Text(title).font(font).frame(maxWidth: .infinity, alignment: .leading).padding(16).contentShape(.rect) }.buttonStyle(.plain)
    }
}

/// The school's own site. The user signs in there; what they typed stays in this phone's keychain (SchoolMemory).
@MainActor
@Observable
private final class SchoolSite: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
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
    var notice: Notice?
    @ObservationIgnored let view: WKWebView
    /// Where the user went in, before the school sent them on.
    @ObservationIgnored private(set) var entrance = ""
    @ObservationIgnored var onMessage: (_ origin: String, _ message: String) -> Void = { _, _ in }
    @ObservationIgnored private var trusted: Set<String> = []

    override init() {
        self.view = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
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

    func close() {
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
        self.address = view.url?.absoluteString ?? self.address
        self.keepSignIn()
    }

    func webView(_: WKWebView, didFail _: WKNavigation!, withError error: Error) { self.stopped(error) }
    func webView(_: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError error: Error) { self.stopped(error) }

    private func stopped(_ error: Error) {
        self.loading = false
        guard (error as? URLError)?.code != .cancelled, (error as NSError).domain == NSURLErrorDomain else { return }
        self.notice = Notice(text: "网页没有打开，请检查网络和网址。", yes: "好", no: nil) { _ in }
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
        // One at a time; a second question answers the first with no.
        self.notice?.answer(false)
        return await withCheckedContinuation { reply in self.notice = Notice(text: text, yes: yes, no: no) { reply.resume(returning: $0) } }
    }
}

private struct SiteView: UIViewRepresentable {
    let site: SchoolSite
    func makeUIView(context _: Context) -> WKWebView { self.site.view }
    func updateUIView(_: WKWebView, context _: Context) {}
}

private struct SchoolSiteView: View {
    let store: TimetableStore
    let memory: SchoolMemory
    let school: School
    let adapter: SchoolAdapter
    let onBack: () -> Void
    let onDone: (Bool) -> Void
    @State private var site = SchoolSite()
    @State private var importing: TimetableImport
    @State private var keep: Bool

    init(store: TimetableStore, memory: SchoolMemory, school: School, adapter: SchoolAdapter, onBack: @escaping () -> Void, onDone: @escaping (Bool) -> Void) {
        self.store = store
        self.memory = memory
        self.school = school
        self.adapter = adapter
        self.onBack = onBack
        self.onDone = onDone
        self._keep = State(initialValue: memory.keep)
        self._importing = State(initialValue: TimetableImport(school: school.name, store: store))
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                RoundButton(icon: "chevron.left", label: "返回", action: self.onBack)
                HStack(spacing: 4) {
                    TextField("教务网址", text: self.$site.address)
                        .keyboardType(.URL).submitLabel(.go).autocorrectionDisabled().textInputAutocapitalization(.never)
                        .onSubmit { self.site.go(self.site.address) }
                        .accessibilityLabel("教务网址")
                    if !self.site.address.isEmpty {
                        Button { self.site.address = "" } label: {
                            Image(systemName: "xmark.circle.fill").foregroundStyle(Glass.inkSoft).frame(width: 24, height: 22).contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("清空网址")
                    }
                }
                .padding(.leading, 18)
                .padding(.trailing, self.site.address.isEmpty ? 18 : 12)
                .padding(.vertical, 15)
                .background(Glass.cell, in: .rect(cornerRadius: 27, style: .continuous))
                RoundButton(icon: self.site.desktop ? "iphone" : "desktopcomputer", label: self.site.desktop ? "手机版网页" : "电脑版网页") { self.site.switchPages() }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            SiteView(site: self.site).overlay(alignment: .top) { if self.site.loading { ProgressView().padding(10).glass(.circle).padding(8) } }
            VStack(alignment: .leading, spacing: 8) {
                Text(self.importing.message ?? "登录后打开课表那一页").font(.subheadline).foregroundStyle(Glass.inkSoft).lineLimit(2)
                Toggle("保持登录", isOn: self.$keep)
                    .onChange(of: self.keep) { _, keep in self.memory.keep = keep }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 9)
                    .cell()
                Button {
                    self.importing.begin()
                    if let script = try? SchoolScripts.runnable(self.adapter) { self.site.run(script) }
                } label: { Text("导入课表").frame(maxWidth: .infinity) }
                    .buttonStyle(MainPill()).disabled(self.site.loading)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
        }
        .onAppear {
            self.site.onMessage = { [importing = self.importing, visit = SchoolVisit(self.memory), weak site = self.site] origin, message in
                importing.receive(message)
                if let script = visit.receive(origin, message) { site?.run(script) }
            }
            self.importing.answer = { [site = self.site] in site.run($0) }
            self.site.listen()
            let last = self.memory.last
            let start = last?.id == self.school.id && last?.script == self.adapter.script ? last?.address ?? "" : self.adapter.url
            self.site.address = start
            self.site.go(start)
        }
        .onDisappear { self.site.close() }
        .onChange(of: self.importing.needsSetup) { _, needsSetup in
            guard let needsSetup else { return }
            self.memory.last = LastSchool(id: self.school.id, script: self.adapter.script, address: self.site.entrance)
            self.onDone(needsSetup)
        }
        .sheet(item: Binding(get: { self.importing.question }, set: { next in if next == nil, let question = self.importing.question { self.importing.dismiss(question) } })) { question in
            QuestionSheet(importing: self.importing, question: question)
        }
        .alert(self.site.notice?.text ?? "", isPresented: Binding(get: { self.site.notice != nil }, set: { _ in }), presenting: self.site.notice) { notice in
            Button(notice.yes) { self.answer(notice, true) }
            if let no = notice.no { Button(no, role: .cancel) { self.answer(notice, false) } }
        }
    }

    private func answer(_ notice: SchoolSite.Notice, _ yes: Bool) {
        self.site.notice = nil
        notice.answer(yes)
    }
}

private struct QuestionSheet: View {
    let importing: TimetableImport
    let question: ImportQuestion
    @State private var typed = ""

    var body: some View {
        PaneSheet(title: self.question.title) {
            if !self.question.text.isEmpty { ScrollView { Text(self.question.text).frame(maxWidth: .infinity, alignment: .leading) }.scrollBounceBehavior(.basedOnSize) }
            switch self.question.kind {
            case let .say(confirm):
                Button { self.importing.confirm(self.question) } label: { Text(confirm).frame(maxWidth: .infinity) }.buttonStyle(MainPill())
            case let .type(value, problem):
                Field(label: self.question.title, text: self.$typed).onAppear { self.typed = value }
                Problem(text: problem.isEmpty ? nil : problem)
                Button { self.importing.type(self.typed, for: self.question) } label: { Text("确定").frame(maxWidth: .infinity) }.buttonStyle(MainPill())
            case let .pick(items, selected):
                ScrollView {
                    VStack(spacing: 6) {
                        ForEach(items.indices, id: \.self) { index in
                            Button { self.importing.pick(index, for: self.question) } label: {
                                Text(items[index]).fontWeight(index == selected ? .semibold : .regular).frame(maxWidth: .infinity, alignment: .leading).padding(16)
                                    .background(index == selected ? Glass.mine : Glass.cell, in: .rect(cornerRadius: Glass.Radius.cell, style: .continuous))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}
