import SwiftUI

/// The card that waits above the composer. A plain question is answered right here.
struct CardPreview: View {
    let cards: PinkieCards
    let card: PinkieCard
    let onOpen: () -> Void
    @State private var doing = Doing()
    @State private var sending: String?

    private var quick: Bool { self.card.what == .ask && self.card.multiSelect != true }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(self.heading).font(.caption.weight(.semibold)).foregroundStyle(Glass.accent)
                Text(self.card.what == .ask ? self.card.body : self.card.title).font(.headline).lineLimit(self.card.what == .ask ? 4 : 2)
            }
            .padding(.horizontal, 4)
            if self.quick {
                // Above the choices: the card grows upwards, so no row moves under a finger.
                Problem(text: self.doing.problem)
                if let options = self.card.options, !options.isEmpty { self.choices(options) }
                Button(action: self.onOpen) { Text("自己回答").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
            } else {
                if self.card.what != .ask {
                    VStack(alignment: .leading, spacing: 3) {
                        ForEach(self.card.details?.prefix(2) ?? [], id: \.label) { Text("\($0.label)  \($0.value)").font(.footnote).foregroundStyle(Glass.inkSoft).lineLimit(1) }
                        Text(self.card.body).font(.subheadline).lineLimit(2)
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .cell()
                }
                Button(action: self.onOpen) { Text(self.card.what == .ask ? "选择" : "查看").frame(maxWidth: .infinity) }.buttonStyle(MainPill())
            }
        }
        .disabled(self.doing.busy)
        .padding(14)
        .glass(.rect(cornerRadius: Glass.Radius.card, style: .continuous))
        .shake(self.doing.problem)
        .id(self.card.id)
    }

    private func choices(_ options: [PinkieCard.Option]) -> some View {
        ScrollView {
            VStack(spacing: 0) {
                ForEach(options, id: \.label) { option in
                    if option.label != options.first?.label { RowDivider() }
                    Button {
                        self.sending = option.label
                        self.doing.run { try await self.cards.answer(self.card, picks: [option.label], note: "") }
                    } label: { ChoiceRow(option: option, sending: self.doing.busy && self.sending == option.label) }
                        .buttonStyle(RowPress())
                        .poke()
                }
            }
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(maxHeight: 240)
        .fixedSize(horizontal: false, vertical: true)
        .cell()
        .clipShape(.rect(cornerRadius: Glass.Radius.cell, style: .continuous))
    }

    private var heading: String {
        switch self.card.what {
        case .notice: "Pinkie 告诉你"
        case .ask: self.card.title.isEmpty ? "Pinkie 想问你" : self.card.title
        case .confirm: "等你确认"
        }
    }
}

/// One tap sends this choice; a spinner in a fixed place says it is on its way.
private struct ChoiceRow: View {
    let option: PinkieCard.Option
    let sending: Bool

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(self.option.label).font(.body.weight(.medium))
                if let more = self.option.description, !more.isEmpty { Text(more).font(.footnote).foregroundStyle(Glass.inkSoft) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            ZStack { if self.sending { ProgressView() } }.frame(width: 20, height: 20)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 13)
        .contentShape(.rect)
    }
}

private struct OptionLabel: View {
    let option: PinkieCard.Option
    let picked: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(self.option.label).font(.body.weight(.medium))
            if let more = self.option.description, !more.isEmpty { Text(more).font(.footnote).foregroundStyle(Glass.inkSoft) }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(self.picked ? Glass.picked : Glass.cell, in: .rect(cornerRadius: Glass.Radius.cell, style: .continuous))
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(self.picked ? .isSelected : [])
    }
}

struct CardSheet: View {
    let cards: PinkieCards
    let card: PinkieCard
    /// Set on a reminder: goes on to the to-do it is about, growing out of the key that asked.
    let onTodos: (@MainActor (GrowFrom) -> Void)?
    let onClose: () -> Void
    @State private var todoKey = CGRect.zero
    @State private var content: String
    @State private var note = ""
    @State private var refusing = false
    @State private var picks: Set<String> = []
    @State private var doing = Doing()
    @State private var done = false

    init(cards: PinkieCards, card: PinkieCard, onTodos: (@MainActor (GrowFrom) -> Void)? = nil, onClose: @escaping () -> Void) {
        self.cards = cards
        self.card = card
        self.onTodos = onTodos
        self.onClose = onClose
        self._content = State(initialValue: card.body)
    }

