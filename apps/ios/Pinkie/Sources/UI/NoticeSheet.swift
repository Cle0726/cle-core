import SwiftUI
import UniformTypeIdentifiers

struct NoticeSheet: View {
    let direct: PinkieDirectChat
    let todos: PhoneTodos
    let timetable: Timetable
    @Environment(\.dismiss) private var dismiss
    @State private var owner: Int?
    @State private var choosing = false
    @State private var reading = false
    @State private var source: String?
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
    private var heading: String { self.source != nil ? "核对通知" : self.pages.isEmpty ? "常用工具" : "读文件" }
    private var fileTypes: [UTType] {
        [.plainText, UTType(filenameExtension: "md") ?? .text, .commaSeparatedText, .tabSeparatedText]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(self.heading).font(.song(20, .bold, relativeTo: .title2))
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let source {
                        self.details(source)
                        if !self.preview, !self.saved, !self.sent {
                            Button { self.source = nil; self.problem = nil } label: {
                                Text("返回原文").font(.song(16, .semibold)).frame(maxWidth: .infinity)
                            }.buttonStyle(QuietPill())
                        }
                    } else if !self.pages.isEmpty {
                        self.reader
                    } else {
                        self.choices
                    }
                    Problem(text: self.problem)
                    Button { self.dismiss() } label: {
                        Text(self.saved || self.sent ? "完成" : "取消").font(.song(16, .semibold)).frame(maxWidth: .infinity)
                    }.buttonStyle(QuietPill())
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .id("\(self.heading)-\(self.page)")
        }
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .foregroundStyle(Glass.ink)
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(Glass.Radius.paper)
        .presentationBackground { Glass.paper.overlay(alignment: .top) { AirmailEdge() } }
        .onAppear { if self.owner == nil { self.owner = self.todos.generation } }
        .fileImporter(isPresented: self.$choosing, allowedContentTypes: self.fileTypes) { result in
            guard case .success(let url) = result else { return }
            self.reading = true
            Task { @MainActor in
                defer { self.reading = false }
                do {
                    let text = try await Task.detached(priority: .userInitiated) { try LocalNotice.read(url) }.value
                    self.open(text)
                } catch {
                    self.problem = (error as? PinkieProblem)?.text ?? "没能打开文件，请重新选择。"
                }
            }
        }
    }

    private var choices: some View {
        Group {
            Text("在手机上查找文字、核对课表，也可以选一页问碧琪。打开文件不会自动发送。").font(.song(16, .regular))
            Button { self.choosing = true } label: {
                Text("选择手机文件").font(.song(16, .semibold)).frame(maxWidth: .infinity)
            }.buttonStyle(MainPill(working: self.reading)).disabled(self.reading)
            Button {
                do { self.open(try LocalNotice.decode(Data(self.direct.draft.utf8))) }
                catch { self.problem = (error as? PinkieProblem)?.text ?? "请核对输入内容。" }
            } label: {
                Text("用输入框里的文字").font(.song(16, .semibold)).frame(maxWidth: .infinity)
            }.buttonStyle(QuietPill()).disabled(self.reading || self.direct.draft.isEmpty)
            Text("支持 UTF-8 的 TXT、Markdown、CSV 和 TSV，最多 64 KB。表格以文字显示。")
                .font(.song(14, .regular, relativeTo: .footnote)).foregroundStyle(Glass.inkSoft)
        }
    }

    private func open(_ text: String) {
        guard self.owner == self.todos.generation else { self.dismiss(); return }
        self.pages = FileReaderText.pages(text)
        self.problem = nil
    }

    @ViewBuilder private var reader: some View {
        let query = self.needle.trimmingCharacters(in: .whitespacesAndNewlines)
        let matches = self.pages.indices.filter { query.isEmpty || self.pages[$0].localizedCaseInsensitiveContains(query) }
        Field(label: "在文件中查找", text: self.$needle)
            .onChange(of: self.needle) { self.page = 0; self.problem = nil }
        if matches.indices.contains(self.page) {
            let index = matches[self.page]
            let excerpt = self.pages[index]
            HStack {
                Button("上一页") { self.page -= 1 }.disabled(self.page == 0)
                Spacer()
                Text("第 \(index + 1) / \(self.pages.count) 页").foregroundStyle(Glass.inkSoft)
                Spacer()
                Button("下一页") { self.page += 1 }.disabled(self.page + 1 >= matches.count)
            }.font(.song(14, .regular))
            Text(verbatim: excerpt).font(.song(16, .regular)).textSelection(.enabled)
                .padding(14).frame(maxWidth: .infinity, alignment: .leading).letterPaper(airmail: true)
            Button { self.reviewPage(excerpt) } label: {
                Text("用这页核对课表和提醒").font(.song(16, .semibold)).frame(maxWidth: .infinity)
            }.buttonStyle(QuietPill())
            self.ask(excerpt)
        } else {
            Text("这份文件里没找到，换个词试试。").foregroundStyle(Glass.inkSoft)
        }
    }

    @ViewBuilder private func ask(_ excerpt: String) -> some View {
        Field(label: "想问什么？留空就总结这页", text: self.$question)
        Text("阅读和查找只在本机。点发送会把这整页和问题交给在线模型，问答保留在聊天里。")
            .font(.song(14, .regular, relativeTo: .footnote)).foregroundStyle(Glass.inkSoft)
        Button {
            guard self.owner == self.todos.generation else { self.dismiss(); return }
            let prompt = self.question.trimmingCharacters(in: .whitespacesAndNewlines)
            guard prompt.utf16.count <= 200 else { self.problem = "问题请控制在 200 字以内。"; return }
            if self.direct.askFile(excerpt: excerpt, question: prompt.isEmpty ? "总结这页的要点" : prompt) {
                self.dismiss()
            } else {
                self.problem = "没有发送，请核对文字或等当前回复结束后再试。"
            }
        } label: {
            Text("发送这一页给碧琪").font(.song(16, .semibold)).frame(maxWidth: .infinity)
        }.buttonStyle(MainPill())
    }

    private func reviewPage(_ text: String) {
        self.source = text
        let first = String(text.prefix { !$0.isNewline }).trimmingCharacters(in: .whitespaces)
        self.title = text.contains(where: { $0.isNewline }) && first.utf16.count <= 24 ? first : ""
        self.time = LocalNotice.suggest(text)
        self.problem = nil
    }

    @ViewBuilder private func details(_ text: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(String(text.prefix(500))).font(.song(14, .regular, relativeTo: .footnote)).foregroundStyle(Glass.inkSoft).lineLimit(5)
            Text(self.review?.check ?? "请填写开始时间，例如 2027-09-08 15:00").font(.song(16, .semibold))
        }.padding(14).frame(maxWidth: .infinity, alignment: .leading).letterPaper(airmail: true)
        if self.saved || self.sent || self.preview {
            Text("\(self.clean) · \(self.time)").font(.song(16, .semibold))
        } else {
            Field(label: "活动名称", text: self.$title)
            Field(label: "年-月-日 时:分（本地时间）", text: self.$time)
        }
        if self.saved {
            Text("已保存，可在「待办」中查看或修改。").font(.song(16, .regular))
        } else if !self.preview {
            Picker(selection: self.$minutes) {
                ForEach([0, 10, 30, 60], id: \.self) { m in
                    Text(m == 0 ? "不提醒" : "\(m) 分").font(.song(14, .regular)).tag(m)
                }
            } label: {
                Text("提前提醒").font(.song(14, .regular))
            }.pickerStyle(.segmented)
            Text("“明天”等按手机今天的日期推算，请核对。只检查开始时刻，待办按现有设置同步。")
                .font(.song(14, .regular, relativeTo: .footnote)).foregroundStyle(Glass.inkSoft)
            Button(action: self.save) {
                Text(self.minutes == 0 ? "确认加入待办" : "确认添加 · 提前 \(self.minutes) 分钟提醒")
                    .font(.song(16, .semibold)).frame(maxWidth: .infinity)
            }.buttonStyle(MainPill()).disabled(!self.ready)
        }
        self.handoff
    }

    @ViewBuilder private var handoff: some View {
        if self.sent {
            Text("已请求电脑整理，回到聊天看进度。").font(.song(16, .regular))
        } else if self.preview {
            Text("只发送以下内容，不附原文或课表：").font(.song(14, .regular)).foregroundStyle(Glass.inkSoft)
            Text(LocalNotice.brief(title: self.clean, time: self.time)).font(.song(16, .regular))
            Button {
                guard !self.sent, self.owner == self.todos.generation else { self.dismiss(); return }
                self.problem = self.direct.sendNotice(title: self.clean, time: self.time)
                self.sent = self.problem == nil
            } label: {
                Text("发送给电脑").font(.song(16, .semibold)).frame(maxWidth: .infinity)
            }.buttonStyle(MainPill())
            Button { self.preview = false; self.problem = nil } label: {
                Text("返回").font(.song(16, .semibold)).frame(maxWidth: .infinity)
            }.buttonStyle(QuietPill())
        } else {
            Button { self.preview = true; self.problem = nil } label: {
                Text("交给电脑整理文档…").font(.song(16, .semibold)).frame(maxWidth: .infinity)
            }.buttonStyle(QuietPill()).disabled(!self.ready)
        }
    }

    private func save() {
        guard self.owner == self.todos.generation else { self.dismiss(); return }
        guard !self.saved, let review else { return }
        do {
            let reminders = try review.reminder(self.minutes, now: TodoTime.now())
            let receipt = try self.todos.add(self.clean, due: review.due, timed: true, remind: reminders)
            self.saved = true
            self.problem = receipt.before == nil ? nil : "已有同名同时间的待办，沿用原提醒，没有重复添加。"
        } catch {
            self.problem = (error as? PinkieProblem)?.text ?? "没有保存，请稍后再试。"
        }
    }
}
