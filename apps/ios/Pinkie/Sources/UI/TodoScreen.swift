import SwiftUI

/// 今天, 明天 18:00, 周三, 1月3日: the day as a person would say it.
func todoWhen(_ due: Int64, timed: Bool, now: Date, calendar: Calendar = .gregorian) -> String {
    guard due > 0 else { return "" }
    let at = TodoTime.date(due)
    let day = calendar.startOfDay(for: at), today = calendar.startOfDay(for: now)
    let away = calendar.dateComponents([.day], from: today, to: day).day ?? 0
    let parts = calendar.dateComponents([.month, .day, .weekday, .hour, .minute], from: at)
    let name = switch away {
    case 0: "今天"
    case 1: "明天"
    case -1: "昨天"
    // The calendar counts from Sunday; the week is read from Monday.
    case 2..<7: "周" + String(Array("一二三四五六日")[((parts.weekday ?? 2) + 5) % 7])
    default: "\(parts.month ?? 0)月\(parts.day ?? 0)日"
    }
    return timed ? name + " " + String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0) : name
}

func todoOverdue(_ item: Todo, now: Date) -> Bool { !item.done && item.due > 0 && TodoTime.date(item.due) < now }

/// Later than today, or not dated at all: the groups a list reads in, soonest first.
func groupTodos(_ items: [Todo], now: Date, calendar: Calendar = .gregorian) -> [(label: String, rows: [Todo])] {
    let today = calendar.startOfDay(for: now)
    var groups: [(label: String, rows: [Todo])] = []
    for item in items {
        let label: String
        if todoOverdue(item, now: now) {
            label = "过期了"
        } else if item.due <= 0 {
            label = "没定时间"
        } else {
            let away = calendar.dateComponents([.day], from: today, to: calendar.startOfDay(for: TodoTime.date(item.due))).day ?? 0
            label = away <= 0 ? "今天" : away == 1 ? "明天" : away < 7 ? "这几天" : "以后"
        }
        if let index = groups.firstIndex(where: { $0.label == label }) {
            groups[index].rows.append(item)
        } else {
            groups.append((label, [item]))
        }
    }
    return groups
}

/// Which to-do a reminder card is about: its id, "" for a card about several, nil when it is no
/// reminder. The card carries no id, only the title the computer cut to 60 characters.
func todoForNotice(_ title: String, _ items: [Todo]) -> String? {
    if title.wholeMatch(of: /\d+ 件事快到时间了/) != nil { return "" }
    return items.first { Array($0.title.utf16.prefix(60)) == Array(title.utf16) }?.id
}

/// What a row says on its right: the whole of it, or only the hour under a named day.
func todoRowWhen(_ words: String, showDay: Bool) -> String {
    if showDay { return words }
    return words.firstMatch(of: /\d{1,2}:\d{2}/).map { String($0.output) } ?? ""
}

/// What the editor was opened on: an existing one or a new one, and what it grew from.
private struct Editing: Identifiable {
    let id = UUID()
    let item: Todo?
    let from: GrowFrom
}

private struct Undoable: Equatable {
    let id = UUID()
    let words: String
    let receipt: TodoReceipt
}

/// To-dos. The next thing is the page's one large card; the rest follow by when they are due.
/// `focus` is the one a reminder was about.
struct TodoScreen: View {
    let todos: PhoneTodos
    var focus = ""
    let pull: PagePull
    let onClose: @MainActor () -> Void

