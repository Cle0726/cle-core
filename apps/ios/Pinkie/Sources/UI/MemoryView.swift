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

/// Slips longer than this lie straight.
private let shortSlip = 30

/// A short slip lies a little askew, a long one straight.
func slipTilt(id: String, text: String) -> Double {
    if text.count > shortSlip { return 0 }
    return id.utf8.reduce(0) { $0 &+ Int($1) } % 2 == 0 ? 0.6 : -0.6
}

/// What lies on top of the page, and what it grew from.
private struct Top: Identifiable {
    enum What {
        case edit(PhoneMemoryRecord?)
        case clear
    }

    let id = UUID()
    let what: What
    let from: GrowFrom
}

/// The memory page: each thing Pinkie keeps is a slip of paper; only the pinned ones are taped down.
struct MemorySheet: View {
    let model: PinkieModel
    let onClose: () -> Void

    @State private var query = ""
    @State private var chosen = ""
    @State private var top: Top?
    @State private var doing = Doing()
    @Environment(\.accessibilityReduceMotion) private var still

    private var words: String { self.query.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        let state = self.model.memories.loadState
        let all = self.model.memories.records
        let records = all.filter { row in self.words.isEmpty || row.text.localizedCaseInsensitiveContains(self.words) || (row.tags ?? []).contains { $0.localizedCaseInsensitiveContains(self.words) } }
        let shown = self.chosen.isEmpty ? records : records.filter { $0.kindKey == self.chosen }
        VStack(alignment: .leading, spacing: 0) {
            SearchLine(text: self.$query, hint: "找一件记过的事", label: "搜索手机记忆")
                .padding(.horizontal, Glass.Space.l)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Glass.Space.s) {
                    StampChip(words: "全部", on: self.chosen.isEmpty) { self.chosen = "" }
                    ForEach(phoneMemoryKinds, id: \.key) { kind in
                        StampChip(words: kind.label, on: self.chosen == kind.key) { self.chosen = kind.key }
                    }
                }
                .padding(.horizontal, Glass.Space.l)
                // Room for the stamps' shadows.
                .padding(.vertical, Glass.Space.xs)
            }
            .padding(.top, Glass.Space.s)
            ScrollView {
                LazyVStack(alignment: .leading, spacing: Glass.Space.l) {
                    if state == .failed {
                        Slip {
                            VStack(alignment: .leading, spacing: Glass.Space.m) {
                                Text("没读到记忆").font(.song(17, .semibold)).foregroundStyle(Glass.danger)
                                Button { self.doing.run { self.model.memories.reload() } } label: { Text("重试").frame(maxWidth: .infinity) }
                                    .buttonStyle(QuietPill())
                                    .accessibilityLabel("重新读取")
                            }
                        }
                    } else if state == .loading, records.isEmpty {
                        PageSkeleton()
                    } else if records.isEmpty, self.words.isEmpty {
                        EmptyLetter(kind: "记忆", title: "还没有记忆", icon: "book") {
                            AddMemorySeal(enabled: !self.doing.busy) { self.open(.edit(nil), from: $0) }
                        }
                    } else if records.isEmpty {
                        Slip { Text("没找到").font(.song(17, .semibold)).foregroundStyle(Glass.ink) }
                    } else if shown.isEmpty {
                        Slip { Text("这一类还没有").font(.song(17, .semibold)).foregroundStyle(Glass.ink) }
                    } else {
                        ForEach(shown) { item in
                            MemorySlip(item: item) { self.open(.edit(item), from: $0) }
                        }
                        ClearKey(enabled: !self.doing.busy) { self.open(.clear, from: $0) }
                    }
                    Problem(text: self.top == nil ? self.doing.problem : nil).frame(maxWidth: .infinity)
                }
                .padding(.horizontal, Glass.Space.l)
                .padding(.top, Glass.Space.l)
                .padding(.bottom, 96)
                .animation(self.still ? Motion.fade : Motion.travel, value: shown)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        // One seal to a screen: the empty letter carries its own.
        .overlay(alignment: .bottomTrailing) {
            if state == .ready, !all.isEmpty || !self.words.isEmpty {
                PlusSeal(enabled: !self.doing.busy) { self.open(.edit(nil), from: $0) }
                    .padding(Glass.Space.l)
            }
        }
        // Over the whole screen, not only this page; the letter itself does the moving.
        .fullScreenCover(item: self.$top) { top in
            GrowingLetter(from: top.from, onClosed: { self.close() }) { close in
                switch top.what {
                case let .edit(item): MemoryEditor(memories: self.model.memories, existing: item, onClose: close)
                case .clear: ClearMemory(memories: self.model.memories, onClose: close)
                }
            }
            .presentationBackground(.clear)
        }
        .onChange(of: self.model.computerId) { self.close() }
    }

