import SwiftUI

struct TimetablePanel: View {
    let store: TimetableStore
    let panel: TimetableView.Panel
    var canRefresh = false
    let onPanel: (TimetableView.Panel?) -> Void
    var onRefresh: () -> Void = {}
    let onImport: () -> Void
    @State private var problem: String?

    var body: some View {
        switch self.panel {
        case .more:
            PaneSheet(title: "课表") {
                VStack(spacing: 6) {
                    if self.canRefresh {
                        PanelRow(title: "立即更新课表", action: self.onRefresh)
                    }
                    PanelRow(title: "从学校导入", action: self.onImport)
                    PanelRow(title: "手动加课") { self.onPanel(.new) }
                    PanelRow(title: "时间和提醒") { self.onPanel(.setup) }
                }
            }
            .presentationDetents([.medium])
        case .setup: SetupPanel(table: self.store.timetable, today: Day(Date()), failed: self.problem) { next in self.save { $0 = next } }
        case .new:
            CoursePanel(table: self.store.timetable, course: nil, failed: self.problem, onDelete: nil) { course in
                self.save { table in
                    table.courses.append(course)
                    if table.slots.isEmpty { table.slots = usualSlots }
                }
            }
        case let .edit(lesson):
            CoursePanel(table: self.store.timetable, course: lesson.course, failed: self.problem, onDelete: {
                self.save { table in
                    table.courses.removeAll { $0.id == lesson.course.id }
                    table.changes.removeAll { $0.course == lesson.course.id }
                }
            }, onSave: { course in self.save { table in table.courses = table.courses.map { $0.id == course.id ? course : $0 } } })
        case let .move(lesson): MovePanel(table: self.store.timetable, lesson: lesson, failed: self.problem) { change in self.save { $0.change(change) } }
        case let .details(lesson): self.details(lesson)
        }
    }

    private func save(_ change: (inout Timetable) -> Void) {
        do {
            try self.store.update(change)
            self.onPanel(nil)
        } catch { self.problem = "没有保存成功，请再试一次。" }
    }

    private func details(_ lesson: Lesson) -> some View {
        let hours = lesson.start.map { start in lesson.end.map { "\(clock(start))–\(clock($0))" } ?? clock(start) }
        let sections = lesson.from.map { from in (lesson.to ?? from) == from ? "\(from)" : "\(from)-\(lesson.to!)" }
        return PaneSheet(title: lesson.course.name) {
            VStack(spacing: 0) {
                self.fact("时间", ["\(shortDate(lesson.day)) \(dayName(lesson.day))", hours].compactMap(\.self).joined(separator: " · "))
                if let sections { self.fact("节次", sections) }
                if !lesson.room.isEmpty { self.fact("教室", lesson.room) }
                if !lesson.course.teacher.isEmpty { self.fact("老师", lesson.course.teacher) }
                if !lesson.course.weeks.isEmpty { self.fact("周次", "\(weeksText(lesson.course.weeks)) 周") }
            }
            .cell()
            HStack(spacing: 8) {
                if self.store.timetable.isChanged(lesson) {
                    Button { self.save { $0.restore(lesson.course.id, lesson.planned.text) } } label: { Text("恢复这天的课").frame(maxWidth: .infinity) }
                } else {
                    Button { self.save { $0.change(DayChange(course: lesson.course.id, date: lesson.planned.text)) } } label: { Text("这天停课").frame(maxWidth: .infinity) }
                    Button { self.onPanel(.move(lesson)) } label: { Text("这天调课").frame(maxWidth: .infinity) }
                }
                Button("修改") { self.onPanel(.edit(lesson)) }
            }
            .buttonStyle(QuietPill())
            Problem(text: self.problem)
        }
        .presentationDetents([.medium])
    }

    private func fact(_ name: String, _ value: String) -> some View {
        HStack(alignment: .top) {
            Text(name).foregroundStyle(Glass.inkSoft)
            Spacer(minLength: 16)
            Text(value).multilineTextAlignment(.trailing)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }
}

struct PanelRow: View {
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: self.action) { Text(self.title).frame(maxWidth: .infinity, alignment: .leading).padding(16).cell() }.buttonStyle(.plain)
    }
}

/// Fields that may be taller than the screen, above a button that always stays in reach.
private struct PanelForm<Fields: View>: View {
    let title: String
    let problem: String?
    var onDelete: (() -> Void)?
    let onSave: () -> Void
    @ViewBuilder let fields: Fields

