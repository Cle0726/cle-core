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
    var onReturn: (() -> Void)? = nil
    @State private var clips: [ChatClip] = []
    @State private var filter = ClipFilter.all
    @State private var query = ""
    @State private var selected = Set<UUID>()
    @State private var copied = false

    var body: some View {
        VStack(spacing: Glass.Space.m) {
            HStack(spacing: Glass.Space.s) {
                ForEach(ClipFilter.allCases, id: \.self) { mode in
                    if mode != .saved || !self.saved.isEmpty {
                        StampChip(words: mode.rawValue, on: self.filter == mode) { self.filter = mode }
                            .frame(maxWidth: .infinity)
                    }
                }
            }
            if self.filter == .saved {
                ScrollView {
                    VStack(alignment: .leading, spacing: Glass.Space.s) {
                        Text("自己保存的流程 · 点按放入草稿").font(.caption).foregroundStyle(Glass.inkSoft)
                        ForEach(self.saved) { flow in
                            Button { self.onPick(flow.draft) } label: {
                                Label(flow.title, image: "Pocket-sparkles")
                                    .font(.song(15, .semibold, relativeTo: .body))
                                    .foregroundStyle(Glass.ink)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(14)
                                    .letterPaper()
                            }.buttonStyle(Jelly(down: 0.97))
                        }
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
            SearchLine(text: self.$query, hint: "搜本次对话或文件名", label: "搜本次对话或文件名")
            if self.filter == .files {
                Text("分享时只包含附件名")
                    .font(.caption)
                    .foregroundStyle(Glass.inkSoft)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            ScrollView {
                LazyVStack(spacing: 0) {
                    if self.clips.isEmpty {
                        EmptyLetter(kind: "摘录", title: "还没有可摘录的对话", icon: "book") {
                            if let onReturn = self.onReturn {
                                SealButton(text: "去聊", label: "回到聊天", enabled: true, action: onReturn)
                            }
                        }
                    } else if matches.isEmpty {
                        Text("没有匹配的消息")
                            .font(.song(15, .semibold, relativeTo: .subheadline))
                            .foregroundStyle(Glass.inkSoft)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 28)
                            .letterPaper()
                    } else {
                        VStack(spacing: 0) {
                            ForEach(Array(matches.enumerated()), id: \.element.id) { index, clip in
                                if index > 0 { StitchLine() }
                                self.row(clip)
                            }
                        }
                        .padding(.horizontal, Glass.Space.l)
                        .letterPaper()
                    }
                }
                .padding(.bottom, Glass.Space.l)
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
                .padding(.horizontal, 16).frame(minHeight: 48)
                .letterPaper()
            }
        }
    }

    private func row(_ clip: ChatClip) -> some View {
        let marked = self.selected.contains(clip.id)
        return Button {
            if marked { self.selected.remove(clip.id) } else { self.selected.insert(clip.id) }
        } label: {
            VStack(alignment: .leading, spacing: 6) {
                Text((marked ? "✓  " : "○  ") + clip.author)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(marked ? Glass.accent : Glass.inkSoft)
                Text(verbatim: clip.text)
                    .songLine(clip.text, 15, relativeTo: .subheadline)
                    .foregroundStyle(Glass.ink)
                    .lineLimit(marked ? nil : 3)
                    .multilineTextAlignment(.leading)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 14)
            .padding(.horizontal, marked ? 8 : 0)
            .background(marked ? Glass.accent.opacity(0.06) : .clear, in: .rect(cornerRadius: Glass.Radius.paper, style: .continuous))
            .contentShape(.rect)
        }
        .buttonStyle(Jelly(down: 0.98))
        .accessibilityAddTraits(marked ? .isSelected : [])
    }
}
