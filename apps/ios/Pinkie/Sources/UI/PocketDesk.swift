import OpenClawChatUI
import QuickLook
import SwiftUI

struct PocketDesk: View {
    let model: PinkieModel
    let chat: OpenClawChatViewModel
    let start: Int
    let onPick: (String) -> Void
    let onTake: () -> Void
    let onReturn: () -> Void
    @Environment(\.scenePhase) private var phase
    @State private var tab: Int?
    @State private var shelf: PocketShelf?
    @State private var failed = false
    @State private var refresh = 0
    @State private var refreshing = false
    @Namespace private var selection
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var query = ""
    @State private var run: String?
    @State private var opened: PocketFile?
    private var page: Int { self.tab ?? self.start }
    private var connected: Bool { self.model.connection == .on }
    private var pending: Bool { self.chat.pendingRunCount > 0 }
    private var waiting: Int { self.model.cards.waiting.count + self.model.cards.commands.count }

    var body: some View {
        PaneSheet(title: "工作台") {
            self.tabs
            if self.page == 2 {
                ClippingDesk(chat: self.chat, saved: self.model.memory.savedPlaybooks, onPick: self.onPick)
                    .task { if self.connected { await self.model.memory.refreshPlaybooks() } }
            } else {
                self.status
                if self.page == 0 { self.tasks } else { self.library }
            }
        }
        .sheet(item: self.$opened) { file in
            PocketPreview(file: file, session: self.chat.sessionKey, client: self.model.workbench)
        }
        .onChange(of: self.chat.sessionKey) {
            self.shelf = nil
            self.opened = nil
            self.run = nil
            self.query = ""
        }
        .task(id: "\(self.chat.sessionKey)-\(self.connected)-\(self.phase == .active)-\(self.page == 2)-\(self.refresh)-\(self.pending)-\(self.opened != nil)") {
            guard self.connected, self.phase == .active, self.page != 2, self.opened == nil else { return }
            await self.reload()
        }
        .onChange(of: self.connected) {
            if !self.connected { self.shelf = nil; self.opened = nil }
        }
    }