    private func open(_ what: Top.What, from: GrowFrom) {
        self.doing.clear()
        var quiet = Transaction()
        quiet.disablesAnimations = true
        withTransaction(quiet) { self.top = Top(what: what, from: from) }
    }

    private func close() {
        var quiet = Transaction()
        quiet.disablesAnimations = true
        withTransaction(quiet) { self.top = nil }
    }
}

/// A slip of paper on the page.
private struct Slip<Content: View>: View {
    var taped = false
    @ViewBuilder let content: Content

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Glass.Radius.paper, style: .continuous)
        self.content
            .padding(.horizontal, Glass.Space.l)
            .padding(.top, Glass.Space.xl)
            .padding(.bottom, Glass.Space.m)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background { shape.fill(Glass.paper).lift(.pressed) }
            .overlay(alignment: .topLeading) {
                if self.taped {
                    Rectangle()
                        .fill(Glass.accent.mix(with: .white, by: 0.6).opacity(0.75))
                        .frame(width: 72, height: 18)
                        .offset(x: 24, y: -9)
                        .rotationEffect(.degrees(-4), anchor: .topLeading)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
    }
}

private struct MemorySlip: View {
    let item: PhoneMemoryRecord
    let onOpen: (GrowFrom) -> Void
    @State private var place = CGRect.zero
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        // Large text sets everything straight: a tilted paragraph is harder to read.
        let tilt = self.type > .large ? 0 : slipTilt(id: self.item.id, text: self.item.text)
        Button { self.onOpen(GrowFrom(rect: self.place, radius: 0)) } label: {
            Slip(taped: self.item.isPinned) {
                VStack(alignment: .leading, spacing: Glass.Space.s) {
                    Text(self.item.text).songLine(self.item.text, 17).foregroundStyle(Glass.ink)
                        .lineLimit(6).multilineTextAlignment(.leading)
                    HStack {
                        let day = (self.item.updatedAt ?? 0) > 0 ? shortDate(self.item.updatedAt ?? 0) : nil
                        Text([memoryKindLabel(self.item.kindKey), day].compactMap { $0 }.joined(separator: " · "))
                            .font(.footnote).foregroundStyle(Glass.inkSoft)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if self.item.isPinned { Text("置顶").font(.footnote).foregroundStyle(Glass.accent) }
                    }
                }
            }
            .contentShape(.rect)
        }
        .buttonStyle(Jelly(down: 0.975))
        .accessibilityHint("修改")
        .place(self.$place)
        .rotationEffect(.degrees(tilt))
    }
}

/// The empty letter's seal.
private struct AddMemorySeal: View {
    let enabled: Bool
    let onAdd: (GrowFrom) -> Void
    @State private var place = CGRect.zero

    var body: some View {
        SealButton(text: "记下", label: "新增记忆", enabled: self.enabled) { self.onAdd(GrowFrom(rect: self.place, radius: 34)) }
            .place(self.$place)
    }
}

private struct PlusSeal: View {
    let enabled: Bool
    let onAdd: (GrowFrom) -> Void
    @State private var place = CGRect.zero

    var body: some View {
        WaxSeal(label: "新增记忆", enabled: self.enabled) {
            self.onAdd(GrowFrom(rect: self.place, radius: 32))
        } content: {
            PocketGlyph("plus", 26).foregroundStyle(Glass.onPrimary)
        }
        .place(self.$place)
    }
}

private struct ClearKey: View {
    let enabled: Bool
    let onClear: (GrowFrom) -> Void
    @State private var place = CGRect.zero

    var body: some View {
        Button { self.onClear(GrowFrom(rect: self.place)) } label: {
            Text("清空").font(.subheadline).foregroundStyle(Glass.inkSoft)
                .padding(.horizontal, Glass.Space.m).frame(minHeight: 44).contentShape(.rect)
        }
        .buttonStyle(Jelly())
        .disabled(!self.enabled)
        .place(self.$place)
    }
}