    var body: some View {
        PaneSheet(title: self.title) {
            ScrollView { VStack(alignment: .leading, spacing: 10) { self.fields } }.scrollBounceBehavior(.basedOnSize)
            Problem(text: self.problem)
            HStack(spacing: 8) {
                if let onDelete { Button("删除", action: onDelete).buttonStyle(QuietPill()) }
                Button(action: self.onSave) { Text("保存").frame(maxWidth: .infinity) }.buttonStyle(MainPill())
            }
        }
        .presentationDetents([.large])
    }
}

private struct StepRow: View {
    let name: String
    let value: String
    var range: ClosedRange<Int>
    @Binding var number: Int

    var body: some View {
        HStack(spacing: 0) {
            Text(self.name)
            Spacer()
            self.button("minus", "减", self.number > self.range.lowerBound) { self.number -= 1 }
            Text(self.value).font(.headline).monospacedDigit().frame(minWidth: 88)
            self.button("plus", "加", self.number < self.range.upperBound) { self.number += 1 }
        }
        .padding(.leading, 16)
        .padding(.trailing, 6)
        .frame(minHeight: 50)
    }

    private func button(_ icon: String, _ word: String, _ on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { PocketGlyph(icon, 22).frame(width: 44, height: 44).contentShape(.rect) }
            .buttonStyle(.plain).disabled(!on).opacity(on ? 1 : 0.3).accessibilityLabel("\(self.name) \(word)")
    }
}

private struct SectionRows: View {
    let last: Int
    @Binding var from: Int
    @Binding var to: Int

    var body: some View {
        StepRow(name: "从第几节", value: "\(self.from)", range: 1...max(self.last, self.from), number: self.$from)
            .onChange(of: self.from) { self.to = max(self.to, self.from) }
        StepRow(name: "到第几节", value: "\(self.to)", range: self.from...max(self.last, self.to, self.from), number: self.$to)
    }
}

private struct CoursePanel: View {
    let table: Timetable
    let failed: String?
    let onDelete: (() -> Void)?
    let onSave: (Course) -> Void
    @State private var course: Course
    @State private var from: Int
    @State private var to: Int
    @State private var weeks: String
    @State private var problem: String?
    private let isNew: Bool

    init(table: Timetable, course: Course?, failed: String?, onDelete: (() -> Void)?, onSave: @escaping (Course) -> Void) {
        self.table = table
        self.failed = failed
        self.onDelete = onDelete
        self.onSave = onSave
        self.isNew = course == nil
        let start = course ?? Course(id: UUID().uuidString, name: "", day: 1, mine: true)
        self._course = State(initialValue: start)
        self._from = State(initialValue: start.from ?? 1)
        self._to = State(initialValue: start.to ?? start.from ?? 2)
        self._weeks = State(initialValue: weeksText(start.weeks.isEmpty ? Array(1...table.totalWeeks) : start.weeks))
    }

    var body: some View {
        PanelForm(title: self.isNew ? "加课" : "修改课程", problem: self.problem ?? self.failed, onDelete: self.onDelete, onSave: self.save) {
            Field(label: "课名", text: self.$course.name)
            Field(label: "教室", text: self.$course.room)
            Field(label: "老师", text: self.$course.teacher)
            Picker("星期", selection: self.$course.day) { ForEach(1...7, id: \.self) { Text(dayNames[$0 - 1].dropFirst()).tag($0) } }.pickerStyle(.segmented)
            if self.course.start == nil {
                VStack(spacing: 0) { SectionRows(last: self.table.lastSection, from: self.$from, to: self.$to) }.cell()
            } else {
                HStack(spacing: 8) {
                    Field(label: "8:00", text: Binding(get: { self.course.start ?? "" }, set: { self.course.start = $0 }))
                    Field(label: "9:40", text: Binding(get: { self.course.end ?? "" }, set: { self.course.end = $0 }))
                }
            }
            Text("周次").font(.subheadline.weight(.medium)).foregroundStyle(Glass.inkSoft).padding([.leading, .top], 4)
            Field(label: "1-16", text: self.$weeks)
        }
    }

    private func save() {
        var next = self.course
        next.name = next.name.trimmingCharacters(in: .whitespaces)
        next.room = next.room.trimmingCharacters(in: .whitespaces)
        next.teacher = next.teacher.trimmingCharacters(in: .whitespaces)
        if next.name.isEmpty { return self.problem = "请填课名" }
        guard let weeks = parseWeeks(self.weeks) else { return self.problem = "周次请写成 1-16 或 1-8,10" }
        if next.start != nil, minutes(next.start) == nil || minutes(next.end) == nil { return self.problem = "时间请写成 8:00" }
        next.weeks = weeks
        if next.start == nil {
            next.from = self.from
            next.to = self.to
        }
        self.onSave(next)
    }
}

