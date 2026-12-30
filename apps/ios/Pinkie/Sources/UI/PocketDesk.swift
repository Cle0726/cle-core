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

func deskTaskName(_ stage: String) -> String {
    let trimmed = stage.trimmingCharacters(in: .whitespacesAndNewlines)
    let suffix = " · 已结束"
    let clean = trimmed.hasSuffix(suffix) ? String(trimmed.dropLast(suffix.count)) : trimmed
    return clean.isEmpty ? "任务" : clean
}

func stepSummary(steps: Int, failed: Int, running: Bool) -> String {
    if failed > 0 { return "有 \(failed) 步没成" }
    if running { return "已经做了 \(steps) 步" }
    if steps > 0 { return "\(steps) 步做完" }
    return "已结束"
}

func taskTime(_ sinceMs: Int64, now: Date = Date()) -> String {
    let date = Date(timeIntervalSince1970: Double(sinceMs) / 1000)
    let cal = Calendar.current
    let clock = date.formatted(date: .omitted, time: .shortened)
    if cal.isDate(date, inSameDayAs: now) { return clock }
    if let yesterday = cal.date(byAdding: .day, value: -1, to: now), cal.isDate(date, inSameDayAs: yesterday) {
        return "昨天 " + clock
    }
    let parts = cal.dateComponents([.month, .day], from: date)
    return "\(parts.month ?? 0) 月 \(parts.day ?? 0) 日"
}