private struct MemoryEditor: View {
    let memories: LocalMemory
    let existing: PhoneMemoryRecord?
    let onClose: @MainActor () -> Void

    @State private var text: String
    @State private var kind: String
    @State private var pinned: Bool
    @State private var confirmDelete = false
    @State private var doing = Doing()

    init(memories: LocalMemory, existing: PhoneMemoryRecord?, onClose: @escaping @MainActor () -> Void) {
        self.memories = memories
        self.existing = existing
        self.onClose = onClose
        self._text = State(initialValue: existing?.text ?? "")
        self._kind = State(initialValue: existing?.kindKey ?? "preference")
        self._pinned = State(initialValue: existing?.pinned ?? false)
    }

    var body: some View {
        let clean = self.text.trimmingCharacters(in: .whitespacesAndNewlines)
        VStack(alignment: .leading, spacing: Glass.Space.m) {
            Text(self.existing == nil ? "记一条" : "修改").font(.song(15, .semibold, relativeTo: .subheadline))
                .foregroundStyle(Glass.accent).padding(.top, Glass.Space.s)
                .accessibilityAddTraits(.isHeader)
            Field(label: "记什么", text: self.$text, lines: 2...6)
            FlowRow(spacing: 6, lines: 6) {
                ForEach(phoneMemoryKinds, id: \.key) { item in
                    StampChip(words: item.label, on: self.kind == item.key) { self.kind = item.key }
                }
            }
            Toggle("置顶优先参考", isOn: self.$pinned)
                .tint(Glass.accent)
                .padding(.horizontal, Glass.Space.l)
                .frame(minHeight: 56)
                .background(Glass.cell, in: .rect(cornerRadius: Glass.Radius.cell, style: .continuous))
                .well(RoundedRectangle(cornerRadius: Glass.Radius.cell, style: .continuous))
                .sensoryFeedback(.selection, trigger: self.pinned)
            Problem(text: self.doing.problem).frame(maxWidth: .infinity)
            HStack(spacing: 10) {
                Button { self.onClose() } label: { Text("取消").frame(maxWidth: .infinity) }
                    .buttonStyle(QuietPill())
                Button {
                    self.doing.run {
                        try self.memories.save(text: clean, kind: self.kind, pinned: self.pinned, id: self.existing?.id)
                        self.onClose()
                    }
                } label: { PillFace(text: "保存", busy: self.doing.busy).frame(maxWidth: .infinity) }
                    .buttonStyle(MainPill(working: self.doing.busy))
                    .disabled(clean.isEmpty || self.doing.busy)
            }
            .shake(self.doing.problem)
            if let target = self.existing {
                if self.confirmDelete {
                    HStack(spacing: 10) {
                        Text("确定删除这条记忆？").font(.footnote).foregroundStyle(Glass.inkSoft)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Button("不删") { self.confirmDelete = false }
                        Button("确认删除", role: .destructive) {
                            self.doing.run {
                                try self.memories.forget(id: target.id)
                                self.onClose()
                            }
                        }
                        .foregroundStyle(Glass.danger)
                    }
                    .disabled(self.doing.busy)
                } else {
                    Button("删除这条记忆", role: .destructive) { self.confirmDelete = true }
                        .foregroundStyle(Glass.danger)
                        .disabled(self.doing.busy)
                }
            }
        }
        .padding(18)
        .foregroundStyle(Glass.ink)
    }
}

private struct ClearMemory: View {
    let memories: LocalMemory
    let onClose: @MainActor () -> Void
    @State private var doing = Doing()

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("清空记忆").font(.song(15, .semibold, relativeTo: .subheadline))
                .foregroundStyle(Glass.accent).padding(.top, Glass.Space.s)
                .accessibilityAddTraits(.isHeader)
            Text("清了找不回。")
            Problem(text: self.doing.problem).frame(maxWidth: .infinity)
            HStack(spacing: 10) {
                Button { self.onClose() } label: { Text("取消").frame(maxWidth: .infinity) }
                    .buttonStyle(QuietPill())
                    .disabled(self.doing.busy)
                Button {
                    self.doing.run {
                        try self.memories.clearAll()
                        self.onClose()
                    }
                } label: { PillFace(text: "清空全部", busy: self.doing.busy).frame(maxWidth: .infinity) }
                    .buttonStyle(MainPill(working: self.doing.busy))
                    .disabled(self.doing.busy)
            }
        }
        .padding(18)
        .foregroundStyle(Glass.ink)
    }
}
