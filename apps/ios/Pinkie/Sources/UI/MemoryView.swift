import SwiftUI

private let phoneMemoryKinds: [(key: String, label: String)] = [
    ("preference", "偏好"),
    ("identity", "称呼"),
    ("feedback", "习惯"),
    ("decision", "决定"),
    ("fact", "事实"),
    ("reference", "参考"),
]

func memoryKindLabel(_ kind: String) -> String {
    phoneMemoryKinds.first { $0.key == kind }?.label ?? "事实"
}

struct MemorySheet: View {
    private enum Mode { case list, edit, clear }

    let model: PinkieModel
    let onClose: () -> Void

    @State private var query = ""
    @State private var mode = Mode.list
    @State private var editing: PhoneMemoryRecord?
    @State private var text = ""
    @State private var kind = "preference"
    @State private var pinned = false
    @State private var confirmDelete = false
    @State private var doing = Doing()

    private var host: String? { self.model.connection == .on ? self.model.computerId : nil }
    private var hostName: String { self.model.computers?.first { $0.id == self.host }?.name ?? "当前电脑" }
    private var words: String { self.query.trimmingCharacters(in: .whitespacesAndNewlines) }

    private var title: String {
        switch self.mode {
        case .list: "手机记忆"
        case .edit: self.editing == nil ? "新增手机记忆" : "编辑手机记忆"
        case .clear: "清空手机记忆"
        }
    }

    var body: some View {
        PaneSheet(title: self.title) {
            switch self.mode {
            case .list: self.listView
            case .edit: self.editView
            case .clear: self.clearView
            }
        }
        // A swipe down must not throw away what was typed.
        .interactiveDismissDisabled(self.mode == .edit && self.text != (self.editing?.text ?? ""))
        .task(id: [self.host ?? "", self.words]) {
            guard self.host != nil else { return }
            if !self.words.isEmpty { try? await Task.sleep(for: .milliseconds(260)) }
            guard !Task.isCancelled else { return }
            try? await self.model.memory.refresh(query: self.words)
        }
    }

