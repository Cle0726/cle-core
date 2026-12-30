import SwiftUI

/// What the editor holds.
struct TodoDraft: Equatable {
    var title = ""
    var note = ""
    /// The start of the day, when one is chosen.
    var date: Date?
    /// Minutes after midnight, when an hour is chosen.
    var time: Int?
    var remind = true

    init() {}

    init(_ item: Todo, calendar: Calendar = .gregorian) {
        self.title = item.title
        self.note = item.note
        if item.due > 0 {
            let at = TodoTime.date(item.due)
            self.date = calendar.startOfDay(for: at)
            if item.timed {
                let parts = calendar.dateComponents([.hour, .minute], from: at)
                self.time = (parts.hour ?? 0) * 60 + (parts.minute ?? 0)
            }
        }
        self.remind = !item.remind.isEmpty || item.due == 0
    }

    /// Read as the phone's own local time.
    func due(calendar: Calendar = .gregorian) -> String {
        guard let date else { return "" }
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        let day = String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
        return self.time.map { day + String(format: " %02d:%02d", $0 / 60, $0 % 60) } ?? day
    }
}

private enum Picking: String, Identifiable {
    case day, clock
    var id: String { self.rawValue }
}

/// Adds a to-do, or changes `item`. A deleted one hands its receipt back for the undo bar.
struct TodoEditor: View {
    let todos: PhoneTodos
    let item: Todo?
    let onDeleted: (TodoReceipt?) -> Void
    let onClose: @MainActor () -> Void

    @State private var draft: TodoDraft
    private let before: TodoDraft
    @State private var picking: Picking?
    @State private var problem: String?
    @State private var saved = 0

    init(todos: PhoneTodos, item: Todo?, onDeleted: @escaping (TodoReceipt?) -> Void, onClose: @escaping @MainActor () -> Void) {
        self.todos = todos
        self.item = item
        self.onDeleted = onDeleted
        self.onClose = onClose
        let before = item.map { TodoDraft($0) } ?? TodoDraft()
        self.before = before
        self._draft = State(initialValue: before)
    }