@MainActor
@Observable
final class PocketDeskTracker {
    private(set) var progress = PhoneTaskProgress(session: "")
    private(set) var shelf: PocketShelf?
    private(set) var readAt: Date?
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
                self.readAt = nil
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
                self.readAt = Date()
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
    var onConnect: (() -> Void)? = nil
    @Environment(\.scenePhase) private var phase
    @State private var tab: Int?
    @State private var tracker = PocketDeskTracker()
    @State private var query = ""
    @State private var run: String?
    @State private var opened: PocketFile?
    private var page: Int { self.tab ?? self.start }
    private var connected: Bool { self.model.connection == .on }
    private var pending: Bool { self.chat.pendingRunCount > 0 }
    private var replying: Bool { !(self.chat.streamingAssistantText?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true) }
    private var waiting: Int { self.model.cards.waiting.count + self.model.cards.commands.count }
    private var waitingTitle: String? {
        let first = self.model.cards.waiting.first?.title ?? self.model.cards.commands.first?.text
        let clean = first?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return clean.isEmpty ? nil : clean
    }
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
        VStack(alignment: .leading, spacing: 0) {
            self.tabs
                .padding(.horizontal, Glass.Space.l)
                .padding(.bottom, Glass.Space.s)
            if self.page == 2 {
                ClippingDesk(chat: self.chat, saved: self.model.memory.savedPlaybooks, onPick: self.onPick, onReturn: self.onReturn)
                    .padding(.horizontal, Glass.Space.l)
                    .task { if self.connected { await self.model.memory.refreshPlaybooks() } }
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: Glass.Space.m) {
                        if !self.connected || self.tracker.progress.failures > 0 {
                            self.problemCard
                        }
                        if self.page == 0 { self.tasks } else { self.library }
                    }
                    .padding(.horizontal, Glass.Space.l)
                    .padding(.top, Glass.Space.s)
                    .padding(.bottom, Glass.Space.xl)
                }
                .scrollDismissesKeyboard(.immediately)
            }
        }
        .foregroundStyle(Glass.ink)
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
        HStack(spacing: Glass.Space.s) {
            ForEach(0..<3, id: \.self) { index in
                StampChip(words: ["任务", "作品", "摘录"][index], on: self.page == index) {
                    self.run = nil
                    self.tab = index
                }
                .frame(maxWidth: .infinity)
            }
        }
        .padding(.vertical, Glass.Space.xs)
    }

    private var problemCard: some View {
        let turns = self.tracker.shelf?.tasks ?? []
        let active = turns.first?.state == "running" ? turns.first : nil
        return VStack(alignment: .leading, spacing: Glass.Space.m) {
            HStack(alignment: .center) {
                Text(self.connected ? "没取到记录" : "电脑未连接")
                    .font(.song(21, .bold, relativeTo: .title3))
                    .foregroundStyle(Glass.ink)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Postmark(date: "?", note: self.connected ? "重试" : "未连接")
            }
            if self.tracker.shelf != nil {
                StitchLine()
                if let readAt = self.tracker.readAt {
                    Text("上次读取 · " + taskTime(Int64(readAt.timeIntervalSince1970 * 1000)))
                        .font(.caption).foregroundStyle(Glass.inkSoft)
                }
                if self.page == 0, let top = turns.first, (!self.connected || active == nil) {
                    Text(deskTaskName(top.stage)).songLine(deskTaskName(top.stage), 16, .bold)
                    Text(stepSummary(steps: top.steps, failed: top.failed, running: top.state == "running"))
                        .font(.caption).foregroundStyle(Glass.inkSoft)
                }
            }
            if self.connected {
                Button { self.tracker.poke(client: self.model.workbench) } label: {
                    HStack(spacing: Glass.Space.s) {
                        if self.tracker.asking { ProgressView().controlSize(.small) }
                        Text("重试")
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(QuietPill())
                .disabled(self.tracker.asking)
                .accessibilityLabel("刷新")
            } else if let onConnect = self.onConnect {
                Button(action: onConnect) { Text("重新连接").frame(maxWidth: .infinity) }
                    .buttonStyle(QuietPill())
            }
        }
        .padding(20)
        .letterPaper()
    }

    @ViewBuilder private var tasks: some View {
        let live = self.model.live.state
        let turns = self.tracker.shelf?.tasks ?? []
        let active = turns.first?.state == "running" ? turns.first : nil
        let failed = self.tracker.progress.failures > 0
        let taskStatus = self.tracker.progress.status(self.scene)
        let working = self.pending || live.working != nil || active != nil || live.control != nil

        if self.connected && (working || self.waiting > 0) {
            let headline = deskHeadline(
                liveLabel: live.since > 0 ? live.label : nil,
                takenOver: live.control != nil,
                working: live.working != nil,
                taskStatus: taskStatus,
                pending: self.pending,
                toolStatus: toolStatusLabel(self.chat.pendingToolCalls.last)
            )
            let activity = (live.control == nil ? active?.stage : nil).flatMap { $0.isEmpty ? nil : $0 } ?? headline
            let title = self.waiting > 0 ? (self.waitingTitle ?? "有 \(self.waiting) 项待处理") : activity
            VStack(alignment: .leading, spacing: Glass.Space.s) {
                Text(self.waiting > 0 ? "等你确认" : "正在做")
                    .font(.song(14, .semibold, relativeTo: .footnote))
                    .tracking(2)
                    .foregroundStyle(Glass.accent)
                Text(title)
                    .songLine(title, 24, .bold, relativeTo: .title2)
                    .lineLimit(2)
                if let active {
                    Text(taskTime(active.since) + " 开始 · " + stepSummary(steps: active.steps, failed: active.failed, running: true))
                        .font(.caption).foregroundStyle(Glass.inkSoft)
                    if let usage = active.taskUsage {
                        Text("本次任务用量 · " + usage.caption)
                            .font(.caption).foregroundStyle(Glass.inkSoft)
                    }
                }
                WorkThread()
                if self.waiting > 0 {
                    Button("返回处理 \(self.waiting) 项确认", action: self.onReturn)
                        .font(.song(14, .semibold, relativeTo: .subheadline))
                        .foregroundStyle(Glass.accent)
                }
                if live.available { Spacer().frame(height: Glass.Space.xl) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(20)
            .letterPaper(airmail: true)
            .overlay(alignment: .bottomTrailing) {
                if live.available {
                    SealButton(
                        text: live.mine ? "继续" : "接管",
                        label: live.mine ? "继续操作" : "接管电脑",
                        action: self.onTake
                    )
                    .offset(x: -Glass.Space.l, y: Glass.Space.xl)
                }
            }
            .padding(.bottom, live.available ? Glass.Space.xl : 0)
        } else if self.connected && !failed && self.tracker.shelf == nil {
            PageSkeleton()
        } else if self.connected && !failed && self.tracker.shelf != nil && turns.isEmpty {
            DeskEmpty(onReturn: self.onReturn)
        }

        let past = (!self.connected || active != nil || failed) ? Array(turns.dropFirst()) : turns
        if !past.isEmpty {
            RuleHead(text: self.connected ? "做过的" : "任务")
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(past.enumerated()), id: \.element.id) { index, turn in
                    if index > 0 { StitchLine() }
                    let count = self.tracker.shelf?.files.count(where: { $0.run == turn.id }) ?? 0
                    let name = deskTaskName(turn.stage)
                    VStack(alignment: .leading, spacing: Glass.Space.xs) {
                        HStack(alignment: .firstTextBaseline, spacing: Glass.Space.s) {
                            Text(name).songLine(name, 16, .bold, relativeTo: .headline).lineLimit(2)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            Text(taskTime(turn.since)).font(.caption).foregroundStyle(Glass.inkSoft).monospacedDigit()
                        }
                        HStack(alignment: .center) {
                            let steps = turn.restored == true ? "" : stepSummary(steps: turn.steps, failed: turn.failed, running: turn.state == "running")
                            Text(steps)
                                .font(.caption)
                                .foregroundStyle(turn.failed > 0 ? Glass.danger : Glass.inkSoft)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            if count > 0 {
                                Button("\(count) 件作品 ›") {
                                    self.query = ""
                                    self.run = turn.id
                                    self.tab = 1
                                }
                                .font(.song(14, .semibold, relativeTo: .footnote))
                                .foregroundStyle(Glass.accent)
                            }
                        }
                        if let usage = turn.taskUsage {
                            Text("本次任务用量 · " + usage.caption)
                                .font(.caption).foregroundStyle(Glass.inkSoft)
                        }
                    }
                    .padding(.vertical, Glass.Space.m)
                }
            }
            .padding(.horizontal, Glass.Space.l)
            .letterPaper()
        }

        if self.connected && !working && self.waiting == 0 && live.available && !turns.isEmpty {
            Button(action: self.onTake) { Text("接管电脑").frame(maxWidth: .infinity) }
                .buttonStyle(QuietPill())
        }
    }

    @ViewBuilder private var library: some View {
        let trimmed = self.query.trimmingCharacters(in: .whitespacesAndNewlines)
        let results = (self.tracker.shelf?.files ?? []).filter {
            (self.run == nil || self.run == $0.run) && (trimmed.isEmpty || $0.title.localizedCaseInsensitiveContains(trimmed))
        }
        let failed = self.tracker.progress.failures > 0

        if self.run != nil {
            Button("仅看本轮 · 显示全部作品") { self.run = nil }
                .font(.song(14, .semibold, relativeTo: .subheadline))
                .foregroundStyle(Glass.accent)
        }
        SearchLine(text: self.$query, hint: "搜索作品名或扩展名", label: "搜索作品")

        if self.connected && !failed && self.tracker.shelf == nil {
            PageSkeleton()
        } else if results.isEmpty && self.tracker.shelf != nil && self.connected && !failed {
            if trimmed.isEmpty {
                EmptyLetter(kind: "作品", title: "还没有作品", icon: "folder") {
                    SealButton(text: "去做", label: "去说一件事", action: self.onReturn)
                }
            } else {
                DeskBlank(title: "没有匹配的文件", icon: "folder")
            }
        }

        ForEach(results, id: \.versionKey) { file in
            Button { self.opened = file } label: {
                HStack(spacing: Glass.Space.s) {
                    VStack(alignment: .leading, spacing: Glass.Space.xs) {
                        Text(verbatim: file.title)
                            .songLine(file.title, 16, .bold, relativeTo: .subheadline)
                            .foregroundStyle(file.ready ? Glass.ink : Glass.inkSoft)
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)
                        Text("\(file.ready ? file.bytes : file.unavailable) · 版本 \(file.v)")
                            .font(.caption)
                            .foregroundStyle(Glass.inkSoft)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if file.ready {
                        PocketGlyph(file.kind == "image" ? "photo" : "doc", 18)
                            .foregroundStyle(Glass.gold)
                    }
                }
                .padding(.leading, 36)
                .padding(.trailing, Glass.Space.l)
                .padding(.vertical, Glass.Space.m)
                .parcelTag()
                .contentShape(.rect)
            }
            .buttonStyle(Jelly(down: 0.965))
            .disabled(!self.connected || !file.ready)
        }
    }
}

private struct WorkThread: View {
    @State private var sewn: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        Canvas { context, size in
            var thread = Path()
            thread.move(to: CGPoint(x: 0, y: size.height / 2))
            thread.addCurve(
                to: CGPoint(x: size.width * 0.67, y: size.height / 2),
                control1: CGPoint(x: size.width * 0.28, y: size.height * 1.5),
                control2: CGPoint(x: size.width * 0.39, y: -size.height / 2)
            )
            thread.addQuadCurve(
                to: CGPoint(x: size.width, y: size.height / 2),
                control: CGPoint(x: size.width * 0.88, y: size.height)
            )
            let reach = self.still ? 1 : self.sewn
            context.clip(to: Path(CGRect(x: 0, y: 0, width: size.width * reach, height: size.height)))
            context.stroke(thread, with: .color(Glass.accent), style: StrokeStyle(lineWidth: 1.5, dash: [7, 5]))
        }
        .frame(height: 22)
        .onAppear { withAnimation(.easeInOut(duration: 0.7)) { self.sewn = 1 } }
        .accessibilityHidden(true)
    }
}

