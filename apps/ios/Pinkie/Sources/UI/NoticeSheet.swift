import QuickLook
import SwiftUI
import UniformTypeIdentifiers

struct NoticeSheet: View {
    let direct: PinkieDirectChat
    let todos: PhoneTodos
    let timetable: Timetable
    @Environment(\.dismiss) private var dismiss
    @State private var owner: Int?
    @State private var choosing = false
    @State private var calendar: CalendarDraft?
    @State private var documentPreview: URL?
    @State private var scopedFile: URL?
    @State private var reading = false
    @State private var paperID: String?
    @State private var allPapers = false
    private var selectedPaper: PaperEntry? {
        guard let id = self.paperID, let paper = self.direct.messages.last(where: { $0.id == id })?.computerPaper else { return nil }
        return PaperEntry(id: id, paper: paper)
    }
    @State private var source: String?
    @State private var outline: String?
    @State private var pages: [String] = []
    @State private var needle = ""
    @State private var page = 0
    @State private var question = ""
    @State private var problem: String?
    @State private var title = ""
    @State private var time = ""
    @State private var minutes = 30
    @State private var preview = false
    @State private var saved = false
    @State private var sent = false

    private var clean: String { self.title.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var review: NoticeReview? { LocalNotice.review(self.timetable, self.time) }
    private var ready: Bool { !self.clean.isEmpty && self.clean.utf16.count <= 80 && self.review != nil }
    @State private var asking = false
    @State private var searching = false
    @State private var expanded = false
    @Environment(\.accessibilityReduceMotion) private var still
    @FocusState private var typing: Bool
    private var readingPage: Bool { !self.pages.isEmpty && self.source == nil && self.outline == nil }
    private var heading: String {
        if let entry = self.selectedPaper { return entry.paper.name }
        if self.outline != nil { return "整理提纲" }
        if self.preview { return "整理成通知" }
        if self.sent { return "已提交" }
        if self.saved { return "待办" }
        if self.source != nil { return "日程" }
        return self.readingPage ? "读文件" : "打开"
    }

    private var fileTypes: [UTType] {
        [.plainText, UTType(filenameExtension: "md") ?? .text, .commaSeparatedText, .tabSeparatedText,
         .pdf, .jpeg, .png] + ["docx", "xlsx"].compactMap { UTType(filenameExtension: $0) }
    }

    private func back() {
        self.problem = nil
        if self.paperID != nil { self.paperID = nil }
        else if self.outline != nil { self.outline = nil; self.expanded = false }
        else if self.preview { self.preview = false; self.expanded = false }
        else if self.source != nil { self.source = nil }
        else if self.asking { self.asking = false }
        else if self.searching { self.searching = false; self.needle = ""; self.page = 0 }
        else { self.pages = []; self.page = 0; self.question = "" }
    }

    private var bar: some View {
        ZStack {
            Text(self.heading).font(.song(17, .semibold))
            HStack {
                if self.paperID != nil || self.preview || (!self.pages.isEmpty && !self.saved && !self.sent) {
                    Button(action: self.back) { PocketGlyph("chevron.left", 18).frame(width: 44, height: 44) }
                        .accessibilityLabel("返回")
                }
                Spacer()
                if self.readingPage {
                    Button {
                        self.searching.toggle()
                        self.needle = ""
                        self.page = 0
                        self.problem = nil
                    } label: {
                        Image(systemName: self.searching ? "xmark" : "magnifyingglass").frame(width: 44, height: 44)
                    }.accessibilityLabel(self.searching ? "收起查找" : "查找")
                } else {
                    Button { self.dismiss() } label: { PocketGlyph("xmark", 18).frame(width: 44, height: 44) }
                        .accessibilityLabel("关闭")
                }
            }
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 18) {
            if let entry = self.selectedPaper {
                ComputerPaperRow(paper: entry.paper, embedded: true) { change in
                    guard self.owner == self.todos.generation else { return "对话已切换" }
                    let problem = self.direct.sendRevision(entry, request: change)
                    if problem == nil { self.dismiss() }
                    return problem
                }.id(entry.id)
            } else if let outline = self.outline {
                self.confirmOutline(outline)
            } else if self.source != nil {
                self.details
            } else if self.readingPage {
                self.reader
            } else {
                self.choices
            }
            Problem(text: self.problem)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 4)
        .padding(.bottom, 10)
    }

    var body: some View {
        VStack(spacing: 14) {
            self.bar
            ScrollView { self.content }
                .scrollDismissesKeyboard(.interactively)
                .id(self.heading)
        }
        .animation(self.still ? nil : .easeOut(duration: 0.22), value: self.heading)
        .animation(self.still ? nil : .easeOut(duration: 0.2), value: self.asking)
        .sensoryFeedback(.selection, trigger: self.page)
        .sensoryFeedback(.success, trigger: self.saved)
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .foregroundStyle(Glass.ink)
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(Glass.Radius.paper)
        .presentationBackground { Glass.paper.overlay(alignment: .top) { AirmailEdge() } }
        .onAppear { if self.owner == nil { self.owner = self.todos.generation } }
        .sheet(item: self.$calendar) { event in
            PhoneEventEditor(draft: event) { saved in
                self.calendar = nil
                guard saved, self.owner == self.todos.generation else { return }
                self.direct.reportLocal(id: event.id, title: "日历：" + event.title, answer: "已存入日历。")
                self.dismiss()
            }.ignoresSafeArea()
        }
        .quickLookPreview(self.$documentPreview)
        .onChange(of: self.documentPreview) { _, url in
            if url == nil { self.releaseFile() }
        }
        .onDisappear { if self.documentPreview == nil { self.releaseFile() } }
        .onChange(of: self.todos.generation) {
            self.documentPreview = nil
            self.releaseFile()
            self.dismiss()
        }
        .fileImporter(isPresented: self.$choosing, allowedContentTypes: self.fileTypes) { result in
            guard case .success(let url) = result else { return }
            self.reading = true
            Task { @MainActor in
                defer { self.reading = false }
                do {
                    let result = try await Task.detached(priority: .userInitiated) { try SelectedDocument.read(url) }.value
                    guard self.owner == self.todos.generation else { return }
                    switch result {
                    case .text(let text): self.open(text)
                    case .preview:
                        self.releaseFile()
                        if url.startAccessingSecurityScopedResource() { self.scopedFile = url }
                        self.problem = nil
                        self.documentPreview = url
                    }
                } catch {
                    self.problem = (error as? PinkieProblem)?.text ?? "没能打开文件，请重新选择。"
                }
            }
        }
    }

    private func releaseFile() {
        self.scopedFile?.stopAccessingSecurityScopedResource()
        self.scopedFile = nil
    }

    private var choices: some View {
        Group {
            Button { self.choosing = true } label: {
                Text("选择文件").font(.song(16, .semibold)).frame(maxWidth: .infinity)
            }.buttonStyle(MainPill(working: self.reading)).disabled(self.reading)
            Button {
                do { self.open(try LocalNotice.decode(Data(self.direct.draft.utf8))) }
                catch { self.problem = (error as? PinkieProblem)?.text ?? "请核对输入内容。" }
            } label: {
                Text("使用输入框文字").font(.song(16, .semibold)).frame(maxWidth: .infinity)
            }.buttonStyle(QuietPill()).disabled(self.reading || self.direct.draft.isEmpty)
            Text("文本 · Word · Excel · PDF · 图片")
                .font(.song(14, .regular, relativeTo: .footnote)).foregroundStyle(Glass.inkSoft)
            self.recentPapers
        }
    }

    @ViewBuilder private var recentPapers: some View {
        let papers = PaperEntry.recent(self.direct.messages)
        if !papers.isEmpty {
            HStack {
                Text("最近文档").font(.song(16, .semibold)).foregroundStyle(Glass.inkSoft)
                Spacer()
                if papers.count > 3 {
                    Button(self.allPapers ? "收起" : "全部") { self.allPapers.toggle() }.foregroundStyle(Glass.primary)
                }
            }
            VStack(spacing: 0) {
                ForEach(papers.prefix(self.allPapers ? papers.count : 3)) { entry in
                    Button {
                        self.problem = nil
                        self.paperID = entry.id
                    } label: {
                        HStack(spacing: 10) {
                            Text(verbatim: String(entry.paper.content.prefix { !$0.isNewline }))
                                .font(.song(16, .regular)).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                            Text(entry.paper.name).font(.caption).foregroundStyle(Glass.inkSoft)
                            Image(systemName: "chevron.right").font(.caption).foregroundStyle(Glass.inkSoft)
                        }.frame(minHeight: 48).contentShape(.rect)
                    }.buttonStyle(.plain).disabled(self.reading)
                }
            }
        }
    }

    private func open(_ text: String) {
        guard self.owner == self.todos.generation else { self.dismiss(); return }
        self.pages = FileReaderText.pages(text)
        self.problem = nil
    }

    @ViewBuilder private func confirmOutline(_ text: String) -> some View {
        self.article(text, index: 0)
        if let prompt = FileReaderText.outline(text) {
            DisclosureGroup("仅本页 · 电脑与在线模型", isExpanded: self.$expanded) {
                Text(verbatim: prompt).font(.footnote).foregroundStyle(Glass.inkSoft)
            }
            .tint(Glass.accent)
            Button {
                guard !self.sent, self.owner == self.todos.generation else { return }
                self.problem = self.direct.sendOutline(text)
                if self.problem == nil {
                    self.sent = true
                    self.dismiss()
                }
            } label: {
                Text("发送给电脑").font(.song(16, .semibold)).frame(maxWidth: .infinity)
            }.buttonStyle(MainPill())
        } else {
            Text("这页含有无法发送的字符。").foregroundStyle(Glass.inkSoft)
        }
    }

    @ViewBuilder private var reader: some View {
        let query = self.needle.trimmingCharacters(in: .whitespacesAndNewlines)
        let matches = self.pages.indices.filter { query.isEmpty || self.pages[$0].localizedCaseInsensitiveContains(query) }
        if self.searching {
            Field(label: "查找", text: self.$needle)
                .onChange(of: self.needle) { self.page = 0; self.problem = nil }
        }
        if matches.indices.contains(self.page) {
            let index = matches[self.page]
            let excerpt = self.pages[index]
            self.article(excerpt, index: index)
                .simultaneousGesture(DragGesture(minimumDistance: 32).onEnded { move in
                    let x = move.translation.width
                    guard abs(x) > 56, abs(x) > abs(move.translation.height) * 1.6 else { return }
                    self.flip(x < 0 ? 1 : -1, count: matches.count)
                })
            if self.pages.count > 1 {
                HStack(spacing: 12) {
                    Button { self.flip(-1, count: matches.count) } label: {
                        PocketGlyph("chevron.left", 16).frame(width: 44, height: 44)
                    }.disabled(self.page == 0).accessibilityLabel("上一页")
                    Text("\(index + 1)  /  \(self.pages.count)").font(.footnote.monospacedDigit()).foregroundStyle(Glass.inkSoft)
                    Button { self.flip(1, count: matches.count) } label: {
                        PocketGlyph("chevron.right", 16).frame(width: 44, height: 44)
                    }.disabled(self.page + 1 >= matches.count).accessibilityLabel("下一页")
                }.frame(maxWidth: .infinity)
            }
            if self.asking {
                self.ask(excerpt)
            } else {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) {
                        self.pageActions(excerpt)
                        self.questionButton
                    }
                    VStack(spacing: 8) {
                        self.pageActions(excerpt)
                        self.questionButton
                    }
                }
            }
        } else {
            Text("没有匹配项").foregroundStyle(Glass.inkSoft)
        }
    }

    private func flip(_ delta: Int, count: Int) {
        let next = self.page + delta
        guard (0..<count).contains(next) else { return }
        self.problem = nil
        withAnimation(self.still ? nil : .easeOut(duration: 0.22)) { self.page = next }
    }

    private func pageActions(_ excerpt: String) -> some View {
        HStack(spacing: 8) {
            Button { self.reviewPage(excerpt) } label: {
                Text("日程").font(.song(16, .semibold)).frame(maxWidth: .infinity)
            }.buttonStyle(QuietPill())
            Button {
                self.expanded = false
                self.problem = nil
                self.outline = excerpt
            } label: {
                Text("提纲").font(.song(16, .semibold)).frame(maxWidth: .infinity)
            }.buttonStyle(QuietPill()).disabled(excerpt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
    }

    private var questionButton: some View {
        Button { self.asking = true } label: {
            Text("问碧琪").font(.song(16, .semibold)).frame(maxWidth: .infinity)
        }.buttonStyle(MainPill())
    }

    private func article(_ text: String, index: Int) -> some View {
        let first = text.prefix { !$0.isNewline }
        let titled = index == 0 && !first.isEmpty && first.utf16.count <= 24 && first.count < text.count
        return VStack(alignment: .leading, spacing: 14) {
            if titled { Text(verbatim: String(first)).font(.song(24, .bold, relativeTo: .title2)) }
            Text(verbatim: titled ? String(text.dropFirst(first.count + 1)) : text)
                .font(.song(16, .regular)).lineSpacing(9)
        }
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 12)
        .id(index)
        .transition(.opacity)
    }

    @ViewBuilder private func ask(_ excerpt: String) -> some View {
        HStack(spacing: 10) {
            TextField("问碧琪…", text: self.$question).focused(self.$typing).onAppear { self.typing = true }
            Button {
                guard self.owner == self.todos.generation else { self.dismiss(); return }
                let prompt = self.question.trimmingCharacters(in: .whitespacesAndNewlines)
                guard prompt.utf16.count <= 200 else { self.problem = "请精简到 200 字内"; return }
                if self.direct.askFile(excerpt: excerpt, question: prompt.isEmpty ? "总结这页的要点" : prompt) {
                    self.dismiss()
                } else {
                    self.problem = "正在阅读，请稍后再试"
                }
            } label: {
                Text(self.question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "总结本页" : "发送")
                    .font(.song(15, .semibold))
            }.buttonStyle(MainPill())
        }
        Text("本页发给在线模型 · 问答保留在聊天")
            .font(.song(13, .regular, relativeTo: .footnote)).foregroundStyle(Glass.inkSoft)
    }

    private func reviewPage(_ text: String) {
        self.source = text
        let first = String(text.prefix { !$0.isNewline }).trimmingCharacters(in: .whitespaces)
        self.title = text.contains(where: { $0.isNewline }) && first.utf16.count <= 24 ? first : ""
        self.time = LocalNotice.suggest(text)
        self.problem = nil
    }

    @ViewBuilder private var details: some View {
        if self.preview {
            self.handoff
        } else {
            if self.saved || self.sent {
                VStack(spacing: 12) {
                    PocketGlyph("checkmark", 32).foregroundStyle(Glass.good)
                    Text(self.sent ? "已请求整理" : "已加入待办").font(.song(20, .semibold))
                    Text("\(self.clean) · \(self.time)").foregroundStyle(Glass.inkSoft)
                }.padding(.vertical, 12).frame(maxWidth: .infinity)
                Button { self.dismiss() } label: { Text("完成").frame(maxWidth: .infinity) }.buttonStyle(MainPill())
            } else {
                self.schedule
            }
            if !self.sent {
                Button("在日历中打开") {
                    guard self.owner == self.todos.generation, let review else { return }
                    do {
                        self.calendar = try LocalAction().calendar(title: self.clean, review: review)
                        self.problem = nil
                    } catch {
                        self.problem = (error as? PinkieProblem)?.text ?? "请核对活动时间。"
                    }
                }.disabled(!self.ready).tint(Glass.accent)
                Button {
                    self.preview = true
                    self.problem = nil
                } label: {
                    HStack {
                        PocketGlyph("desktopcomputer", 18)
                        Text("电脑整理成文档").font(.song(15, .semibold))
                    }.frame(maxWidth: .infinity, minHeight: 44)
                }.disabled(!self.ready).tint(Glass.accent)
            }
        }
    }

    private var schedule: some View {
        VStack(alignment: .leading, spacing: 16) {
            TextField("活动名称", text: self.$title).font(.song(23, .semibold, relativeTo: .title2))
                .accessibilityLabel("活动名称")
            Divider()
            TextField("年-月-日 时:分", text: self.$time).accessibilityLabel("开始时间")
            Divider()
            Text(self.review?.check ?? "例如 2027-09-08 15:00")
                .font(.song(14, .regular)).foregroundStyle(self.review?.check == "开始时无课" ? Glass.good : Glass.inkSoft)
            Text("提前提醒").font(.song(14, .regular)).foregroundStyle(Glass.inkSoft)
            Picker("提前提醒", selection: self.$minutes) {
                ForEach([0, 10, 30, 60], id: \.self) { m in
                    Text(m == 0 ? "无" : "\(m) 分").tag(m)
                }
            }.pickerStyle(.segmented).onChange(of: self.minutes) { self.problem = nil }
            Button(action: self.save) {
                Text("加入待办").font(.song(16, .semibold)).frame(maxWidth: .infinity)
            }.buttonStyle(MainPill()).disabled(!self.ready)
        }
    }

    private var handoff: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text(self.clean).font(.song(24, .bold, relativeTo: .title2))
            Text(self.time).foregroundStyle(Glass.inkSoft)
            Divider()
            DisclosureGroup("查看发送内容", isExpanded: self.$expanded) {
                Text(verbatim: LocalNotice.brief(title: self.clean, time: self.time))
                    .font(.song(14, .regular)).foregroundStyle(Glass.inkSoft).padding(.vertical, 10)
            }.tint(Glass.accent)
            Divider()
            Button {
                guard !self.sent, self.owner == self.todos.generation else { self.dismiss(); return }
                self.problem = self.direct.sendNotice(title: self.clean, time: self.time)
                self.sent = self.problem == nil
                if self.sent { self.preview = false }
            } label: {
                Text("发送给电脑").frame(maxWidth: .infinity)
            }.buttonStyle(MainPill()).disabled(!self.ready)
        }
    }

    private func save() {
        guard self.owner == self.todos.generation else { self.dismiss(); return }
        guard !self.saved, let review else { return }
        do {
            let action = LocalAction()
            let added = try action.saveNotice(todos: self.todos, title: self.clean, review: review, minutes: self.minutes)
            self.saved = true
            self.problem = added ? nil : "已有待办，保留原提醒"
            self.direct.reportLocal(id: action.id, title: "加入待办：" + self.clean, answer: self.problem ?? "已加入待办 · " + self.time)
        } catch {
            self.problem = (error as? PinkieProblem)?.text ?? "没有保存，请稍后再试。"
        }
    }
}
