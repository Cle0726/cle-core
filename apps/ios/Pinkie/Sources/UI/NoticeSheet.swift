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

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(self.source == nil ? "常用工具" : "核对通知").font(.song(20, .bold, relativeTo: .title2))
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let source {
                        self.details(source)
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
        }
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .foregroundStyle(Glass.ink)
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(Glass.Radius.paper)
        .presentationBackground { Glass.paper.overlay(alignment: .top) { AirmailEdge() } }
        .onAppear { if self.owner == nil { self.owner = self.todos.generation } }
        .fileImporter(isPresented: self.$choosing, allowedContentTypes: [.plainText, UTType(filenameExtension: "md") ?? .text]) { result in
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
            Text("选一份通知，核对开始时间和课表。原文只在手机上读取。").font(.song(16, .regular))
            Button { self.choosing = true } label: {
                Text("选择手机文件").font(.song(16, .semibold)).frame(maxWidth: .infinity)
            }.buttonStyle(MainPill(working: self.reading)).disabled(self.reading)
            Button {
                do { self.open(try LocalNotice.decode(Data(self.direct.draft.utf8))) }
                catch { self.problem = (error as? PinkieProblem)?.text ?? "请核对输入内容。" }
            } label: {
                Text("用输入框里的通知").font(.song(16, .semibold)).frame(maxWidth: .infinity)
            }.buttonStyle(QuietPill()).disabled(self.reading || self.direct.draft.isEmpty)
            Text("支持 UTF-8 文本，最多 64 KB。图片和其他文件可从电脑对话发送。")
                .font(.song(14, .regular, relativeTo: .footnote)).foregroundStyle(Glass.inkSoft)
        }
    }

    private func open(_ text: String) {
        guard self.owner == self.todos.generation else { self.dismiss(); return }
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
            Text("只核对开始时刻。保存的待办会按现有设置同步。")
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