struct DeskBlank: View {
    let title: String
    let icon: String

    var body: some View {
        VStack(spacing: Glass.Space.m) {
            PocketGlyph(self.icon, 26)
                .foregroundStyle(Glass.gold)
                .frame(width: 54, height: 54)
                .stamp(Glass.paper)
                .accessibilityHidden(true)
            Text(self.title).font(.song(16)).foregroundStyle(Glass.ink)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, Glass.Space.xl)
        .padding(.horizontal, Glass.Space.l)
        .letterPaper()
    }
}

private struct DeskEmpty: View {
    let onReturn: () -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Glass.Radius.paper, style: .continuous)
        VStack(spacing: Glass.Space.xl) {
            Canvas { context, size in
                let gold = GraphicsContext.Shading.color(Glass.gold)
                context.stroke(Path(CGRect(origin: .zero, size: size)), with: gold, lineWidth: 1.5)
                let flap = CGPoint(x: size.width / 2, y: size.height * 0.62)
                var fold = Path()
                fold.move(to: .zero)
                fold.addLine(to: flap)
                fold.addLine(to: CGPoint(x: size.width, y: 0))
                context.stroke(fold, with: gold, lineWidth: 1.5)
            }
            .frame(width: 94, height: 56)
            .accessibilityHidden(true)
            Text("这次开机还没有记录").font(.song(18, .bold, relativeTo: .headline)).foregroundStyle(Glass.ink)
            Button(action: self.onReturn) { Text("去说一件事").frame(maxWidth: 220) }
                .buttonStyle(QuietPill())
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 52)
        .padding(.horizontal, Glass.Space.l)
        .background(Glass.paper.opacity(0.62), in: shape)
        .overlay(shape.stroke(Glass.gold.opacity(0.55), style: StrokeStyle(lineWidth: 1, dash: [4, 4])))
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
        VStack(alignment: .leading, spacing: Glass.Space.l) {
            Text("作品").font(.song(20, .bold, relativeTo: .title2)).foregroundStyle(Glass.ink)
            VStack(alignment: .leading, spacing: Glass.Space.xs) {
                Text(verbatim: self.file.title).songLine(self.file.title, 18, .bold, relativeTo: .headline)
                Text("\(self.file.bytes) · 版本 \(self.file.v)").font(.footnote).foregroundStyle(Glass.inkSoft)
            }
            StitchLine()
            if let url {
                Button { self.preview = url } label: { Text("预览文件").frame(maxWidth: .infinity) }
                    .buttonStyle(MainPill())
                HStack(spacing: Glass.Space.m) {
                    Button { self.saving = true } label: {
                        Label("存储到文件", systemImage: "square.and.arrow.down").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(QuietPill())
                    ShareLink(item: url) {
                        Label("分享", systemImage: "square.and.arrow.up").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(QuietPill())
                }
                .sheet(isPresented: self.$saving) { ExportCopy(url: url) }
            } else if self.issue {
                Button { self.retry += 1 } label: { Text("无法读取文件，点按重试").frame(maxWidth: .infinity) }
                    .buttonStyle(QuietPill())
            } else {
                ProgressView("从电脑读取…", value: Double(self.received), total: Double(max(1, self.file.size)))
                    .tint(Glass.accent)
            }
            Spacer(minLength: 0)
            Button { self.dismiss() } label: { Text(self.url == nil ? "取消" : "返回作品").frame(maxWidth: .infinity) }
                .buttonStyle(QuietPill())
        }
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .foregroundStyle(Glass.ink)
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(Glass.Radius.paper)
        .presentationBackground { Glass.paper.overlay(alignment: .top) { AirmailEdge() } }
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