    @State private var editing: Editing?
    @State private var undo: Undoable?
    @State private var problem: String?
    @State private var showDone = false
    /// Read again now and then so that "today" stays true.
    @State private var now = Date()
    @State private var finished = 0
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        let all = self.todos.items
        let open = all.filter { !$0.done }, done = all.filter { $0.done }
        let lead = open.first { $0.id == self.focus } ?? open.first
        let rest = open.filter { $0.id != lead?.id }
        ZStack {
            // Nothing under the page can be touched through it.
            Glass.base.ignoresSafeArea()
            HomePaper(charm: false)
            VStack(spacing: 0) {
                self.bar
                ScrollView {
                    VStack(alignment: .leading, spacing: Glass.Space.m) {
                        if let lead {
                            LeadCard(item: lead, now: self.now, onDone: { self.finish(lead) }, onEdit: { self.editing = Editing(item: lead, from: $0) })
                        } else {
                            EmptyLetter(kind: "今天", title: "还没有待办", icon: "checklist", mark: "待办") {
                                AddSeal { self.editing = Editing(item: nil, from: $0) }
                            }
                        }
                        ForEach(groupTodos(rest, now: self.now), id: \.label) { group in
                            RuleHead(text: group.label, tint: group.label == "过期了" ? Glass.danger : Glass.ink)
                            // One sheet for the group. Today and tomorrow are already named above it, so a row
                            // there only says the hour, and nothing when there is none.
                            self.card(group.rows, showDay: group.label != "今天" && group.label != "明天", faded: false)
                        }
                        if !done.isEmpty {
                            self.doneHead(done.count)
                            if self.showDone { self.card(done, showDay: true, faded: true) }
                        }
                        Problem(text: self.problem).frame(maxWidth: .infinity)
                    }
                    .padding(.horizontal, Glass.Space.l)
                    .padding(.top, Glass.Space.s)
                    .padding(.bottom, 120)
                    .animation(self.still ? nil : .spring(response: 0.34, dampingFraction: 0.86), value: all)
                }
                .onScrollGeometryChange(for: CGFloat.self, of: { max(0, -($0.contentOffset.y + $0.contentInsets.top)) }) { _, over in
                    self.pull.overscrolled(over)
                }
                .onScrollPhaseChange { old, new in if old == .interacting, new != .interacting { self.pull.letGo() } }
            }
            .overlay(alignment: .bottomTrailing) { self.floating(lead: lead) }
            .accessibilityHidden(self.editing != nil)
            if let editing {
                GrowingLetter(from: editing.from, onClosed: { self.editing = nil }) { close in
                    TodoEditor(todos: self.todos, item: editing.item, onDeleted: { self.keep("删掉了", $0) }, onClose: close)
                }
                .id(editing.id)
            }
        }
        .sensoryFeedback(.success, trigger: self.finished)
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(30))
                self.now = Date()
            }
        }
        .task(id: self.undo) {
            guard self.undo != nil else { return }
            try? await Task.sleep(for: .seconds(6))
            if !Task.isCancelled { self.undo = nil }
        }
    }

    /// The bar is also the handle: pulled down, the page goes back to where it came from.
    private var bar: some View {
        HStack(spacing: 0) {
            RoundButton(icon: "chevron.left", label: "返回") { self.onClose() }
            PageTitle(title: "待办", english: "To-do").padding(.horizontal, Glass.Space.m)
        }
        .padding(.horizontal, Glass.Space.l)
        .padding(.vertical, Glass.Space.s)
        .contentShape(.rect)
        .gesture(self.pull.handle)
    }

    private func card(_ rows: [Todo], showDay: Bool, faded: Bool) -> some View {
        let shape = RoundedRectangle(cornerRadius: Glass.Radius.paper, style: .continuous)
        return VStack(spacing: 0) {
            ForEach(rows) { row in
                if row.id != rows.first?.id { StitchLine().padding(.horizontal, Glass.Space.l) }
                TodoRow(
                    item: row, now: self.now, showDay: showDay,
                    onCheck: { self.check(row) }, onOpen: { self.editing = Editing(item: row, from: $0) })
            }
        }
        .background { shape.fill(Glass.float.opacity(faded ? 0.62 : 0.91)).lift(faded ? .pressed : .resting) }
    }

    /// The finished ones are folded away behind this; the arrow says it opens.
    private func doneHead(_ count: Int) -> some View {
        Button {
            withAnimation(self.still ? Motion.fade : Motion.travel) { self.showDone.toggle() }
        } label: {
            HStack(spacing: Glass.Space.xs) {
                Text("做完 \(count)").font(.song(15, .semibold)).foregroundStyle(Glass.ink)
                PocketGlyph(self.showDone ? "chevron.down" : "chevron.right", 18).foregroundStyle(Glass.inkSoft)
                Rectangle().fill(Glass.gold.opacity(0.5)).frame(height: 1)
            }
            .padding(.horizontal, Glass.Space.xs)
            .frame(minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(RowPress())
        .padding(.top, Glass.Space.s)
        .accessibilityLabel("做完 \(count)")
        .accessibilityHint(self.showDone ? "收起" : "展开")
        .accessibilityIdentifier("todo-done-head")
    }

    private func floating(lead: Todo?) -> some View {
        VStack(alignment: .trailing, spacing: Glass.Space.m) {
            if let undo {
                UndoBar(words: undo.words) { self.takeBack(undo) }
                    .transition(self.still ? .opacity : .move(edge: .bottom).combined(with: .opacity))
            }
            if lead != nil {
                AddKey { self.editing = Editing(item: nil, from: $0) }
            }
        }
        .padding(Glass.Space.l)
        .animation(self.still ? Motion.fade : Motion.travel, value: self.undo)
    }

    private func keep(_ words: String, _ receipt: TodoReceipt?) {
        if let receipt, receipt.before != receipt.after { self.undo = Undoable(words: words, receipt: receipt) }
    }

    private func attempt(_ work: () throws -> Void) {
        do {
            try work()
            self.problem = nil
        } catch {
            self.problem = (error as? PinkieProblem)?.text ?? "没有完成，请再试一次。"
        }
    }

    private func finish(_ item: Todo) {
        self.attempt {
            self.keep("做完了", try self.todos.setDone(item.id, true))
            self.finished += 1
        }
    }

    private func check(_ item: Todo) {
        self.attempt {
            self.keep(item.done ? "放回去了" : "做完了", try self.todos.setDone(item.id, !item.done))
            self.finished += 1
        }
    }

    private func takeBack(_ undo: Undoable) {
        self.undo = nil
        self.attempt {
            if try !self.todos.undo(undo.receipt) { throw PinkieProblem(text: "这条改过了，撤不回。") }
        }
    }
}

private struct LeadCard: View {
    let item: Todo
    let now: Date
    let onDone: () -> Void
    let onEdit: (GrowFrom) -> Void
    @State private var place = CGRect.zero

    var body: some View {
        let overdue = todoOverdue(self.item, now: self.now)
        let tone = overdue ? Glass.danger : Glass.accent
        let dated = self.item.due > 0
        let when = todoWhen(self.item.due, timed: self.item.timed, now: self.now)
        let shape = RoundedRectangle(cornerRadius: Glass.Radius.paper, style: .continuous)
        Button { self.onEdit(GrowFrom(rect: self.place)) } label: {
            VStack(alignment: .leading, spacing: Glass.Space.s) {
                Text(overdue ? "过期了" : "下一件").font(.song(14, .bold)).tracking(3).foregroundStyle(tone)
                // The thing itself is the lead; its day is a note under it.
                Text(self.item.title).songLine(self.item.title, 26, .bold, relativeTo: .title2).lineSpacing(4).lineLimit(3)
                    .foregroundStyle(Glass.ink).multilineTextAlignment(.leading)
                    .padding(.trailing, dated ? 76 : 0)
                if !self.item.note.trimmingCharacters(in: .whitespaces).isEmpty {
                    Text(self.item.note).font(.subheadline).foregroundStyle(Glass.inkSoft).lineLimit(2).multilineTextAlignment(.leading)
                }
                Text(when.isEmpty ? "没定时间" : when).font(.subheadline.weight(.medium)).foregroundStyle(overdue ? tone : Glass.inkSoft)
                StitchLine().padding(.top, Glass.Space.xs)
            }
            .padding(.horizontal, 20)
            .padding(.top, Glass.Space.xl)
            .padding(.bottom, 40)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(.rect)
        }
        .buttonStyle(Jelly(down: 0.985))
        .accessibilityHint("修改")
        .accessibilityIdentifier("todo-lead")
        .overlay(alignment: .top) { AirmailEdge() }
        .clipShape(shape)
        .background { shape.fill(Glass.float.opacity(0.99)).lift(.raised) }
        .place(self.$place)
        .overlay(alignment: .topTrailing) {
            if dated {
                let parts = Calendar.gregorian.dateComponents([.month, .day], from: TodoTime.date(self.item.due))
                Postmark(date: "\(parts.month ?? 0)·\(parts.day ?? 0)", note: "截止").padding(.top, Glass.Space.l)
            }
        }
        // The seal hangs over the lower edge of the letter; the room under it is for that.
        .overlay(alignment: .bottomTrailing) {
            SealButton(text: "完成", label: "做完了", action: self.onDone).offset(x: -14, y: 22)
        }
        .padding(.bottom, Glass.Space.xl)
    }
}

private struct TodoRow: View {
    let item: Todo
    let now: Date
    let showDay: Bool
    let onCheck: () -> Void
    let onOpen: (GrowFrom) -> Void
    @State private var place = CGRect.zero

    var body: some View {
        let done = self.item.done
        let words = todoRowWhen(todoWhen(self.item.due, timed: self.item.timed, now: self.now), showDay: self.showDay)
        HStack(spacing: Glass.Space.m) {
            CheckKey(done: done, label: (done ? "放回去 " : "做完 ") + self.item.title, action: self.onCheck)
            Button { self.onOpen(GrowFrom(rect: self.place)) } label: {
                HStack(spacing: Glass.Space.m) {
                    Text(self.item.title).songLine(self.item.title, 17).strikethrough(done)
                        .foregroundStyle(done ? Glass.inkSoft : Glass.ink)
                        .lineLimit(2).multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if !done, !words.isEmpty {
                        Text(words).font(.subheadline.weight(.medium)).lineLimit(1)
                            .foregroundStyle(todoOverdue(self.item, now: self.now) ? Glass.danger : Glass.inkSoft)
                    }
                }
                .frame(minHeight: 44)
                .contentShape(.rect)
            }
            .buttonStyle(Jelly(down: 0.975))
            .disabled(done)
            .accessibilityHint("修改")
            .accessibilityIdentifier("todo-row")
        }
        .frame(minHeight: 60)
        .padding(.horizontal, Glass.Space.m)
        .padding(.vertical, Glass.Space.s)
        .place(self.$place)
    }
}

/// A round key that is pressed in once the thing is done.
private struct CheckKey: View {
    let done: Bool
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: self.action) {
            EmptyView()
        }
        .buttonStyle(Face(done: self.done))
        .accessibilityLabel(self.label)
    }

    private struct Face: ButtonStyle {
        let done: Bool

        func makeBody(configuration: Configuration) -> some View {
            ZStack {
                Circle().fill(self.done ? Glass.accent : Glass.float)
                Circle().strokeBorder(Glass.accent.opacity(0.45), lineWidth: 1.5)
                if self.done { PocketGlyph("checkmark", 18).foregroundStyle(Glass.onPrimary) }
            }
            .frame(width: 30, height: 30)
            .keyCap(Circle(), edge: Glass.paleEdge, depth: 3, pressed: configuration.isPressed, raised: !self.done)
            .frame(width: 44, height: 44)
            .contentShape(.rect)
        }
    }
}

