import SwiftUI
import WebKit

struct SchoolsView: View {
    private struct Source: Hashable {
        var school: School
        var adapter: SchoolAdapter
        var initialURL: String? = nil
    }

    let store: TimetableStore
    let watch: SchoolWatch
    let onClose: () -> Void
    let onDone: (_ needsSetup: Bool) -> Void
    @State private var schools: [School] = []
    @State private var typed = ""
    /// A school with several systems asks which one.
    @State private var open: String?
    @State private var source: Source?

    var body: some View {
        ZStack {
            Backdrop()
            if let source {
                SchoolSiteView(store: self.store, watch: self.watch, school: source.school, adapter: source.adapter, initialURL: source.initialURL, onBack: { self.source = nil }, onDone: self.onDone)
            } else {
                self.list
            }
        }
        .foregroundStyle(Glass.ink)
        .tint(Glass.accent)
        .task {
            let all = (try? SchoolScripts.schools()) ?? [], last = self.watch.memory.last?.id
            // The user's own school first.
            self.schools = all.filter { $0.id == last } + all.filter { $0.id != last }
        }
    }

    private func openBrowser(at url: String? = nil) {
        let fallback = SchoolScripts.fallbackAnySchool(in: self.schools)
        self.source = Source(school: fallback.school, adapter: fallback.adapter, initialURL: url)
    }