    var body: some View {
        PaneSheet(title: self.card.what == .ask ? self.card.body : self.card.title) {
            ScrollView {
                VStack(spacing: 10) {
                    if self.card.what == .ask { self.question } else { self.text }
                }
            }
            .scrollBounceBehavior(.basedOnSize)
            Problem(text: self.doing.problem).frame(maxWidth: .infinity)
            HStack(spacing: 10) { self.buttons }.disabled(self.doing.busy).shake(self.doing.problem)
        }
    }

    @ViewBuilder private var question: some View {
        ForEach(self.card.options ?? [], id: \.label) { option in
            Button {
                if self.picks.contains(option.label) {
                    self.picks.remove(option.label)
                } else {
                    if self.card.multiSelect != true { self.picks = [] }
                    self.picks.insert(option.label)
                }
            } label: { OptionLabel(option: option, picked: self.picks.contains(option.label)) }.buttonStyle(.plain)
        }
        Field(label: "自己回答", text: self.$note, lines: 1...6)
    }

    @ViewBuilder private var text: some View {
        if let details = self.card.details, !details.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(details, id: \.label) { row in
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text(row.label).foregroundStyle(Glass.inkSoft).frame(width: 64, alignment: .leading)
                        Text(row.value).fontWeight(.medium).textSelection(.enabled)
                    }
                }
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .cell()
        }
        if self.card.editable == true, !self.refusing {
            Field(label: "内容", text: self.$content, lines: 1...14)
        } else {
            Text(self.card.body).textSelection(.enabled).padding(14).frame(maxWidth: .infinity, alignment: .leading).cell()
        }
        if self.refusing { Field(label: "要怎么改（可不填）", text: self.$note, lines: 1...6) }
    }

    @ViewBuilder private var buttons: some View {
        switch self.card.what {
        case .notice:
            if let onTodos {
                // Seen first: this sheet's work stops once it has left.
                Button {
                    self.doing.run {
                        try await self.cards.seen(self.card)
                        onTodos(GrowFrom(rect: self.todoKey, radius: 25))
                    }
                } label: { Text("看待办").frame(maxWidth: .infinity) }
                    .buttonStyle(QuietPill())
                    .place(self.$todoKey)
            }
            self.main("知道了") { try await self.cards.seen(self.card) }
        case .ask:
            let order = (self.card.options ?? []).map(\.label).filter(self.picks.contains)
            self.main("发送") { try await self.cards.answer(self.card, picks: order, note: self.note) }
                .disabled(order.isEmpty && self.note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        case .confirm where self.refusing:
            Button { self.refusing = false } label: { Text("返回").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
            self.main("不同意") { try await self.cards.refuse(self.card, note: self.note) }
        case .confirm:
            Button { self.refusing = true } label: { Text("不要").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
            self.main(self.card.action.flatMap { $0.isEmpty ? nil : $0 } ?? "确认") { try await self.cards.agree(self.card, body: self.content) }
                .disabled(self.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
    }

    private func main(_ label: String, _ work: @escaping @MainActor () async throws -> Void) -> some View {
        Button {
            self.doing.run {
                try await work()
                // The tick shows for a moment before the sheet leaves, so the yes is seen to have gone through.
                self.done = true
                try? await Task.sleep(for: .milliseconds(600))
                self.onClose()
            }
        } label: { PillFace(text: label, busy: self.doing.busy && !self.done, done: self.done).frame(maxWidth: .infinity) }
            .buttonStyle(MainPill(working: self.doing.busy || self.done))
            .poke()
    }
}

struct CommandCard: View {
    let cards: PinkieCards
    let command: PinkieCommand
    @State private var doing = Doing()
    @State private var allowing = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("想运行这条命令").font(.headline).padding(.horizontal, 4)
            ScrollView { Text(self.command.text).font(.footnote.monospaced()).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(12) }
                .frame(maxHeight: 140)
                .fixedSize(horizontal: false, vertical: true)
                .cell()
            Problem(text: self.doing.problem)
            HStack(spacing: 10) {
                Button { self.answer(false) } label: { PillFace(text: "不允许", busy: self.doing.busy && !self.allowing).frame(maxWidth: .infinity) }
                    .buttonStyle(QuietPill(working: self.doing.busy && !self.allowing))
                Button { self.answer(true) } label: { PillFace(text: "允许一次", busy: self.doing.busy && self.allowing).frame(maxWidth: .infinity) }
                    .buttonStyle(MainPill(working: self.doing.busy && self.allowing))
                    .poke()
            }
            .disabled(self.doing.busy)
            .shake(self.doing.problem)
        }
        .padding(14)
        .glass(.rect(cornerRadius: Glass.Radius.card, style: .continuous))
        .id(self.command.id)
    }

    private func answer(_ allow: Bool) {
        self.allowing = allow
        self.doing.run { try await self.cards.resolve(self.command, allow: allow) }
    }
}