/// The empty page's one seal, which starts the first to-do.
private struct AddSeal: View {
    let onAdd: (GrowFrom) -> Void
    @State private var place = CGRect.zero

    var body: some View {
        SealButton(text: "新建", label: "记一件") { self.onAdd(GrowFrom(rect: self.place, radius: 34)) }
            .place(self.$place)
    }
}

/// A plain paper key: the page's one seal is on the thing to finish.
private struct AddKey: View {
    let onAdd: (GrowFrom) -> Void
    @State private var place = CGRect.zero

    var body: some View {
        Button { self.onAdd(GrowFrom(rect: self.place, radius: 28)) } label: { EmptyView() }
            .buttonStyle(Face())
            .accessibilityLabel("记一件")
            .place(self.$place)
    }

    private struct Face: ButtonStyle {
        func makeBody(configuration: Configuration) -> some View {
            ZStack {
                Circle().fill(Glass.float)
                Circle().strokeBorder(Glass.gold.opacity(0.6), lineWidth: 1)
                PocketGlyph("plus", 26).foregroundStyle(Glass.accent)
            }
            .frame(width: 56, height: 56)
            .topLight(Circle())
            .keyCap(Circle(), edge: Glass.paleEdge, depth: 4, pressed: configuration.isPressed)
            .contentShape(.circle)
            .squash(configuration.isPressed, to: 0.96)
        }
    }
}

private struct UndoBar: View {
    let words: String
    let onUndo: () -> Void

    var body: some View {
        HStack(spacing: Glass.Space.xs) {
            Text(self.words).font(.subheadline).foregroundStyle(Glass.ink)
            Button(action: self.onUndo) {
                Text("撤销").font(.subheadline.weight(.semibold)).foregroundStyle(Glass.accent)
                    .padding(.horizontal, Glass.Space.m).frame(minHeight: 40).contentShape(.rect)
            }
            .buttonStyle(Jelly())
        }
        .padding(.leading, Glass.Space.l)
        .padding(.trailing, Glass.Space.s)
        .padding(.vertical, Glass.Space.xs)
        .background { Capsule().fill(Glass.float.opacity(0.99)).lift(.raised) }
    }
}
