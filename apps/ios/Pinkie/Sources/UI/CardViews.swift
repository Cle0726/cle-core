import SwiftUI

private struct PromptMark: View {
    var body: some View {
        Image("Avatar")
            .resizable().scaledToFit().frame(width: 30, height: 30)
            .accessibilityHidden(true)
    }
}

private struct PromptHeading: View {
    let card: PinkieCard

    private var kind: String {
        switch self.card.what {
        case .notice: "Pinkie 告诉你"
        case .ask: "Pinkie 想问你"
        case .confirm: "等你确认"
        }
    }

    var body: some View {
        HStack(spacing: 8) {
            PromptMark()
            Text(self.kind).font(.song(14, .semibold, relativeTo: .subheadline)).foregroundStyle(Glass.accent)
        }
    }
}

/// The card that waits above the composer. A plain question is answered right here.
struct CardPreview: View {
    let cards: PinkieCards
    let card: PinkieCard
    let onOpen: () -> Void
    @State private var doing = Doing()
    @State private var sending: String?

    private var quick: Bool { self.card.what == .ask && self.card.multiSelect != true }

    var body: some View {
        let main = self.card.title.isEmpty ? self.card.body : self.card.title
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                PromptHeading(card: self.card).padding(.bottom, 2)
                Text(main).songLine(main, 17, .semibold, relativeTo: .headline).lineLimit(self.quick ? 4 : 2)
            }
            .padding(.horizontal, 4)
            if self.quick {
                if !self.card.title.isEmpty, !self.card.body.isEmpty {
                    Text(self.card.body).font(.subheadline).lineLimit(4).padding(.horizontal, 4)
                }
                // Above the choices: the card grows upwards, so no row moves under a finger.
                Problem(text: self.doing.problem)
                if let options = self.card.options, !options.isEmpty { self.choices(options) }
                Button(action: self.onOpen) { Text("自己回答").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
            } else {
                self.summary
                Button(action: self.onOpen) { Text(self.card.what == .ask ? "选择" : "查看").frame(maxWidth: .infinity) }.buttonStyle(MainPill())
            }
        }
        .disabled(self.doing.busy)
        .padding(Glass.Space.l)
        .letterPaper(airmail: true)
        .shake(self.doing.problem)
        .id(self.card.id)
    }

    /// What the full card says, in a few lines.
    private var summary: some View {
        let shape = RoundedRectangle(cornerRadius: Glass.Radius.cell, style: .continuous)
        return VStack(alignment: .leading, spacing: 3) {
            ForEach(self.card.details?.prefix(2) ?? [], id: \.label) { Text("\($0.label)  \($0.value)").font(.footnote).foregroundStyle(Glass.inkSoft).lineLimit(1) }
            // A question without a heading already shows its words above.
            if !self.card.title.isEmpty { Text(self.card.body).font(.subheadline).lineLimit(2) }
            if self.card.what == .ask {
                Text((self.card.options ?? []).map(\.label).joined(separator: "、")).font(.footnote).foregroundStyle(Glass.inkSoft).lineLimit(1)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Glass.cell, in: shape)
        .well(shape)
    }

    /// Scrolls only when the choices do not fit: a scroll view holds a tap back to see whether it is a drag, and a busy phone can lose it.
    private func choices(_ options: [PinkieCard.Option]) -> some View {
        ViewThatFits(in: .vertical) {
            self.rows(options)
            ScrollView { self.rows(options) }
        }
        .frame(maxHeight: 240)
        .fixedSize(horizontal: false, vertical: true)
    }

    /// Each choice is a stamp of its own.
    private func rows(_ options: [PinkieCard.Option]) -> some View {
        VStack(spacing: Glass.Space.s) {
            ForEach(options, id: \.label) { option in
                Button {
                    self.sending = option.label
                    self.doing.run { try await self.cards.answer(self.card, picks: [option.label], note: "") }
                } label: { ChoiceRow(option: option, sending: self.doing.busy && self.sending == option.label) }
                    .buttonStyle(Jelly(down: 0.97))
                    .poke()
            }
        }
        // The stamps' shadows are drawn below them.
        .padding(.bottom, 3)
    }
}

/// One tap sends this choice; a spinner in a fixed place says it is on its way.
private struct ChoiceRow: View {
    let option: PinkieCard.Option
    let sending: Bool

    var body: some View {
        HStack(spacing: 12) {
            OptionWords(option: self.option)
            ZStack { if self.sending { ProgressView() } }.frame(width: 20, height: 20)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 13)
        .stamp(Glass.paper)
        .contentShape(.rect)
    }
}