private struct MovePanel: View {
    let table: Timetable
    let lesson: Lesson
    let failed: String?
    let onSave: (DayChange) -> Void
    @State private var day: Int
    @State private var from: Int
    @State private var to: Int
    @State private var room: String

    init(table: Timetable, lesson: Lesson, failed: String?, onSave: @escaping (DayChange) -> Void) {
        self.table = table
        self.lesson = lesson
        self.failed = failed
        self.onSave = onSave
        self._day = State(initialValue: lesson.day.number)
        self._from = State(initialValue: lesson.from ?? 1)
        self._to = State(initialValue: lesson.to ?? lesson.from ?? 1)
        self._room = State(initialValue: lesson.room)
    }

    var body: some View {
        let day = Day(number: self.day)
        PanelForm(title: "\(self.lesson.course.name) 调到", problem: self.failed, onSave: {
            self.onSave(DayChange(course: self.lesson.course.id, date: self.lesson.planned.text, newDate: day.text, from: self.from, to: self.to, room: self.room.trimmingCharacters(in: .whitespaces)))
        }, fields: {
            VStack(spacing: 0) {
                StepRow(name: "日期", value: "\(shortDate(day)) \(dayName(day))", range: (self.lesson.day.number - 180)...(self.lesson.day.number + 180), number: self.$day)
                SectionRows(last: self.table.lastSection, from: self.$from, to: self.$to)
            }
            .cell()
            Field(label: "教室", text: self.$room)
        })
    }
}

private struct SetupPanel: View {
    let failed: String?
    let onSave: (Timetable) -> Void
    @State private var table: Timetable
    @State private var week: Int
    @State private var problem: String?
    private let today: Day
    private let known: Int?

    init(table: Timetable, today: Day, failed: String?, onSave: @escaping (Timetable) -> Void) {
        var start = table
        if start.slots.isEmpty { start.slots = usualSlots }
        self._table = State(initialValue: start)
        self.failed = failed
        self.onSave = onSave
        self.today = today
        self.known = table.week(of: today)
        // Before the semester the week is below 1; the date stays unless the user changes it.
        self._week = State(initialValue: self.known.flatMap { $0 <= table.totalWeeks ? $0 : nil } ?? 1)
    }

    var body: some View {
        PanelForm(title: "时间和提醒", problem: self.problem ?? self.failed, onSave: self.save) {
            VStack(spacing: 0) {
                StepRow(name: "这周是", value: self.week >= 1 ? "第 \(self.week) 周" : "还有 \(1 - self.week) 周开学", range: min(-20, self.week)...self.table.totalWeeks, number: self.$week)
                StepRow(name: "学期共", value: "\(self.table.totalWeeks) 周", range: max(self.week, 1)...60, number: self.$table.totalWeeks)
            }
            .cell()
            Text("上课前几分钟提醒").font(.subheadline.weight(.medium)).foregroundStyle(Glass.inkSoft).padding([.leading, .top], 4)
            Picker("上课前几分钟提醒", selection: self.$table.remindBefore) { ForEach([0, 10, 20, 30, 60], id: \.self) { Text($0 == 0 ? "不提醒" : "\($0)").tag($0) } }.pickerStyle(.segmented)
            Text("每节课的时间").font(.subheadline.weight(.medium)).foregroundStyle(Glass.inkSoft).padding([.leading, .top], 4)
            ForEach(self.$table.slots, id: \.number) { $slot in
                HStack(spacing: 8) {
                    Text("\(slot.number)").font(.headline).frame(width: 28)
                    Field(label: "8:00", text: $slot.start)
                    Field(label: "8:45", text: $slot.end)
                }
            }
            HStack(spacing: 20) {
                Button("加一节") { self.table.slots.append(TimeSlot(number: (self.table.slots.map(\.number).max() ?? 0) + 1, start: "", end: "")) }
                if self.table.slots.count > 1 { Button("去掉最后一节") { self.table.slots.removeLast() } }
            }
            .font(.subheadline.weight(.semibold))
            .padding(4)
        }
    }

    private func save() {
        for slot in self.table.slots {
            guard let start = minutes(slot.start), let end = minutes(slot.end), end > start else { return self.problem = "第 \(slot.number) 节的时间请写成 8:00" }
        }
        self.onSave(self.week == self.known ? self.table : self.table.starting(so: self.week, today: self.today))
    }
}
