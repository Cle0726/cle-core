import SwiftUI
import WebKit

struct SchoolsView: View {
    private struct Source: Hashable {
        var school: School
        var adapter: SchoolAdapter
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
                SchoolSiteView(store: self.store, watch: self.watch, school: source.school, adapter: source.adapter, onBack: { self.source = nil }, onDone: self.onDone)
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

private struct SiteView: UIViewRepresentable {
    let site: SchoolSite
    func makeUIView(context _: Context) -> WKWebView { self.site.view }
    func updateUIView(_: WKWebView, context _: Context) {}
}

private struct SchoolSiteView: View {
    let store: TimetableStore
    let watch: SchoolWatch
    let school: School
    let adapter: SchoolAdapter
    let onBack: () -> Void
    let onDone: (Bool) -> Void
    @State private var site = SchoolSite()
    @State private var importing: TimetableImport
    @State private var keep: Bool
    @State private var signedIn = false
    @State private var scanning = false
    @State private var trouble: String?

    init(store: TimetableStore, watch: SchoolWatch, school: School, adapter: SchoolAdapter, onBack: @escaping () -> Void, onDone: @escaping (Bool) -> Void) {
        self.store = store
        self.watch = watch
        self.school = school
        self.adapter = adapter
        self.onBack = onBack
        self.onDone = onDone
        self._keep = State(initialValue: watch.memory.keep)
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
                            PocketGlyph("xmark", 16).foregroundStyle(Glass.inkSoft).frame(width: 24, height: 22).contentShape(.rect)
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
                Text(self.line).font(.subheadline).foregroundStyle(Glass.inkSoft).lineLimit(2)
                Toggle("保持登录", isOn: self.$keep)
                    .onChange(of: self.keep) { _, keep in self.watch.memory.keep = keep }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 9)
                    .cell()
                if self.scanning {
                    Button { self.scan() } label: { Text("存二维码，去微信扫").frame(maxWidth: .infinity) }
                        .buttonStyle(MainPill()).disabled(self.site.loading)
                }
                // Pages that did not give the classes by themselves: the user opens the right one and asks again.
                if self.signedIn, !(self.importing.running && self.adapter.readsAnywhere) {
                    Button { self.read(.everything) } label: { Text("导入课表").frame(maxWidth: .infinity) }
                        .buttonStyle(MainPill()).disabled(self.site.loading)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
        }
        .onAppear {
            self.site.onMessage = { [visit = SchoolVisit(self.watch.memory)] origin, message in
                self.importing.receive(message)
                if let script = visit.receive(origin, message) { self.site.run(script) }
                switch pageSays(message) {
                case "form":
                    self.signedIn = false
                    self.scanning = false
                case "qr":
                    self.signedIn = false
                    self.scanning = true
                case "clear":
                    self.signedIn = true
                    self.scanning = false
                    self.trouble = nil
                    if self.importing.needsSetup == nil { self.read(.onlyNew) }
                default: break
                }
            }
            self.importing.answer = { [site = self.site] in site.run($0) }
            self.site.listen()
            let last = self.watch.memory.last
            let start = last?.id == self.school.id && last?.script == self.adapter.script ? last?.address ?? "" : self.adapter.url
            self.site.address = start
            self.site.go(start)
        }
        .onDisappear {
            self.site.close()
            self.site.onMessage = { _, _ in }
            self.importing.answer = { _ in }
        }
        .onChange(of: self.importing.needsSetup) { _, needsSetup in
            guard let needsSetup else { return }
            let school = LastSchool(id: self.school.id, script: self.adapter.script, address: self.site.entrance, page: self.site.address, desktop: self.site.desktop, answers: self.importing.answers)
            self.watch.begin(school, notices: self.importing.notices)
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

    private var line: String {
        if self.signedIn { return self.importing.message ?? "正在读取课表…" }
        return self.trouble ?? (self.scanning ? "微信扫码登录后自动导入" : "登录后自动导入")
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

    private func read(_ asking: TimetableImport.Asking) {
        self.importing.begin(asking)
        if let script = try? SchoolScripts.runnable(self.adapter) { self.site.run(script) }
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
                                    .background(index == selected ? Glass.picked : Glass.cell, in: .rect(cornerRadius: Glass.Radius.cell, style: .continuous))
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
