import Observation
import OpenClawChatUI
import QuickLook
import SwiftUI

func latestPhoneTask(_ shelf: PocketShelf?) -> PhoneTask? {
    guard let turn = shelf?.tasks.first else { return nil }
    return PhoneTask(
        id: turn.id,
        state: turn.state,
        stage: turn.stage,
        steps: turn.steps,
        failed: turn.failed,
        hasWork: shelf?.files.contains(where: { $0.run == turn.id }) ?? false
    )
}

/// Keeps an already-ended task from reverting to running when a stale list arrives late.
func mergePocketShelf(_ previous: PocketShelf?, incoming: PocketShelf, accepted: PhoneTask?) -> PocketShelf {
    guard let top = incoming.tasks.first,
          let accepted,
          accepted.id == top.id,
          accepted.state != "running",
          top.state == "running",
          let kept = previous?.tasks.first(where: { $0.id == top.id && $0.state == accepted.state })
    else { return incoming }
    var merged = incoming
    merged.tasks[0] = kept
    return merged
}

func deskHeadline(
    liveLabel: String?,
    takenOver: Bool,
    working: Bool,
    taskStatus: PhoneTaskStatus,
    pending: Bool,
    toolStatus: String
) -> String {
    if takenOver { return liveLabel ?? taskStatus.text ?? "电脑接管中" }
    if working, let liveLabel, !liveLabel.isEmpty { return liveLabel }
    return taskStatus.text ?? (pending ? toolStatus : "当前没有电脑操作")
}

func deskSubtitle(connected: Bool, failures: Int, hasShelf: Bool, page: Int) -> String {
    if !connected { return "电脑未连接" }
    if failures >= 3 { return hasShelf ? "暂时读不到最新进度，点刷新重试。" : "工作台暂不可用，请检查电脑版本和手机访问开关。" }
    if !hasShelf { return "正在读取电脑记录…" }
    return page == 0 ? "当前对话 · 电脑启动后最近 20 轮" : "当前对话 · 最近 60 件作品"
}

@MainActor
@Observable
final class PocketDeskTracker {
    private(set) var progress = PhoneTaskProgress(session: "")
    private(set) var shelf: PocketShelf?
    private(set) var asking = false
    private var scene = PhoneScene()
    private var active = false
    private var initialized = false
    private var wasConnected = false
    private var wasForeground = false
    private var wasPending = false
    private var inFlightGen: Int?
    private var worker: Task<Void, Never>?

    func sync(
        session: String,
        connected: Bool,
        foreground: Bool,
        pending: Bool,
        replying: Bool,
        takenOver: Bool,
        active: Bool,
        client: PocketWorkClient
    ) {
        if !self.initialized {
            self.initialized = true
            self.progress = PhoneTaskProgress(session: session)
            self.wasConnected = connected
            self.wasForeground = foreground
            self.wasPending = pending
        } else {
            if session != self.progress.session {
                self.cancelWorker(markCancelled: false)
                self.progress.open(session)
                self.shelf = nil
            }
            if !self.wasConnected && connected {
                self.cancelWorker(markCancelled: false)
                self.progress.reconnected()
            } else if self.wasConnected && !connected {
                self.cancelWorker(markCancelled: true)
            }
            if (!self.wasForeground && foreground) || (self.wasPending != pending) {
                self.progress.poke()
            }
            self.wasConnected = connected
            self.wasForeground = foreground
            self.wasPending = pending
        }
        self.scene = PhoneScene(
            pending: pending,
            replying: replying,
            takenOver: takenOver,
            foreground: foreground,
            connected: connected
        )
        self.active = active
        guard active, foreground, connected else {
            self.cancelWorker(markCancelled: true)
            return
        }
        self.schedule(client: client)
    }

    func poke(client: PocketWorkClient) {
        self.progress.poke()
        guard self.active, self.scene.foreground, self.scene.connected else { return }
        self.schedule(client: client)
    }

    func stop() {
        self.active = false
        self.cancelWorker(markCancelled: true)
    }

