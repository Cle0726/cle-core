import Foundation
import OpenClawChatUI
import SwiftUI

struct ChatClip: Identifiable {
    let id: UUID
    let mine: Bool
    let text: String
    let attachment: Bool
    var author: String { self.mine ? "我" : "Pinkie" }

    init?(_ message: OpenClawChatMessage) {
        let role = message.role.lowercased()
        guard role == "user" || role == "assistant", !isInternal(message) else { return nil }
        let files = sentFiles(message)
        let line = caption(words(message), with: files)
        let count = message.content.count(where: { $0.type == "image" })
        let parts = [role == "user" ? (automaticNote(line) ?? line) : line] + files + (count > 0 ? ["图片 × \(count)"] : [])
        let value = parts.filter { !$0.isEmpty }.joined(separator: "\n")
        guard !value.isEmpty else { return nil }
        self.text = value
        self.id = message.id
        self.mine = role == "user"
        self.attachment = count > 0 || !files.isEmpty
    }

    func matches(_ filter: ClipFilter, _ query: String) -> Bool {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard needle.isEmpty || self.text.localizedCaseInsensitiveContains(needle) else { return false }
        switch filter {
        case .all: return true
        case .replies: return !self.mine
        case .files: return self.attachment
        case .saved: return false
        }
    }

    static func export(_ clips: [ChatClip], selected: Set<UUID>) -> String {
        clips.filter { selected.contains($0.id) }.map { "\($0.author)：\n\($0.text)" }.joined(separator: "\n\n")
    }
}

enum ClipFilter: String, CaseIterable {
    case all = "全部", replies = "回复", files = "附件", saved = "流程"
}

/// A snapshot of this session only. Search and export never send messages to the model.
struct ClippingDesk: View {
    let chat: OpenClawChatViewModel
    let saved: [PhonePlaybook]
    let onPick: (String) -> Void
    @State private var clips: [ChatClip] = []
    @State private var filter = ClipFilter.all
    @State private var query = ""
    @State private var selected = Set<UUID>()
    @State private var copied = false

    var body: some View {
        VStack(spacing: 12) {
            Picker("筛选", selection: self.$filter) {
                ForEach(ClipFilter.allCases, id: \.self) { mode in
                    if mode != .saved || !self.saved.isEmpty { Text(mode.rawValue).tag(mode) }
                }
            }.pickerStyle(.segmented)
            if self.filter == .saved {
                ScrollView {
                    Text("自己保存的流程 · 点按放入草稿").font(.caption).foregroundStyle(Glass.inkSoft)
                    ForEach(self.saved) { flow in
                        Button { self.onPick(flow.draft) } label: {
                            Label(flow.title, image: "Pocket-sparkles")
                                .frame(maxWidth: .infinity, alignment: .leading).padding(14).cell()
                        }.buttonStyle(Jelly())
                    }
                }
            } else {
                self.results
            }
        }
        .task { self.clips = self.chat.messages.compactMap { ChatClip($0) } }
        .onChange(of: self.selected) { self.copied = false }
        .onChange(of: self.saved.isEmpty) { if self.saved.isEmpty { self.filter = .all } }
    }

    private var results: some View {
        let matches = self.clips.reversed().filter { $0.matches(self.filter, self.query) }
        return VStack(spacing: 10) {
            HStack {
                Image(systemName: "magnifyingglass")
                TextField("搜本次对话或文件名", text: self.$query)
                if !self.query.isEmpty {
                    Button("清除搜索", systemImage: "xmark.circle.fill") { self.query = "" }.labelStyle(.iconOnly)
                }
            }.padding(.horizontal, 14).frame(minHeight: 46).glass(.capsule)
            Text("已加载的消息 · 多选后按时间分享文字，附件仅含名称")
                .font(.caption).foregroundStyle(Glass.inkSoft)
            ScrollView {
                LazyVStack(spacing: 8) {
                    if matches.isEmpty {
                        Text(self.clips.isEmpty ? "聊过之后，就能在这里摘录。" : "没有匹配的消息")
                            .foregroundStyle(Glass.inkSoft).padding(.top, 24)
                    }
                    ForEach(matches) { clip in self.row(clip) }
                }
            }.scrollDismissesKeyboard(.immediately)
            if !self.selected.isEmpty {
                let output = ChatClip.export(self.clips, selected: self.selected)
                HStack(spacing: 20) {
                    Button("清空 \(self.selected.count) 项") { self.selected.removeAll() }
                    Spacer()
                    Button(self.copied ? "已复制" : "复制") {
                        UIPasteboard.general.string = output
                        self.copied = true
                    }
                    ShareLink(item: output) { Label("分享", systemImage: "square.and.arrow.up") }
                }
                .font(.subheadline.weight(.medium)).foregroundStyle(Glass.accent)
                .padding(.horizontal, 14).frame(minHeight: 48).glass(.capsule)
            }
        }
    }

    private func row(_ clip: ChatClip) -> some View {
        let marked = self.selected.contains(clip.id)
        return Button {
            if marked { self.selected.remove(clip.id) } else { self.selected.insert(clip.id) }
        } label: {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: marked ? "checkmark.circle.fill" : "circle").foregroundStyle(Glass.accent)
                VStack(alignment: .leading, spacing: 5) {
                    Text(clip.author).font(.caption.weight(.medium)).foregroundStyle(Glass.inkSoft)
                    Text(verbatim: clip.text).lineLimit(marked ? nil : 3).font(.subheadline)
                }
                Spacer(minLength: 0)
            }.padding(14).cell()
        }
        .buttonStyle(Jelly(down: 0.98))
        .accessibilityAddTraits(marked ? .isSelected : [])
    }
}