    private var list: some View {
        ScrollView {
            LazyVStack(spacing: 6) {
                if SchoolScripts.looksLikeURL(self.typed) {
                    Button { self.openBrowser(at: self.typed) } label: {
                        HStack(spacing: 10) {
                            Image(systemName: "globe").font(.body.weight(.medium)).foregroundStyle(Glass.accent)
                            Text("打开网址：\(self.typed.trimmingCharacters(in: .whitespacesAndNewlines))")
                                .font(.body.weight(.medium))
                                .lineLimit(1)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .padding(16)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .cell()
                } else if self.typed.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    Button { self.openBrowser() } label: {
                        HStack(spacing: 10) {
                            Image(systemName: "globe").font(.body.weight(.medium)).foregroundStyle(Glass.accent)
                            Text("浏览器登录")
                                .font(.body.weight(.medium))
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .padding(16)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .cell()
                }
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

private struct SiteView: UIViewRepresentable {
    let site: SchoolSite
    func makeUIView(context _: Context) -> WKWebView { self.site.view }
    func updateUIView(_: WKWebView, context _: Context) {}
}

struct SchoolSiteView: View {
    let store: TimetableStore
    let watch: SchoolWatch
    let school: School
    let adapter: SchoolAdapter
    var initialURL: String? = nil
    let onBack: () -> Void
    let onDone: (Bool) -> Void
    @State private var site = SchoolSite()
    @State private var importing: TimetableImport
    @State private var activeSchool: School
    @State private var activeAdapter: SchoolAdapter
    @State private var allSchools: [School] = []
    @State private var keep: Bool
    @State private var signedIn = false
    @State private var scanning = false
    @State private var trouble: String?
    @State private var statusNote: String?
    @State private var autoNavigatedURLs: Set<String> = []
    @State private var portalProbeTask: Task<Void, Never>?
    @State private var addressText = ""
    @FocusState private var editingAddress: Bool

    init(store: TimetableStore, watch: SchoolWatch, school: School, adapter: SchoolAdapter, initialURL: String? = nil, onBack: @escaping () -> Void, onDone: @escaping (Bool) -> Void) {
        self.store = store
        self.watch = watch
        self.school = school
        self.adapter = adapter
        self.initialURL = initialURL
        self.onBack = onBack
        self.onDone = onDone
        self._activeSchool = State(initialValue: school)
        self._activeAdapter = State(initialValue: adapter)
        self._keep = State(initialValue: watch.memory.keep)
        self._importing = State(initialValue: TimetableImport(school: school.name, store: store, model: watch.tableModel))
    }

    private func finishLoginInBackground() {
        self.syncMatchedSchool(for: self.site.address)
        let currentURL = self.site.address
        guard currentURL.hasPrefix("http"), !SchoolSite.isSearchEngine(currentURL) else { return }
        if self.adapter.readsByModel {
            self.site.run("window.pinkieFindSchedule?.()")
            return
        }
        self.keep = true
        self.watch.memory.keep = true
        let useDedicated = !self.activeAdapter.url.isEmpty && !self.activeAdapter.readsByModel
        let chosenSchool = useDedicated ? self.activeSchool : SchoolScripts.fallbackAnySchool(in: self.allSchools).school
        let chosenAdapter = useDedicated ? self.activeAdapter : SchoolScripts.fallbackAnySchool(in: self.allSchools).adapter
        let saved = LastSchool(
            id: chosenSchool.id,
            script: chosenAdapter.script,
            address: self.rememberedEntrance,
            page: currentURL,
            desktop: self.site.desktop,
            answers: self.importing.answers)
        self.watch.startBackgroundDiscovery(saved)
        self.onDone(false)
    }

    private func navigateAddress() {
        self.editingAddress = false
        self.portalProbeTask?.cancel()
        self.portalProbeTask = nil
        self.statusNote = nil
        let target = self.addressText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !target.isEmpty else { return }
        self.site.go(target)
        self.addressText = self.site.address
    }

    private var rememberedEntrance: String {
        if self.adapter.readsByModel {
            if !self.adapter.url.isEmpty { return self.adapter.url }
            if !self.site.entrance.isEmpty, !SchoolSite.isSearchEngine(self.site.entrance) { return self.site.entrance }
            return self.site.view.url?.absoluteString ?? ""
        }
        if !self.activeAdapter.url.isEmpty,
           !SchoolSite.isSSOLanding(self.activeAdapter.url),
           SchoolSite.isSSOLanding(self.site.address) {
            return self.activeAdapter.url
        }
        if !self.site.entrance.isEmpty, !SchoolSite.isSearchEngine(self.site.entrance) {
            return self.site.entrance
        }
        return self.site.address
    }

    private func redirectKnownPortalIfNeeded(from currentAddress: String) -> Bool {
        let target = self.activeAdapter.url.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !target.isEmpty,
              !SchoolSite.isSSOLanding(target),
              URL(string: target)?.host?.lowercased() != URL(string: currentAddress)?.host?.lowercased(),
              !self.autoNavigatedURLs.contains(target) else { return false }
        self.autoNavigatedURLs.insert(target)
        self.statusNote = "已登录，正在自动进入教务系统…"
        self.site.go(target)
        return true
    }

    private func handleNeedPortal(from currentAddress: String) {
        self.syncMatchedSchool(for: currentAddress)
        if self.redirectKnownPortalIfNeeded(from: currentAddress) { return }
        guard self.portalProbeTask == nil else { return }
        let candidates = SchoolSite.portalCandidates(for: currentAddress).filter { !self.autoNavigatedURLs.contains($0) }
        guard !candidates.isEmpty else {
            self.statusNote = "已登录，请从页面菜单打开教务系统或输入教务网址"
            return
        }
        for candidate in candidates { self.autoNavigatedURLs.insert(candidate) }
        self.statusNote = "已登录，正在自动寻找教务系统…"
        self.portalProbeTask = Task {
            let reachable = await SchoolSite.probeFirstReachablePortal(candidates)
            guard !Task.isCancelled else { return }
            self.portalProbeTask = nil
            if let reachable {
                self.statusNote = "找到教务入口，正在进入…"
                self.site.go(reachable)
            } else {
                self.statusNote = "已登录，请从页面菜单打开教务系统或输入教务网址"
            }
        }
    }

    private func syncMatchedSchool(for address: String) {
        guard !self.adapter.readsByModel, self.adapter.url.isEmpty else { return }
        if let matched = SchoolScripts.bundledAdapterIndex().match(for: address) {
            if self.activeSchool.id != matched.school.id || self.activeAdapter != matched.adapter {
                self.activeSchool = matched.school
                self.activeAdapter = matched.adapter
            }
        } else if self.activeSchool.id != self.school.id || self.activeAdapter != self.adapter {
            self.activeSchool = self.school
            self.activeAdapter = self.adapter
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                RoundButton(icon: "chevron.left", label: "返回", action: self.onBack)
                HStack(spacing: 6) {
                    TextField("搜索或输入学校网址", text: self.$addressText)
                        .focused(self.$editingAddress)
                        .keyboardType(.URL).submitLabel(.go).autocorrectionDisabled().textInputAutocapitalization(.never)
                        .onSubmit { self.navigateAddress() }
                        .accessibilityLabel("教务网址")
                    if !self.addressText.isEmpty {
                        Button { self.addressText = "" } label: {
                            PocketGlyph("xmark", 15).foregroundStyle(Glass.inkSoft).frame(width: 24, height: 24).contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("清空网址")
                        Button { self.navigateAddress() } label: {
                            Text("前往").font(.footnote.weight(.semibold)).foregroundStyle(Glass.accent)
                                .padding(.horizontal, 8).padding(.vertical, 4).contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("前往网址")
                    }
                }
                .padding(.leading, 16)
                .padding(.trailing, self.addressText.isEmpty ? 16 : 8)
                .padding(.vertical, 12)
                .background(Glass.cell, in: .rect(cornerRadius: 24, style: .continuous))
                RoundButton(icon: self.site.desktop ? "iphone" : "desktopcomputer", label: self.site.desktop ? "手机版网页" : "电脑版网页") { self.site.switchPages() }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 6)
            HStack(spacing: 10) {
                Button { self.site.goBack() } label: {
                    Image(systemName: "chevron.backward").font(.footnote.weight(.medium)).frame(width: 28, height: 26).contentShape(.rect)
                }
                .buttonStyle(.plain).disabled(!self.site.canGoBack).opacity(self.site.canGoBack ? 1 : 0.35).accessibilityLabel("后退")
                Button { self.site.goForward() } label: {
                    Image(systemName: "chevron.forward").font(.footnote.weight(.medium)).frame(width: 28, height: 26).contentShape(.rect)
                }
                .buttonStyle(.plain).disabled(!self.site.canGoForward).opacity(self.site.canGoForward ? 1 : 0.35).accessibilityLabel("前进")
                Button { self.site.stopOrReload() } label: {
                    Image(systemName: self.site.loading ? "xmark" : "arrow.clockwise").font(.footnote.weight(.medium)).frame(width: 28, height: 26).contentShape(.rect)
                }
                .buttonStyle(.plain).accessibilityLabel(self.site.loading ? "停止加载" : "刷新网页")
                Spacer(minLength: 4)
                if self.canStartReading {
                    Button { self.finishLoginInBackground() } label: {
                        Text(self.adapter.readsByModel ? "找课表" : "登录完成，找课表")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Glass.onPrimary)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 5)
                            .background(Glass.accent, in: .capsule)
                    }
                    .buttonStyle(.plain)
                    .disabled(self.site.loading)
                } else if self.activeAdapter.script != self.adapter.script {
                    Text("已匹配：\(self.activeSchool.name)").font(.caption).foregroundStyle(Glass.accent).lineLimit(1)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 4)
            if self.site.loading {
                ProgressView(value: min(1, max(0.08, self.site.progress)))
                    .tint(Glass.accent)
            }
            SiteView(site: self.site)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .clipped()
                .overlay {
                    if self.site.unreachable {
                        Glass.base
                    } else if self.site.address.isEmpty, !self.site.loading {
                        VStack(spacing: 14) {
                            Image(systemName: "globe").font(.system(size: 32, weight: .regular)).foregroundStyle(Glass.accent)
                            Text("输入学校网址，或直接搜学校名称")
                                .font(.headline)
                                .foregroundStyle(Glass.ink)
                            Button {
                                self.editingAddress = false
                                self.site.go(SchoolSite.defaultSearchHome)
                                self.addressText = self.site.address
                            } label: {
                                Text("去网页搜索学校").padding(.horizontal, 20)
                            }
                            .buttonStyle(MainPill())
                        }
                        .padding(28)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(Glass.base)
                    }
                }
                .overlay(alignment: .top) { if self.site.loading { ProgressView().padding(10).glass(.circle).padding(8) } }
            VStack(alignment: .leading, spacing: 6) {
                Text(self.line)
                    .font(.footnote)
                    .foregroundStyle(self.importing.trouble == nil && !self.site.unreachable ? Glass.inkSoft : Color.red)
                    .lineLimit(1)
                    .accessibilityIdentifier("school-import-status")
                if self.importing.reading {
                    ProgressView().frame(maxWidth: .infinity)
                    Button { self.importing.cancel("已取消") } label: { Text("取消").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
                }
                if self.importing.trouble != nil || self.site.unreachable {
                    Button { self.site.retry() } label: { Text("重试").frame(maxWidth: .infinity) }
                        .buttonStyle(MainPill()).disabled(self.site.loading)
                    if self.site.unreachable, self.site.address == self.adapter.url, let portal = self.adapter.portal, portal.hasPrefix("https://") {
                        Button("教务管理系统（师生）") { self.site.go(portal) }.buttonStyle(QuietPill())
                    }
                }
                Toggle(self.adapter.readsByModel ? "自动更新" : "保持登录", isOn: self.$keep)
                    .onChange(of: self.keep) { _, keep in self.watch.memory.keep = keep }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 6)
                    .cell()
                if self.scanning, !self.site.unreachable {
                    Button { self.scan() } label: { Text("存二维码，去微信扫").frame(maxWidth: .infinity) }
                        .buttonStyle(MainPill()).disabled(self.site.loading)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 6)
        }
        .onAppear {
            self.allSchools = (try? SchoolScripts.schools()) ?? []
            self.site.onMessage = { [visit = SchoolVisit(self.watch.memory)] origin, message in
                if self.adapter.readsByModel {
                    self.browserMessage(origin, message, visit: visit)
                    return
                }
                self.importing.receive(message)
                if let script = visit.receive(origin, message) { self.site.run(script) }
                switch pageSays(message) {
                case "form":
                    self.signedIn = false
                    self.scanning = false
                    self.statusNote = nil
                    self.site.recordSchoolEntrance(self.site.address)
                case "qr":
                    self.signedIn = false
                    self.scanning = true
                    self.statusNote = nil
                    self.site.recordSchoolEntrance(self.site.address)
                case "clear":
                    if SchoolSite.isSearchEngine(self.site.address) {
                        self.signedIn = false
                        self.scanning = false
                        self.statusNote = nil
                        return
                    }
                    self.signedIn = true
                    self.scanning = false
                    self.trouble = nil
                    self.syncMatchedSchool(for: self.site.address)
                    if !self.activeAdapter.url.isEmpty {
                        self.watch.rememberSignedInSite(LastSchool(
                            id: self.activeSchool.id,
                            script: self.activeAdapter.script,
                            address: self.rememberedEntrance,
                            page: self.site.address,
                            desktop: self.site.desktop,
                            answers: self.importing.answers))
                    }
                    if SchoolSite.isSSOLanding(self.site.address),
                       self.redirectKnownPortalIfNeeded(from: self.site.address) {
                        return
                    }
                    self.statusNote = nil
                    if self.importing.needsSetup == nil { self.read(.onlyNew) }
                case "needPortal":
                    self.handleNeedPortal(from: self.site.address)
                default: break
                }
            }
            self.importing.answer = { [site = self.site] in site.run($0) }
            self.site.listen(browser: self.adapter.readsByModel)
            let last = self.watch.memory.last
            // The model starts from the page it read; the other scripts from where the user went in.
            var start = self.initialURL ?? self.adapter.url
            if self.initialURL == nil, (!self.adapter.readsByModel || self.adapter.url.isEmpty), let last, last.id == self.school.id, last.script == self.adapter.script,
               (!self.adapter.url.isEmpty || !self.store.timetable.courses.isEmpty) {
                start = self.adapter.readsByModel && !last.page.isEmpty ? last.page : last.address
            }
            self.site.address = start
            self.addressText = start
            self.syncMatchedSchool(for: start)
            self.site.go(start)
        }
        .onChange(of: self.site.address) { _, next in
            if !self.editingAddress { self.addressText = next }
            self.syncMatchedSchool(for: next)
        }
        .onDisappear {
            self.portalProbeTask?.cancel()
            self.portalProbeTask = nil
            self.importing.cancel()
            self.site.close()
            self.site.onMessage = { _, _ in }
            self.importing.answer = { _ in }
        }
        .onChange(of: self.importing.needsSetup) { _, needsSetup in
            guard let needsSetup else { return }
            if !self.adapter.readsByModel || self.keep {
                let current = self.adapter.readsByModel ? self.site.view.url?.absoluteString ?? "" : self.site.address
                let school = LastSchool(id: self.activeSchool.id, script: self.activeAdapter.script, address: self.rememberedEntrance, page: current, desktop: self.site.desktop, answers: self.importing.answers)
                self.watch.begin(school, notices: self.importing.notices, table: self.importing.table)
            } else {
                self.watch.memory.last = nil
            }
            self.onDone(needsSetup)
        }
        .sheet(item: Binding(get: { self.importing.question }, set: { next in
            guard next == nil, let question = self.importing.question else { return }
            self.importing.dismiss(question)
            if case .review = question.kind { self.watch.dismissChange() }
        })) { question in
            QuestionSheet(importing: self.importing, question: question, onDecline: {
                self.importing.decline(question)
                // Looked at and turned down: the saved classes stay, and this page is not brought up again.
                self.watch.dismissChange()
            })
        }
        .alert(self.site.notice?.text ?? "", isPresented: Binding(get: { self.site.notice != nil }, set: { shown in if !shown { self.site.cancelNotice() } }), presenting: self.site.notice) { notice in
            Button(notice.yes) { self.answer(notice, true) }
            if let no = notice.no { Button(no, role: .cancel) { self.answer(notice, false) } }
        }
    }

    private var canStartReading: Bool {
        if self.adapter.readsByModel, self.signedIn { return false }
        guard !self.site.address.isEmpty, !SchoolSite.isSearchEngine(self.site.address), !self.site.unreachable else { return false }
        return self.importing.needsSetup == nil && !self.importing.reading && !self.scanning && self.importing.trouble == nil
    }

    private var line: String {
        if self.site.unreachable { return "网页打不开" }
        if self.importing.reading { return self.importing.message ?? "找到课表，正在读…" }
        if let trouble = self.importing.trouble { return trouble }
        // Saved, and about to leave this page: nothing left to read or to press.
        if self.importing.needsSetup != nil { return "已导入" }
        if SchoolSite.isSearchEngine(self.site.address) { return "搜索学校官网" }
        if self.site.address.isEmpty, !self.site.loading { return "学校或网址" }
        if let statusNote = self.statusNote { return statusNote }
        if self.signedIn { return self.importing.message ?? "正在找课表…" }
        return self.trouble ?? (self.scanning ? "微信扫码登录后自动导入" : "在学校页面登录")
    }

    private func scan() {
        Task {
            guard await self.site.saveCode() else {
                self.trouble = "二维码没有存成功，请截屏后用微信扫"
                return
            }
            let opened = if let wechat = URL(string: "weixin://") { await UIApplication.shared.open(wechat) } else { false }
            self.trouble = opened ? "在微信「扫一扫」里从相册选二维码" : "没有找到微信，二维码已存到相册"
        }
    }

    private func browserMessage(_ origin: String, _ message: String, visit: SchoolVisit) {
        let action = pageSays(message)
        if action == "signin" {
            if !SchoolSite.isSearchEngine(origin) { _ = visit.receive(origin, message) }
            return
        }
        guard let current = self.site.view.url, let host = current.host, !SchoolSite.isSearchEngine(current.absoluteString),
              URL(string: origin)?.host == host else { return }
        if let fill = visit.receive(origin, message) { self.site.run(fill) }
        switch action {
        case "form", "qr":
            if self.site.entrance.isEmpty { self.site.recordSchoolEntrance(current.absoluteString) }
            self.importing.cancel()
            self.signedIn = false
            self.scanning = action == "qr"
            self.statusNote = nil
        case "clear", "portal":
            if action == "portal", !self.signedIn { return }
            if self.site.entrance.isEmpty { self.site.recordSchoolEntrance(current.absoluteString) }
            self.signedIn = true
            self.scanning = false
            self.trouble = nil
            self.watch.rememberSignedInSite(LastSchool(
                id: self.activeSchool.id,
                script: self.activeAdapter.script,
                address: self.rememberedEntrance,
                page: current.absoluteString,
                desktop: self.site.desktop,
                answers: self.importing.answers))
            if self.importing.needsSetup == nil { self.read(.onlyNew) }
        default:
            if self.signedIn { self.importing.receive(message) }
        }
    }

    private func read(_ asking: TimetableImport.Asking) {
        self.syncMatchedSchool(for: self.site.address)
        self.importing.begin(asking, school: self.activeSchool.name, usesModel: self.activeAdapter.readsByModel)
        if let script = try? SchoolScripts.runnable(self.activeAdapter) { self.site.run(script) }
    }

    private func answer(_ notice: SchoolSite.Notice, _ yes: Bool) {
        self.site.notice = nil
        notice.answer(yes)
    }
}

private struct QuestionSheet: View {
    let importing: TimetableImport
    let question: ImportQuestion
    let onDecline: () -> Void
    @State private var typed = ""

    var body: some View {
        PaneSheet(title: self.question.title) {
            if !self.question.text.isEmpty, !self.isReview { ScrollView { Text(self.question.text).frame(maxWidth: .infinity, alignment: .leading) }.scrollBounceBehavior(.basedOnSize) }
            switch self.question.kind {
            case let .review(confirm):
                ScrollView {
                    VStack(spacing: 6) {
                        ForEach(Array(self.question.text.split(separator: "\n").enumerated()), id: \.offset) { _, line in
                            Text(line).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 14).padding(.vertical, 10)
                                .background(Glass.cell, in: .rect(cornerRadius: Glass.Radius.cell, style: .continuous))
                                .accessibilityIdentifier("question-review-row")
                        }
                    }
                }
                Button { self.importing.confirm(self.question) } label: { Text(confirm).frame(maxWidth: .infinity) }.buttonStyle(MainPill())
                Button(action: self.onDecline) { Text("不对，不存").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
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
                                    .background(index == selected ? Glass.picked : Glass.cell, in: .rect(cornerRadius: Glass.Radius.cell, style: .continuous))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
        }
        .presentationDetents(self.isReview ? [.large] : [.medium, .large])
    }

    private var isReview: Bool {
        if case .review = self.question.kind { return true }
        return false
    }
}