private struct OptionWords: View {
    let option: PinkieCard.Option

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(self.option.label).songLine(self.option.label, 17, .semibold)
            if let more = self.option.description, !more.isEmpty { Text(more).font(.footnote).foregroundStyle(Glass.inkSoft) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A choice to tick on the full card; the tick's space stays, so rows never reflow.
private struct OptionLabel: View {
    let option: PinkieCard.Option
    let picked: Bool

    var body: some View {
        HStack(spacing: 12) {
            OptionWords(option: self.option)
            PocketGlyph("checkmark", 20).foregroundStyle(Glass.accent).opacity(self.picked ? 1 : 0).accessibilityHidden(true)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 13)
        .stamp(self.picked ? Glass.picked : Glass.paper)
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
        VStack(alignment: .leading, spacing: 14) {
            PromptHeading(card: self.card).padding(.horizontal, 4)
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    if !self.card.title.isEmpty { Text(self.card.title).songLine(self.card.title, 22, .bold, relativeTo: .title3) }
                    if self.card.what == .ask { self.question } else { self.text }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollBounceBehavior(.basedOnSize)
            Problem(text: self.doing.problem).frame(maxWidth: .infinity)
            HStack(spacing: 10) { self.buttons }.disabled(self.doing.busy).shake(self.doing.problem)
        }
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .foregroundStyle(Glass.ink)
        .presentationDragIndicator(.visible)
        .presentationCornerRadius(Glass.Radius.paper)
        // The sheet itself is the letter.
        .presentationBackground { Glass.paper.overlay(alignment: .top) { AirmailEdge() } }
    }

    @ViewBuilder private var question: some View {
        if !self.card.body.isEmpty { Text(self.card.body).songLine(self.card.body, 16).textSelection(.enabled).padding(.horizontal, 4) }
        ForEach(self.card.options ?? [], id: \.label) { option in
            Button {
                if self.picks.contains(option.label) {
                    self.picks.remove(option.label)
                } else {
                    if self.card.multiSelect != true { self.picks = [] }
                    self.picks.insert(option.label)
                }
            } label: { OptionLabel(option: option, picked: self.picks.contains(option.label)) }.buttonStyle(Jelly(down: 0.97))
        }
        Field(label: "自己回答", text: self.$note, lines: 1...6)
    }

    @ViewBuilder private var text: some View {
        let editing = self.card.editable == true && !self.refusing
        let details = self.card.details ?? []
        if !details.isEmpty || !editing {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(details.enumerated()), id: \.offset) { at, row in
                    if at > 0 { StitchLine() }
                    DetailLine(label: row.label, value: row.value)
                }
                if !editing {
                    if !details.isEmpty { StitchLine() }
                    Text(self.card.body).songLine(self.card.body, 16).textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.vertical, Glass.Space.m)
                }
            }
        }
        if editing { Field(label: "内容", text: self.$content, lines: 1...14) }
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
            let label = self.card.action.flatMap { $0.isEmpty ? nil : $0 } ?? "确认"
            let ready = !self.content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            let agree: @MainActor () async throws -> Void = { try await self.cards.agree(self.card, body: self.content) }
            // A word or two is pressed in wax; a longer action stays a pill.
            if label.count <= 2 {
                let face = self.done ? "好了" : self.doing.busy ? "…" : self.doing.problem != nil ? "重试" : label
                SealButton(text: face, label: label, enabled: ready) { self.send(agree) }
                    .poke()
            } else {
                self.main(label, agree).disabled(!ready)
            }
        }
    }

    private func send(_ work: @escaping @MainActor () async throws -> Void) {
        self.doing.run {
            try await work()
            // The tick shows for a moment before the sheet leaves, so the yes is seen to have gone through.
            self.done = true
            try? await Task.sleep(for: .milliseconds(600))
            self.onClose()
        }
    }

    private func main(_ label: String, _ work: @escaping @MainActor () async throws -> Void) -> some View {
        Button {
            self.send(work)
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
            HStack(spacing: 8) {
                PromptMark()
                Text("想运行这条命令").font(.song(17, .semibold, relativeTo: .headline))
            }
            .padding(.horizontal, 4)
            ScrollView { Text(self.command.text).font(.footnote.monospaced()).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(12) }
                .frame(maxHeight: 140)
                .fixedSize(horizontal: false, vertical: true)
                .background(Glass.gold.opacity(0.13), in: .rect(cornerRadius: Glass.Radius.paper))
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
        .padding(Glass.Space.l)
        .letterPaper(airmail: true)
        .id(self.command.id)
    }

    private func answer(_ allow: Bool) {
        self.allowing = allow
        self.doing.run { try await self.cards.resolve(self.command, allow: allow) }
    }
}

/// One line of what is about to happen; large text puts the value under its name.
private struct DetailLine: View {
    let label: String
    let value: String
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        let layout = self.type > .large
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Glass.Space.xs))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: Glass.Space.m))
        layout {
            Text(self.label).foregroundStyle(Glass.inkSoft).frame(width: self.type > .large ? nil : 64, alignment: .leading)
            Text(self.value).fontWeight(.medium).textSelection(.enabled)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, self.type > .large ? Glass.Space.s : Glass.Space.m)
    }
}