    var body: some View {
        let calendar = Calendar.gregorian
        let today = calendar.startOfDay(for: Date())
        let tomorrow = calendar.date(byAdding: .day, value: 1, to: today) ?? today
        let date = self.draft.date
        let other = date != nil && date != today && date != tomorrow
        VStack(alignment: .leading, spacing: Glass.Space.m) {
            Text(self.item == nil ? "记一件" : "修改").font(.song(15, .semibold, relativeTo: .subheadline))
                .foregroundStyle(Glass.accent).padding(.top, Glass.Space.s)
                .accessibilityAddTraits(.isHeader)
            self.field("什么事", text: self.$draft.title, limit: 80)
            FlowRow {
                StampChip(words: "不定日期", on: date == nil) { self.draft.date = nil; self.draft.time = nil }
                StampChip(words: "今天", on: date == today) { self.draft.date = today }
                StampChip(words: "明天", on: date == tomorrow) { self.draft.date = tomorrow }
                StampChip(words: other ? self.dayWords(date ?? today) : "选日期", on: other) { self.picking = .day }
            }
            if date != nil {
                FlowRow {
                    StampChip(words: "全天", on: self.draft.time == nil) { self.draft.time = nil }
                    StampChip(words: self.draft.time.map { String(format: "%02d:%02d", $0 / 60, $0 % 60) } ?? "几点", on: self.draft.time != nil) { self.picking = .clock }
                }
                Toggle("到点提醒", isOn: self.$draft.remind)
                    .tint(Glass.accent)
                    .padding(.horizontal, Glass.Space.l)
                    .frame(minHeight: 56)
                    .background(Glass.cell, in: .rect(cornerRadius: Glass.Radius.cell, style: .continuous))
                    .well(RoundedRectangle(cornerRadius: Glass.Radius.cell, style: .continuous))
                    .sensoryFeedback(.selection, trigger: self.draft.remind)
            }
            self.field("备注", text: self.$draft.note, limit: 500)
            Problem(text: self.problem).frame(maxWidth: .infinity)
            HStack(spacing: 10) {
                if self.item != nil {
                    Button { self.remove() } label: { Text("删除").frame(maxWidth: .infinity) }
                        .buttonStyle(QuietPill())
                }
                Button { self.save() } label: { Text("保存").frame(maxWidth: .infinity) }
                    .buttonStyle(MainPill())
                    .disabled(self.draft.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(.top, Glass.Space.xs)
            .shake(self.problem)
        }
        .padding(18)
        .foregroundStyle(Glass.ink)
        .sensoryFeedback(.success, trigger: self.saved)
        .sheet(item: self.$picking) { which in
            DayClockSheet(which: which, date: self.draft.date ?? today, minutes: self.draft.time ?? 18 * 60) { date, minutes in
                if which == .day { self.draft.date = calendar.startOfDay(for: date) } else { self.draft.time = minutes }
            }
        }
    }

    private func dayWords(_ date: Date) -> String {
        let parts = Calendar.gregorian.dateComponents([.month, .day], from: date)
        return "\(parts.month ?? 0)月\(parts.day ?? 0)日"
    }

    private func field(_ label: String, text: Binding<String>, limit: Int) -> some View {
        let shape = RoundedRectangle(cornerRadius: Glass.Radius.cell, style: .continuous)
        return TextField(label, text: text, axis: .vertical)
            .lineLimit(1...4)
            .onChange(of: text.wrappedValue) { _, now in
                if now.utf16.count > limit { text.wrappedValue = String(now.prefix(limit)) }
            }
            .padding(.horizontal, Glass.Space.l)
            .padding(.vertical, 15)
            .background(shape.fill(Glass.cell))
            .overlay(shape.strokeBorder(Glass.ink.opacity(0.2), lineWidth: 1))
            .well(shape)
            .accessibilityLabel(label)
    }

    private func save() {
        do {
            let (due, timed) = try TodoTime.parse(self.draft.due())
            if let item {
                let moved = self.draft.due() != self.before.due()
                let at = moved ? due : item.due, exact = moved ? timed : item.timed
                let remind: [Int64]? = !self.draft.remind ? [] : (!self.before.remind && !moved) ? TodoTime.reminders(at, exact, TodoTime.now()) : nil
                if try self.todos.edit(item.id, title: self.draft.title, due: at, timed: exact, note: self.draft.note, remind: remind) == nil {
                    throw PinkieProblem(text: "这条待办已删除。")
                }
            } else {
                try self.todos.add(self.draft.title, due: due, timed: timed, note: self.draft.note, remind: self.draft.remind ? nil : [])
            }
            self.saved += 1
            self.onClose()
        } catch {
            self.problem = (error as? PinkieProblem)?.text ?? "没有完成，请再试一次。"
        }
    }

    private func remove() {
        guard let item else { return }
        do {
            self.onDeleted(try self.todos.remove(item.id))
            self.onClose()
        } catch {
            self.problem = (error as? PinkieProblem)?.text ?? "没有完成，请再试一次。"
        }
    }

    /// The system's own calendar or wheels, with the same two keys under them.
    private struct DayClockSheet: View {
        let which: Picking
        let done: (Date, Int) -> Void
        @State private var value: Date
        @Environment(\.dismiss) private var dismiss

        init(which: Picking, date: Date, minutes: Int, done: @escaping (Date, Int) -> Void) {
            self.which = which
            self.done = done
            let calendar = Calendar.gregorian
            self._value = State(initialValue: calendar.date(bySettingHour: minutes / 60, minute: minutes % 60, second: 0, of: date) ?? date)
        }

        var body: some View {
            VStack(spacing: Glass.Space.m) {
                if self.which == .day {
                    DatePicker("日期", selection: self.$value, displayedComponents: .date).datePickerStyle(.graphical).labelsHidden()
                } else {
                    DatePicker("时间", selection: self.$value, displayedComponents: .hourAndMinute).datePickerStyle(.wheel).labelsHidden()
                        .environment(\.locale, Locale(identifier: "en_GB"))
                }
                HStack(spacing: 10) {
                    Button { self.dismiss() } label: { Text("取消").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
                    Button {
                        let parts = Calendar.gregorian.dateComponents([.hour, .minute], from: self.value)
                        self.done(self.value, (parts.hour ?? 0) * 60 + (parts.minute ?? 0))
                        self.dismiss()
                    } label: { Text("好").frame(maxWidth: .infinity) }.buttonStyle(MainPill())
                }
            }
            .padding(20)
            .tint(Glass.accent)
            .presentationDetents([.height(self.which == .day ? 500 : 330)])
            .presentationCornerRadius(Glass.Radius.sheet)
            .presentationBackground(Glass.float)
        }
    }
}

/// Stamps laid out in a line that wraps.
struct FlowRow: Layout {
    var spacing: CGFloat = 8
    var lines: CGFloat = 10

    private func arrange(_ width: CGFloat, _ subviews: Subviews) -> (frames: [CGRect], height: CGFloat) {
        var frames: [CGRect] = []
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width {
                x = 0
                y += row + self.lines
                row = 0
            }
            frames.append(CGRect(x: x, y: y, width: size.width, height: size.height))
            x += size.width + self.spacing
            row = max(row, size.height)
        }
        return (frames, y + row)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let width = proposal.width ?? .greatestFiniteMagnitude
        let laid = self.arrange(width, subviews)
        return CGSize(width: proposal.width ?? laid.frames.map(\.maxX).max() ?? 0, height: laid.height)
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        for (view, frame) in zip(subviews, self.arrange(bounds.width, subviews).frames) {
            view.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: ProposedViewSize(frame.size))
        }
    }
}