    @ViewBuilder private var listView: some View {
        let connected = self.host != nil
        let state = self.model.memory.loadState
        let records = self.model.memory.records
        Text("\(self.hostName) · 独立手机记忆，不与电脑各模式串用，换手机登录同账号自动同步。")
            .font(.footnote)
            .foregroundStyle(Glass.inkSoft)
        Field(label: "搜索手机记忆", text: self.$query)
        Group {
            if !connected {
                Text("连接电脑后可查看和管理手机记忆。").foregroundStyle(Glass.inkSoft).padding(.vertical, 12)
            } else if state == .unsupported {
                Text("这台电脑还没有升级独立手机记忆功能，升级电脑端后即可使用。").foregroundStyle(Glass.inkSoft).padding(.vertical, 12)
            } else if state == .failed {
                VStack(alignment: .leading, spacing: 10) {
                    Text("未能读取这台电脑的手机记忆。").foregroundStyle(Glass.inkSoft)
                    Button("重新读取") { self.doing.run { try await self.model.memory.refresh(query: self.words) } }
                        .buttonStyle(QuietPill())
                }
                .padding(.vertical, 8)
            } else if state == .loading, records.isEmpty {
                Text("正在读取手机记忆…").foregroundStyle(Glass.inkSoft).padding(.vertical, 12)
            } else if records.isEmpty {
                Text(self.words.isEmpty ? "还没有手机记忆。你可以新增常用习惯，或在手机聊天里说「记住…」。" : "没有找到匹配的手机记忆。")
                    .foregroundStyle(Glass.inkSoft)
                    .padding(.vertical, 12)
            } else {
                ScrollView {
                    VStack(spacing: 8) {
                        ForEach(records) { item in
                            Button { self.beginEdit(item) } label: {
                                VStack(alignment: .leading, spacing: 6) {
                                    HStack(spacing: 8) {
                                        Text(memoryKindLabel(item.kindKey))
                                            .font(.caption.weight(.semibold))
                                            .foregroundStyle(Glass.primary)
                                            .padding(.horizontal, 8)
                                            .padding(.vertical, 3)
                                            .background(Glass.fill, in: .rect(cornerRadius: 8, style: .continuous))
                                        if item.isPinned {
                                            Text("置顶").font(.caption).foregroundStyle(Glass.inkSoft)
                                        }
                                        Spacer()
                                    }
                                    Text(item.text)
                                        .font(.subheadline)
                                        .foregroundStyle(Glass.ink)
                                        .lineLimit(4)
                                        .multilineTextAlignment(.leading)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(14)
                                .background(item.isPinned ? Glass.picked : Glass.cell, in: .rect(cornerRadius: Glass.Radius.cell, style: .continuous))
                                .contentShape(.rect)
                            }
                            .buttonStyle(RowPress())
                        }
                    }
                }
            }
        }
        Spacer(minLength: 0)
        Problem(text: self.doing.problem)
        HStack(spacing: 10) {
            Button { self.beginEdit(nil) } label: { Text("新增记忆").frame(maxWidth: .infinity) }
                .buttonStyle(MainPill())
                .disabled(!connected || state == .unsupported)
            if connected, !records.isEmpty {
                Button {
                    self.doing.clear()
                    self.mode = .clear
                } label: { Text("清空") }
                    .buttonStyle(QuietPill())
                    .disabled(self.doing.busy)
            }
        }
    }

    @ViewBuilder private var editView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Field(label: "记忆内容（不存密码或密钥）", text: self.$text, lines: 3...6)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(phoneMemoryKinds, id: \.key) { item in
                            Button { self.kind = item.key } label: {
                                Text(item.label)
                                    .font(.subheadline.weight(self.kind == item.key ? .semibold : .regular))
                                    .foregroundStyle(self.kind == item.key ? Glass.onPrimary : Glass.ink)
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 8)
                                    .background(self.kind == item.key ? Glass.primary : Glass.fill, in: .capsule)
                            }
                            .buttonStyle(Jelly(down: 0.94))
                        }
                    }
                }
                Toggle("置顶优先参考", isOn: self.$pinned)
                    .padding(.horizontal, 16)
                    .frame(minHeight: 54)
                    .cell()
                if let target = self.editing {
                    if self.confirmDelete {
                        HStack(spacing: 10) {
                            Text("确定删除这条记忆？").font(.footnote).foregroundStyle(Glass.inkSoft)
                            Spacer()
                            Button("不删") { self.confirmDelete = false }.disabled(self.doing.busy)
                            Button("确认删除", role: .destructive) {
                                self.doing.run {
                                    try await self.model.memory.forget(id: target.id)
                                    self.mode = .list
                                    self.editing = nil
                                }
                            }
                            .disabled(self.doing.busy)
                        }
                        .padding(.top, 4)
                    } else {
                        Button("删除这条记忆", role: .destructive) { self.confirmDelete = true }
                            .disabled(self.doing.busy)
                            .padding(.top, 4)
                    }
                }
            }
        }
        Problem(text: self.doing.problem)
        HStack(spacing: 10) {
            Button {
                self.doing.clear()
                self.mode = .list
                self.editing = nil
            } label: { Text("取消").frame(maxWidth: .infinity) }
                .buttonStyle(QuietPill())
                .disabled(self.doing.busy)
            let clean = self.text.trimmingCharacters(in: .whitespacesAndNewlines)
            Button {
                self.doing.run {
                    try await self.model.memory.save(text: clean, kind: self.kind, pinned: self.pinned, id: self.editing?.id)
                    self.mode = .list
                    self.editing = nil
                }
            } label: { PillFace(text: "保存", busy: self.doing.busy).frame(maxWidth: .infinity) }
                .buttonStyle(MainPill(working: self.doing.busy))
                .disabled(clean.isEmpty || self.doing.busy)
        }
    }

    @ViewBuilder private var clearView: some View {
        Text("只会清空这台电脑上的手机独立记忆，不会影响电脑上任何模式的记忆。清空后无法恢复，确定继续吗？")
        Spacer(minLength: 0)
        Problem(text: self.doing.problem)
        HStack(spacing: 10) {
            Button {
                self.doing.clear()
                self.mode = .list
            } label: { Text("取消").frame(maxWidth: .infinity) }
                .buttonStyle(QuietPill())
                .disabled(self.doing.busy)
            Button {
                self.doing.run {
                    try await self.model.memory.clearAll()
                    self.mode = .list
                }
            } label: { PillFace(text: "清空全部", busy: self.doing.busy).frame(maxWidth: .infinity) }
                .buttonStyle(MainPill(working: self.doing.busy))
                .disabled(self.doing.busy)
        }
    }

    private func beginEdit(_ record: PhoneMemoryRecord?) {
        self.doing.clear()
        self.confirmDelete = false
        self.editing = record
        self.text = record?.text ?? ""
        self.kind = record?.kindKey ?? "preference"
        self.pinned = record?.isPinned ?? false
        self.mode = .edit
    }
}