    private var tabs: some View {
        HStack(spacing: 0) {
            ForEach(0..<3, id: \.self) { index in
                let active = self.page == index
                Button {
                    self.run = nil
                    self.tab = index
                } label: {
                    Text(["任务", "作品", "摘录"][index])
                        .font(.subheadline.weight(active ? .semibold : .regular))
                        .foregroundStyle(active ? Glass.accent : Glass.inkSoft)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Capsule())
                }
                .buttonStyle(Jelly())
                .accessibilityAddTraits(active ? .isSelected : [])
                .background {
                    if active {
                        Capsule().fill(Glass.cell)
                            .shadow(color: Glass.shadow, radius: 4, y: 2)
                            .matchedGeometryEffect(id: "tab", in: self.selection)
                    }
                }
            }
        }
        .padding(3)
        .background(Glass.fill, in: Capsule())
        .animation(self.still ? nil : .spring(response: 0.31, dampingFraction: 0.8), value: self.page)
    }

    private func reload() async {
        self.refreshing = true
        defer { if !Task.isCancelled { self.refreshing = false } }
        self.failed = false
        while !Task.isCancelled {
            do {
                let result = try await self.model.workbench.list(self.chat.sessionKey)
                try Task.checkCancellation()
                self.shelf = result
                self.refreshing = false
                if !self.pending, !result.tasks.contains(where: { $0.state == "running" }) { return }
                try await Task.sleep(for: .seconds(3))
            } catch {
                if !Task.isCancelled { self.failed = true; self.shelf = nil }
                return
            }
        }
    }

    private var status: some View {
        HStack {
            if !self.connected {
                Text("电脑未连接")
            } else if self.failed {
                Text("工作台暂不可用，请检查电脑版本和手机访问开关。")
            } else if self.shelf == nil {
                ProgressView().controlSize(.small)
                Text("正在读取电脑记录…")
            } else {
                Text(self.page == 0 ? "当前对话 · 电脑启动后最近 20 轮" : "当前对话 · 最近 60 件作品")
            }
            Spacer()
            if self.connected && self.refreshing && self.shelf != nil {
                ProgressView().controlSize(.small).frame(width: 44, height: 44).accessibilityLabel("正在刷新")
            } else {
                Button { self.refresh += 1 } label: {
                    Image(systemName: "arrow.clockwise").frame(width: 44, height: 44).contentShape(Circle())
                }
                .accessibilityLabel("刷新").buttonStyle(Jelly()).disabled(!self.connected || self.refreshing)
            }
        }.font(.footnote).foregroundStyle(Glass.inkSoft)
    }

    private var tasks: some View {
        let live = self.model.live.state
        let busy = self.pending || live.working != nil
        return VStack(spacing: 12) {
            HStack {
                VStack(alignment: .leading, spacing: 5) {
                    if busy && live.control == nil { ProgressView().controlSize(.small) }
                    Text(live.since > 0 ? live.label : self.pending ? toolStatusLabel(self.chat.pendingToolCalls.last) : "当前没有电脑操作")
                        .font(.headline).lineLimit(2)
                    if self.waiting > 0 {
                        Button("回到聊天处理 \(self.waiting) 项确认", action: self.onReturn).font(.footnote)
                    }
                }
                Spacer()
                Button(live.mine ? "继续操作" : "接管电脑", action: self.onTake)
                    .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).poke()
                    .disabled(!self.connected || !live.available)
            }.padding(14).cell()
            ScrollView {
                LazyVStack(spacing: 10) {
                    ForEach(self.shelf?.tasks ?? []) { turn in
                        let count = self.shelf?.files.count(where: { $0.run == turn.id }) ?? 0
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                Circle().fill(turn.state == "running" ? Glass.good : Glass.inkSoft).frame(width: 7, height: 7)
                                Text(turn.stage).font(.headline)
                                Spacer()
                                Text(Date(timeIntervalSince1970: Double(turn.since) / 1000), style: .time).font(.caption)
                            }
                            Text("工具成功 \(turn.steps) 次 · 失败 \(turn.failed) 次").font(.footnote).foregroundStyle(Glass.inkSoft)
                            if count > 0 {
                                Button("查看本轮 \(count) 件作品 →") {
                                    self.query = ""
                                    self.run = turn.id
                                    self.tab = 1
                                }.foregroundStyle(Glass.accent)
                            }
                        }.padding(14).cell()
                    }
                    if self.shelf?.tasks.isEmpty == true { Text("本次启动后还没有执行记录").font(.footnote) }
                }
            }
        }
    }

    private var library: some View {
        let results = (self.shelf?.files ?? []).filter {
            (self.run == nil || self.run == $0.run) && (self.query.isEmpty || $0.title.localizedCaseInsensitiveContains(self.query))
        }
        return VStack(spacing: 12) {
            if self.run != nil {
                Button("仅看本轮 · 显示全部作品") { self.run = nil }.font(.subheadline)
            }
            TextField("搜索作品名或扩展名", text: self.$query).padding(.horizontal, 16).frame(height: 46).glass(.capsule)
            ScrollView {
                LazyVStack(spacing: 9) {
                    if results.isEmpty, self.shelf != nil {
                        Text(self.query.isEmpty ? "没有可显示的作品" : "没有匹配的文件").foregroundStyle(Glass.inkSoft)
                    }
                    ForEach(results) { file in
                        Button { self.opened = file } label: {
                            HStack(spacing: 12) {
                                Image(systemName: file.kind == "image" ? "photo" : "doc").foregroundStyle(Glass.accent)
                                VStack(alignment: .leading, spacing: 5) {
                                    Text(verbatim: file.title).font(.subheadline.weight(.medium)).lineLimit(2)
                                    Text(file.ready ? "\(file.bytes) · 版本 \(file.v)" : "无可用副本 · 请在电脑查看")
                                        .font(.caption).foregroundStyle(Glass.inkSoft)
                                }
                                Spacer()
                                if file.ready { Image(systemName: "chevron.right").font(.caption) }
                            }.padding(14).cell()
                        }.buttonStyle(Jelly()).disabled(!file.ready)
                    }
                }
            }.scrollDismissesKeyboard(.immediately)
        }
    }
}

private struct PocketPreview: View {
    let file: PocketFile
    let session: String
    let client: PocketWorkClient
    @State private var received = 0
    @State private var url: URL?
    @State private var preview: URL?
    @State private var saving = false
    @State private var issue = false
    @State private var retry = 0
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        PaneSheet(title: "作品") {
            Text(verbatim: self.file.title).font(.headline)
            Text("\(self.file.bytes) · 版本 \(self.file.v)").foregroundStyle(Glass.inkSoft)
            if let url {
                Button("预览文件") { self.preview = url }.buttonStyle(.borderedProminent)
                HStack(spacing: 24) {
                    Button("存储到文件", systemImage: "square.and.arrow.down") { self.saving = true }
                    ShareLink(item: url) { Label("分享", systemImage: "square.and.arrow.up") }
                }.padding(.vertical)
                .sheet(isPresented: self.$saving) { ExportCopy(url: url) }
            } else if self.issue {
                Button("无法读取文件，点按重试") { self.retry += 1 }
            } else {
                ProgressView("从电脑读取…", value: Double(self.received), total: Double(max(1, self.file.size)))
            }
            Button(self.url == nil ? "取消" : "返回作品") { self.dismiss() }
        }
        .quickLookPreview(self.$preview)
        .presentationDetents([.medium, .large])
        .task(id: self.retry) {
            self.issue = false
            self.received = 0
            do {
                let result = try await self.client.fetch(self.file, session: self.session) { amount in
                    await MainActor.run { self.received = amount }
                }
                try Task.checkCancellation()
                self.url = result
                self.preview = result
            } catch { if !Task.isCancelled { self.issue = true } }
        }
    }
}

private struct ExportCopy: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        UIDocumentPickerViewController(forExporting: [self.url], asCopy: true)
    }
    func updateUIViewController(_ controller: UIDocumentPickerViewController, context: Context) {}
}