    private func cancelWorker(markCancelled: Bool) {
        self.worker?.cancel()
        self.worker = nil
        if let gen = self.inFlightGen {
            self.inFlightGen = nil
            self.asking = false
            if markCancelled { self.progress.cancelled(gen) }
        }
    }

    private func schedule(client: PocketWorkClient) {
        guard !self.asking else { return }
        self.worker?.cancel()
        self.worker = nil
        guard let wait = self.progress.status(self.scene).refreshAfter else { return }
        self.worker = Task { @MainActor [weak self] in
            if wait > .zero {
                try? await Task.sleep(for: wait)
            }
            guard let self, !Task.isCancelled else { return }
            await self.runOnce(client: client)
        }
    }

    private func runOnce(client: PocketWorkClient) async {
        guard !self.asking, self.active, self.scene.foreground, self.scene.connected else { return }
        guard self.progress.status(self.scene).refreshAfter != nil else { return }
        let gen = self.progress.generation
        let target = self.progress.session
        self.progress.requested()
        self.inFlightGen = gen
        self.asking = true
        do {
            let result = try await client.list(target)
            guard self.inFlightGen == gen else { return }
            self.inFlightGen = nil
            self.asking = false
            if Task.isCancelled {
                self.progress.cancelled(gen)
                return
            }
            self.progress.received(gen, latestPhoneTask(result))
            if gen == self.progress.generation {
                self.shelf = mergePocketShelf(self.shelf, incoming: result, accepted: self.progress.task)
            }
            self.schedule(client: client)
        } catch is CancellationError {
            guard self.inFlightGen == gen else { return }
            self.inFlightGen = nil
            self.asking = false
            self.progress.cancelled(gen)
        } catch {
            guard self.inFlightGen == gen else { return }
            self.inFlightGen = nil
            self.asking = false
            self.progress.failed(gen)
            self.schedule(client: client)
        }
    }
}

