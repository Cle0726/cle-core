import PhotosUI
import SwiftUI

struct UserPortrait: View {
    let name: String
    let avatar: String
    let size: CGFloat

    var body: some View {
        Group {
            if !self.avatar.isEmpty, self.avatar.utf8.count <= 98304,
               let data = Data(base64Encoded: self.avatar), let image = UIImage(data: data),
               image.size == CGSize(width: 192, height: 192) {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                Text(profileMonogram(self.name))
                    .font(.system(size: self.size * 0.52, weight: .medium, design: .serif).italic())
                    .foregroundStyle(Glass.accent)
            }
        }
        .frame(width: self.size, height: self.size)
        .background(Glass.picked, in: .circle)
        .clipShape(Circle())
        .overlay(Circle().stroke(Glass.accent.opacity(0.22)))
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

struct PersonalEditor: View {
    let memory: PinkieMemory
    let connected: Bool
    let username: String
    @State private var draft: DesktopProfile?
    @State private var selection: PhotosPickerItem?
    @State private var progress = ""
    @State private var note = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("登录账号 · " + self.username).font(.footnote).foregroundStyle(Glass.inkSoft)
            if !self.connected {
                Text("连接电脑后可更换头像和昵称")
            } else {
                if let record = self.draft ?? self.memory.profile {
                    self.fields(record)
                }
                if !self.progress.isEmpty {
                    ProgressView(self.progress).controlSize(.small)
                } else if !self.note.isEmpty {
                    Text(self.note).font(.footnote)
                }
                HStack {
                    Button(self.draft == nil ? "重新读取" : "放弃更改") {
                        if self.draft == nil { Task { await self.sync(nil) } }
                        else { self.draft = nil; self.note = "" }
                    }.buttonStyle(QuietPill())
                    if let draft = self.draft {
                        Button("保存资料") { Task { await self.sync(draft) } }
                            .buttonStyle(MainPill())
                            .disabled(draft.displayName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || draft == self.memory.profile)
                    }
                }
            }
        }
        .disabled(!self.progress.isEmpty)
        .frame(maxWidth: .infinity, alignment: .leading).padding(16).cell()
        .task { if self.connected { await self.sync(nil) } }
        .task(id: self.selection) {
            guard let selection = self.selection, var record = self.draft ?? self.memory.profile else { return }
            self.progress = "正在裁剪头像…"
            defer { self.progress = ""; self.selection = nil }
            do {
                guard let data = try await selection.loadTransferable(type: Data.self) else { throw CocoaError(.fileReadCorruptFile) }
                record.avatar = try await Task.detached { try squareAvatar(data) }.value
                try Task.checkCancellation()
                self.draft = record
                self.note = ""
            } catch { self.note = "照片无法读取，请换一张" }
        }
    }

    @ViewBuilder private func fields(_ record: DesktopProfile) -> some View {
        HStack(spacing: 14) {
            UserPortrait(name: record.displayName, avatar: record.avatar, size: 64)
            PhotosPicker(selection: self.$selection, matching: .images) {
                Text("更换头像")
            }.buttonStyle(QuietPill())
            if !record.avatar.isEmpty {
                Button("移除") {
                    var next = record
                    next.avatar = ""
                    self.draft = next
                    self.note = ""
                }.foregroundStyle(Glass.accent)
            }
        }
        Field(label: "昵称", text: self.binding(record, \.displayName))
        Text("手机对话 · 回复风格").font(.subheadline)
        Picker("回复风格", selection: self.binding(record, \.style)) {
            Text("自动").tag("auto")
            Text("简洁").tag("short")
            Text("分步").tag("steps")
        }.pickerStyle(.segmented)
        Text("与当前电脑共用资料，不改变登录账号。").font(.caption).foregroundStyle(Glass.inkSoft)
    }

    private func binding(_ record: DesktopProfile, _ key: WritableKeyPath<DesktopProfile, String>) -> Binding<String> {
        Binding(get: { (self.draft ?? record)[keyPath: key] }, set: { value in
            var next = self.draft ?? record
            next[keyPath: key] = value
            self.draft = next
            self.note = ""
        })
    }

    private func sync(_ changes: DesktopProfile?) async {
        guard self.progress.isEmpty else { return }
        self.progress = changes == nil ? "正在读取电脑资料…" : "正在保存到电脑…"
        self.note = ""
        defer { self.progress = "" }
        do {
            try await self.memory.syncProfile(changes)
            self.draft = nil
            self.note = changes == nil ? "" : "已保存到这台电脑"
        } catch is CancellationError {
        } catch {
            self.note = changes == nil ? "无法读取，请检查连接或升级电脑端" : "未确认保存，请重新读取后核对"
        }
    }
}

private enum UsageType {
    static let label = Font.custom("Songti SC", size: 14, relativeTo: .footnote)
    static let amount = Font.custom("Songti SC", size: 21, relativeTo: .title3).weight(.semibold)
}

struct UsageCell: View {
    let usage: PhoneUsage

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let task = self.usage.taskUsage {
                Text("最近发起的手机任务").font(UsageType.label).foregroundStyle(Glass.inkSoft)
                Text(task.caption).font(UsageType.amount)
                if let parts = task.parts, parts.count > 1 {
                    ForEach(parts.indices, id: \.self) { index in
                        Text(parts[index].caption).font(UsageType.label)
                    }
                }
                if let today = self.usage.today {
                    Text("今天 · " + today.caption).font(UsageType.label)
                }
                if let week = self.usage.last7Days {
                    Text("近 7 天 · " + week.caption).font(UsageType.label)
                }
                Text("按电脑本地日期统计，含手机任务派给电脑的用量。下方单轮数据不再相加。").font(UsageType.label)
                Divider()
            }
            Text("手机对话 · 上一轮").font(UsageType.label).foregroundStyle(Glass.inkSoft)
            Text("模型 \(self.usage.calls ?? 0) 次  ·  工具 \(self.usage.tools ?? 0) 次").font(.title3.weight(.medium))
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
                Divider()
                Text("近 \(recent.turns ?? 0) 轮共 \(recent.calls ?? 0) 次模型调用").font(.headline)
                if let turns = recent.computerTurns, turns > 0 {
                    Text("含电脑操作的 \(turns) 轮共调用模型 \(recent.computerCalls ?? 0) 次")
                }
            }
            Text("不含画面刷新。模型用量不代表账号实际扣额。").font(UsageType.label).foregroundStyle(Glass.inkSoft)
        }
        .font(.footnote).monospacedDigit()
        .frame(maxWidth: .infinity, alignment: .leading).padding(16).cell()
    }
}
