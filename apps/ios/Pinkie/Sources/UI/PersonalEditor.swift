import PhotosUI
import SwiftUI

/// The typographic monogram or cropped square photo on a toothed stamp, shared by the menu and profile page.
struct UserPortrait: View {
    let name: String
    let avatar: String
    let size: CGFloat
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let paper = self.scheme == .dark ? Glass.paper.mix(with: .white, by: 0.14) : Glass.paper
        let inset = self.size * 0.12
        ZStack {
            if !self.avatar.isEmpty, self.avatar.utf8.count <= 98304,
               let data = Data(base64Encoded: self.avatar), let image = UIImage(data: data),
               image.size == CGSize(width: 192, height: 192) {
                Image(uiImage: image).resizable().scaledToFill()
                    .accessibilityLabel("我的头像")
            } else {
                Text(profileMonogram(self.name))
                    .font(.cormorant(self.size * 0.56))
                    .foregroundStyle(Glass.accent)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Glass.accent.opacity(0.10))
        .clipped()
        .overlay(Rectangle().stroke(Glass.gold.opacity(0.5), lineWidth: 1))
        .padding(inset)
        .frame(width: self.size, height: self.size * 1.17)
        .stamp(paper)
    }
}

private func squareAvatar(_ data: Data) throws -> String {
    guard let jpeg = paperJPEG(data), let image = UIImage(data: jpeg), let cg = image.cgImage else {
        throw CocoaError(.fileReadCorruptFile)
    }
    let edge = min(cg.width, cg.height)
    let rect = CGRect(x: (cg.width - edge) / 2, y: (cg.height - edge) / 2, width: edge, height: edge)
    guard let crop = cg.cropping(to: rect),
          let context = CGContext(data: nil, width: 192, height: 192, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
    else { throw CocoaError(.fileReadCorruptFile) }
    context.interpolationQuality = .high
    context.draw(crop, in: CGRect(x: 0, y: 0, width: 192, height: 192))
    guard let result = context.makeImage(), let bytes = UIImage(cgImage: result).jpegData(compressionQuality: 0.86)
    else { throw CocoaError(.fileReadCorruptFile) }
    return bytes.base64EncodedString()
}

private struct StyleChoice: Identifiable {
    let id: String
    let label: String
}

private let replyStyleChoices = [
    StyleChoice(id: "auto", label: "自动"),
    StyleChoice(id: "short", label: "简洁"),
    StyleChoice(id: "steps", label: "分步"),
]

func canSaveProfile(_ draft: DesktopProfile?, current: DesktopProfile?) -> Bool {
    guard let current, let draft, draft != current else { return false }
    let clean = draft.displayName.trimmingCharacters(in: .whitespacesAndNewlines)
    return !clean.isEmpty && draft.displayName.count <= 80
}

/// Who the user is: the stamp portrait and name shared with the computer, reply style, and what the last reply used.
struct ProfileSheet: View {
    let model: PinkieModel
    let pull: PagePull
    let onConnect: @MainActor () -> Void
    let onClose: @MainActor () -> Void
    @State private var showUsage = false
    @Environment(\.accessibilityReduceMotion) private var still

    private var connected: Bool { self.model.connection == .on }
    private var hostName: String { self.model.computers?.first { $0.id == self.model.computerId }?.name ?? "当前电脑" }
    private var username: String {
        let raw = self.model.session?.username.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return raw.isEmpty ? "我的账号" : raw
    }

    var body: some View {
        ZStack {
            Glass.base.ignoresSafeArea()
            HomePaper(charm: false)
            VStack(spacing: 0) {
                LetterHeader(title: "资料", english: "Profile", pull: self.pull, onClose: self.onClose)
                ScrollView {
                    VStack(alignment: .leading, spacing: Glass.Space.l) {
                        PersonalEditor(
                            memory: self.model.memory,
                            connected: self.connected,
                            username: self.username
                        ) {
                            self.accountCard
                        }
                        .id("\(self.model.computerId ?? ""):\(self.model.session?.deviceId ?? "")")
                    }
                    .padding(.horizontal, Glass.Space.l)
                    .padding(.vertical, Glass.Space.m)
                }
                .scrollDismissesKeyboard(.interactively)
                .onScrollGeometryChange(for: CGFloat.self, of: { max(0, -($0.contentOffset.y + $0.contentInsets.top)) }) { _, over in
                    self.pull.overscrolled(over)
                }
                .onScrollPhaseChange { old, new in if old == .interacting, new != .interacting { self.pull.letGo() } }
            }
        }
        .foregroundStyle(Glass.ink)
    }

    private var accountCard: some View {
        VStack(alignment: .leading, spacing: Glass.Space.m) {
            HStack(spacing: Glass.Space.m) {
                Text("登录账号").font(.song(16)).foregroundStyle(Glass.ink)
                Text(self.username).font(.subheadline).foregroundStyle(Glass.inkSoft)
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .lineLimit(1)
            }
            if let id = self.model.session?.deviceId, !id.isEmpty {
                HStack(spacing: Glass.Space.m) {
                    Text("本机设备").font(.song(15)).foregroundStyle(Glass.inkSoft)
                    Text("#\(String(id.suffix(6)))").font(.footnote).foregroundStyle(Glass.inkSoft).monospacedDigit()
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
            StitchLine()
            if self.connected {
                Text("已连接 · " + self.hostName).font(.subheadline).foregroundStyle(Glass.inkSoft)
            } else {
                Button { self.onConnect() } label: { Text("电脑未连接 · 去连接").frame(maxWidth: .infinity) }
                    .buttonStyle(QuietPill())
            }
            if self.connected, let usage = self.model.memory.profile?.latestUsage {
                StitchLine()
                Button {
                    withAnimation(self.still ? .easeOut(duration: 0.16) : .spring(response: 0.32, dampingFraction: 0.86)) {
                        self.showUsage.toggle()
                    }
                } label: {
                    Text(self.showUsage ? "收起详情" : "上次回复用了多少 ›")
                        .font(.song(16))
                        .foregroundStyle(Glass.accent)
                        .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
                        .contentShape(.rect)
                }
                .buttonStyle(RowPress())
                if self.showUsage {
                    UsageCell(usage: usage)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Glass.Space.l)
        .letterPaper()
    }
}

struct PersonalEditor<Account: View>: View {
    let memory: PinkieMemory
    let connected: Bool
    let username: String
    @ViewBuilder let account: () -> Account
    @State private var draft: DesktopProfile?
    @State private var selection: PhotosPickerItem?
    @State private var progress = ""
    @State private var note = ""

    private var busy: Bool { !self.progress.isEmpty }
    private var current: DesktopProfile? { self.connected ? self.memory.profile : nil }
    private var record: DesktopProfile? { self.draft ?? self.current }
    private var canEdit: Bool { self.connected && !self.busy }

    var body: some View {
        let day = Calendar.current.dateComponents([.month, .day], from: Date())
        VStack(alignment: .leading, spacing: Glass.Space.l) {
            VStack(alignment: .leading, spacing: Glass.Space.s) {
                HStack(alignment: .center, spacing: Glass.Space.m) {
                    UserPortrait(name: self.record?.displayName ?? self.username, avatar: self.record?.avatar ?? "", size: 86)
                    VStack(alignment: .leading, spacing: Glass.Space.xs) {
                        Text("昵称").font(.caption).foregroundStyle(Glass.inkSoft)
                        TextField("昵称", text: self.nameBinding)
                            .font(.song(22, .bold, relativeTo: .title2))
                            .foregroundStyle(Glass.ink)
                            .tint(Glass.accent)
                            .disabled(self.record == nil || !self.canEdit)
                            .padding(.vertical, Glass.Space.xs)
                            .accessibilityLabel("昵称")
                        Rectangle().fill(Glass.gold).frame(height: 1)
                        if let record = self.record, self.connected {
                            HStack(spacing: Glass.Space.m) {
                                PhotosPicker(selection: self.$selection, matching: .images) {
                                    Text("换头像").font(.song(14, .semibold, relativeTo: .subheadline)).foregroundStyle(Glass.accent)
                                        .frame(minHeight: 36)
                                }
                                .disabled(!self.canEdit)
                                if !record.avatar.isEmpty {
                                    Button("移除") {
                                        var next = record
                                        next.avatar = ""
                                        self.draft = next
                                        self.note = ""
                                    }
                                    .font(.song(14, .semibold, relativeTo: .subheadline))
                                    .foregroundStyle(Glass.inkSoft)
                                    .disabled(!self.canEdit)
                                }
                            }
                            .padding(.top, Glass.Space.xs)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                Postmark(date: "\(day.month ?? 0)·\(day.day ?? 0)", note: "资料")
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(Glass.Space.l)
            .letterPaper()

            if let record = self.record {
                VStack(alignment: .leading, spacing: Glass.Space.s) {
                    Text("回复风格").font(.song(16, .bold)).foregroundStyle(Glass.ink)
                    HStack(spacing: Glass.Space.s) {
                        ForEach(replyStyleChoices) { choice in
                            StampChip(words: choice.label, on: record.style == choice.id, enabled: self.canEdit) {
                                var next = record
                                next.style = choice.id
                                self.draft = next
                                self.note = ""
                            }
                            .frame(maxWidth: .infinity)
                        }
                    }
                }
            }

            self.account()

            if self.busy || !self.note.isEmpty {
                HStack(spacing: Glass.Space.s) {
                    if self.busy { ProgressView().controlSize(.small) }
                    Text(self.busy ? self.progress : self.note)
                        .font(.subheadline)
                        .foregroundStyle(self.note.hasPrefix("没") || self.note.hasPrefix("未") ? Glass.danger : Glass.inkSoft)
                }
            }

            if self.connected, self.draft == nil, self.note == "没读到资料" {
                Button { Task { await self.sync(nil) } } label: { Text("重新读取").frame(maxWidth: .infinity) }
                    .buttonStyle(QuietPill())
                    .disabled(self.busy)
            }

            if self.connected, let draft = self.draft {
                HStack(spacing: Glass.Space.m) {
                    Button {
                        self.draft = nil
                        self.note = ""
                    } label: { Text("放弃更改").frame(maxWidth: .infinity) }
                        .buttonStyle(QuietPill())
                        .disabled(self.busy)
                    SealButton(
                        text: self.note == "没存上" ? "重试" : "保存",
                        label: "保存资料",
                        enabled: !self.busy && canSaveProfile(draft, current: self.current)
                    ) {
                        Task { await self.sync(draft) }
                    }
                }
            }
        }
        .task(id: self.connected) { if self.connected { await self.sync(nil) } }
        .task(id: self.selection) {
            guard let selection = self.selection, var target = self.record else { return }
            self.progress = "正在裁剪头像…"
            self.note = ""
            defer { self.progress = ""; self.selection = nil }
            do {
                guard let data = try await selection.loadTransferable(type: Data.self) else { throw CocoaError(.fileReadCorruptFile) }
                target.avatar = try await Task.detached { try squareAvatar(data) }.value
                try Task.checkCancellation()
                self.draft = target
                self.note = ""
            } catch {
                self.note = "照片无法读取，请换一张"
            }
        }
    }

    private var nameBinding: Binding<String> {
        Binding(
            get: { self.record?.displayName ?? self.username },
            set: { value in
                guard var target = self.record, value.count <= 80 else { return }
                target.displayName = value
                self.draft = target
                self.note = ""
            }
        )
    }

    private func sync(_ changes: DesktopProfile?) async {
        guard !self.busy else { return }
        self.progress = changes == nil ? "正在读取电脑资料…" : "正在保存到电脑…"
        self.note = ""
        defer { self.progress = "" }
        do {
            try await self.memory.syncProfile(changes)
            if changes != nil { self.draft = nil }
            self.note = changes == nil ? "" : "已保存到这台电脑"
        } catch is CancellationError {
        } catch {
            self.note = changes == nil ? "没读到资料" : "没存上"
        }
    }
}

extension PersonalEditor where Account == EmptyView {
    init(memory: PinkieMemory, connected: Bool, username: String) {
        self.memory = memory
        self.connected = connected
        self.username = username
        self.account = { EmptyView() }
    }
}

struct UsageCell: View {
    let usage: PhoneUsage

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let task = self.usage.taskUsage {
                Text("最近发起的手机任务").font(.song(14, .regular, relativeTo: .footnote)).foregroundStyle(Glass.inkSoft)
                Text(task.caption).font(.song(21, .semibold, relativeTo: .title3))
                if let parts = task.parts, parts.count > 1 {
                    ForEach(parts.indices, id: \.self) { index in
                        Text(parts[index].caption).font(.song(14, .regular, relativeTo: .footnote))
                    }
                }
                if let today = self.usage.today {
                    Text("今天 · " + today.caption).font(.song(14, .regular, relativeTo: .footnote))
                }
                if let week = self.usage.last7Days {
                    Text("近 7 天 · " + week.caption).font(.song(14, .regular, relativeTo: .footnote))
                }
                StitchLine()
            }
            Text("手机对话 · 上一轮").font(.song(14, .regular, relativeTo: .footnote)).foregroundStyle(Glass.inkSoft)
            Text("模型 \(self.usage.calls ?? 0) 次  ·  工具 \(self.usage.tools ?? 0) 次").font(.song(19, .semibold, relativeTo: .title3))
            if let tokenLine = formatTokenUsage(self.usage) {
                Text(tokenLine)
            }
            Text("60 秒内最多 \(self.usage.peak60s ?? 0) 次模型调用 · 报错 \(self.usage.errors ?? 0) 次")
            Text("电脑工具 \(self.usage.computer ?? 0) 次 · 命令 \(self.usage.commands ?? 0) 次 · 批量计划 \(self.usage.batchSteps ?? 0) 步")
            if let reads = self.usage.reads, reads > 0 {
                Text("状态读取 \(reads) 次，其中连续相同请求 \(self.usage.repeats ?? 0) 次")
            }
            if (self.usage.toolErrors ?? 0) + (self.usage.unconfirmed ?? 0) + (self.usage.unfinished ?? 0) > 0 {
                Text("工具报错 \(self.usage.toolErrors ?? 0) 次 · 待核实 \(self.usage.unconfirmed ?? 0) 次 · 模型缺少结束记录 \(self.usage.unfinished ?? 0) 次")
            }
            if let recent = self.usage.recent {
                StitchLine()
                Text("近 \(recent.turns ?? 0) 轮共 \(recent.calls ?? 0) 次模型调用").font(.song(16, .semibold, relativeTo: .headline))
                if let turns = recent.computerTurns, turns > 0 {
                    Text("含电脑操作的 \(turns) 轮共调用模型 \(recent.computerCalls ?? 0) 次")
                }
            }
            Text("不代表账号实际扣额").font(.footnote).foregroundStyle(Glass.inkSoft)
        }
        .font(.footnote).monospacedDigit()
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Glass.Space.m)
        .background(Glass.cell, in: RoundedRectangle(cornerRadius: Glass.Radius.paper, style: .continuous))
    }
}