struct PocketDesk: View {
    let model: PinkieModel
    let chat: OpenClawChatViewModel
    let start: Int
    let onPick: (String) -> Void
    let onTake: () -> Void
    let onReturn: () -> Void
    @Environment(\.scenePhase) private var phase
    @State private var tab: Int?
    @State private var tracker = PocketDeskTracker()
    @Namespace private var selection
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var query = ""
    @State private var run: String?
    @State private var opened: PocketFile?
    private var page: Int { self.tab ?? self.start }
    private var connected: Bool { self.model.connection == .on }
    private var pending: Bool { self.chat.pendingRunCount > 0 }
    private var replying: Bool { !(self.chat.streamingAssistantText?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true) }
    private var waiting: Int { self.model.cards.waiting.count + self.model.cards.commands.count }
    private var scene: PhoneScene {
        PhoneScene(
            pending: self.pending,
            replying: self.replying,
            takenOver: self.model.live.state.control != nil,
            foreground: self.phase == .active,
            connected: self.connected
        )
    }
    private var syncKey: String {
        "\(self.chat.sessionKey)-\(self.connected)-\(self.phase == .active)-\(self.page == 2)-\(self.pending)-\(self.replying)-\(self.model.live.state.control != nil)-\(self.opened != nil)"
    }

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
            self.opened = nil
            self.run = nil
            self.query = ""
        }
        .onChange(of: self.connected) {
            if !self.connected { self.opened = nil }
        }
        .onChange(of: self.syncKey, initial: true) {
            self.tracker.sync(
                session: self.chat.sessionKey,
                connected: self.connected,
                foreground: self.phase == .active,
                pending: self.pending,
                replying: self.replying,
                takenOver: self.model.live.state.control != nil,
                active: self.page != 2 && self.opened == nil,
                client: self.model.workbench
            )
        }
        .onDisappear { self.tracker.stop() }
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

    private var status: some View {
        HStack {
            if self.connected && self.tracker.shelf == nil && self.tracker.progress.failures < 3 {
                ProgressView().controlSize(.small)
            }
            Text(deskSubtitle(connected: self.connected, failures: self.tracker.progress.failures, hasShelf: self.tracker.shelf != nil, page: self.page))
            Spacer()
            if self.connected && self.tracker.asking && self.tracker.shelf != nil {
                ProgressView().controlSize(.small).frame(width: 44, height: 44).accessibilityLabel("正在刷新")
            } else {
                Button { self.tracker.poke(client: self.model.workbench) } label: {
                    Image(systemName: "arrow.clockwise").frame(width: 44, height: 44).contentShape(Circle())
                }
                .accessibilityLabel("刷新").buttonStyle(Jelly()).disabled(!self.connected || self.tracker.asking)
            }
        }.font(.footnote).foregroundStyle(Glass.inkSoft)
    }

    private var tasks: some View {
        let live = self.model.live.state
        let taskStatus = self.tracker.progress.status(self.scene)
        let busy = (self.pending || live.working != nil || self.tracker.progress.task?.state == "running") && live.control == nil
        return VStack(spacing: 12) {
            HStack {
                VStack(alignment: .leading, spacing: 5) {
                    if busy { ProgressView().controlSize(.small) }
                    Text(
                        deskHeadline(
                            liveLabel: live.since > 0 ? live.label : nil,
                            takenOver: live.control != nil,
                            working: live.working != nil,
                            taskStatus: taskStatus,
                            pending: self.pending,
                            toolStatus: toolStatusLabel(self.chat.pendingToolCalls.last)
                        )
                    )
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
                    ForEach(self.tracker.shelf?.tasks ?? []) { turn in
                        let count = self.tracker.shelf?.files.count(where: { $0.run == turn.id }) ?? 0
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                Circle().fill(turn.state == "running" ? Glass.good : Glass.inkSoft).frame(width: 7, height: 7)
                                Text(turn.stage).font(.headline)
                                Spacer()
                                Text(Date(timeIntervalSince1970: Double(turn.since) / 1000), style: .time).font(.caption)
                            }
                            if turn.restored != true {
                                Text("工具成功 \(turn.steps) 次 · 失败 \(turn.failed) 次").font(.footnote).foregroundStyle(Glass.inkSoft)
                            }
                            if let usage = turn.taskUsage {
                                Text("本次任务用量 · \(usage.caption)").font(.footnote).foregroundStyle(Glass.inkSoft)
                            }
                            if count > 0 {
                                Button("查看本轮 \(count) 件作品 →") {
                                    self.query = ""
                                    self.run = turn.id
                                    self.tab = 1
                                }.foregroundStyle(Glass.accent)
                            }
                        }.padding(14).cell()
                    }
                    if self.tracker.shelf?.tasks.isEmpty == true { Text("本次启动后还没有执行记录").font(.footnote) }
                }
            }
        }
    }

    private var library: some View {
        let results = (self.tracker.shelf?.files ?? []).filter {
            (self.run == nil || self.run == $0.run) && (self.query.isEmpty || $0.title.localizedCaseInsensitiveContains(self.query))
        }
        return VStack(spacing: 12) {
            if self.run != nil {
                Button("仅看本轮 · 显示全部作品") { self.run = nil }.font(.subheadline)
            }
            TextField("搜索作品名或扩展名", text: self.$query).padding(.horizontal, 16).frame(height: 46).glass(.capsule)
            ScrollView {
                LazyVStack(spacing: 9) {
                    if results.isEmpty, self.tracker.shelf != nil {
                        Text(self.query.isEmpty ? "没有可显示的作品" : "没有匹配的文件").foregroundStyle(Glass.inkSoft)
                    }
                    ForEach(results, id: \.versionKey) { file in
                        Button { self.opened = file } label: {
                            HStack(spacing: 12) {
                                Image(systemName: file.kind == "image" ? "photo" : "doc").foregroundStyle(Glass.accent)
                                VStack(alignment: .leading, spacing: 5) {
                                    Text(verbatim: file.title).font(.subheadline.weight(.medium)).lineLimit(2)
                                    Text("\(file.ready ? file.bytes : file.unavailable) · 版本 \(file.v)")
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
