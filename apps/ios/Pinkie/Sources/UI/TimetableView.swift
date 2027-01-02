import SwiftUI
import UIKit

let dayNames = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]

func dayName(_ day: Day) -> String { dayNames[day.weekday - 1] }
func shortDate(_ day: Day) -> String { "\(day.parts.month!)/\(day.parts.day!)" }

/// The user's classes. Everything here works without the network and without the computer.
struct TimetableView: View {
    enum Panel: Identifiable {
        case more, setup, new
        case details(Lesson), edit(Lesson), move(Lesson)

        var id: String {
            switch self {
            case .more: "more"
            case .setup: "setup"
            case .new: "new"
            case let .details(lesson): "details-" + lesson.id
            case let .edit(lesson): "edit-" + lesson.id
            case let .move(lesson): "move-" + lesson.id
            }
        }
    }

    let store: TimetableStore
    let onClose: () -> Void
    @Environment(SchoolWatch.self) private var watch
    @State private var panel: Panel?
    @State private var importing = false
    @State private var reviewing: Review?
    @State private var week: Int?
    @AppStorage("pinkie.light") private var light = LensLight.folio
    @Environment(\.colorScheme) private var scheme
    @MainActor private static var papers: [String: UIImage] = [:]

    private var updated: String? {
        if self.watch.checking { return self.store.timetable.courses.isEmpty ? "后台正在自动找课表…" : "正在更新…" }
        guard let at = self.watch.checkedAt.map({ Moment($0) }) else { return nil }
        return (at.day == Day(Date()) ? "" : shortDate(at.day) + " ") + clock(at.minute) + " 更新"
    }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 20)) { time in
            self.page(Moment(time.date))
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            HStack(spacing: 12) {
                RoundButton(icon: "chevron.left", label: "返回", action: self.onClose)
                VStack(alignment: .leading, spacing: 0) {
                    Text("课表").font(.song(22, .bold, relativeTo: .title2)).foregroundStyle(Glass.ink)
                    if self.watch.lostSignIn {
                        Button("教务系统要重新登录") { self.importing = true }.font(.caption).buttonStyle(.plain).foregroundStyle(Glass.accent)
                    } else if self.watch.changed {
                        Button("课表有变动，点这里核对") { self.review() }.font(.caption).buttonStyle(.plain).foregroundStyle(Glass.accent)
                    } else if !self.store.timetable.courses.isEmpty, self.store.timetable.semesterStart == nil || self.store.timetable.needsSlots {
                        Button("补全上课时间") { self.panel = .setup }.font(.caption).buttonStyle(.plain).foregroundStyle(Glass.accent)
                    } else if let line = self.updated {
                        Text(line).font(.caption).foregroundStyle(Glass.inkSoft)
                    }
                }
                Spacer()
                RoundButton(icon: "ellipsis", label: "更多") { self.panel = .more }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
        }
        .sheet(item: self.$panel) { panel in
            TimetablePanel(
                store: self.store,
                panel: panel,
                canRefresh: self.watch.memory.last != nil && !self.watch.checking,
                onPanel: { self.panel = $0 },
                onRefresh: {
                    self.panel = nil
                    Task { await self.watch.check(force: true) }
                },
                onImport: {
                    self.panel = nil
                    self.importing = true
                })
        }
        .fullScreenCover(isPresented: self.$importing) {
            SchoolsView(store: self.store, watch: self.watch, onClose: { self.importing = false }, onDone: { needsSetup in
                self.importing = false
                if needsSetup {
                    Task {
                        // One sheet at a time: the import page has to be gone first.
                        try? await Task.sleep(for: .milliseconds(600))
                        self.panel = .setup
                    }
                }
            })
        }
        .fullScreenCover(item: self.$reviewing) { review in
            ZStack {
                Backdrop()
                SchoolSiteView(store: self.store, watch: self.watch, school: review.school, adapter: review.adapter, onBack: { self.reviewing = nil }, onDone: { _ in self.reviewing = nil })
            }
            .foregroundStyle(Glass.ink)
            .tint(Glass.accent)
        }
        .task { Self.darkForTest() }
        .task(id: self.store.timetable.courses.isEmpty) { if !self.store.timetable.courses.isEmpty { await PinkieReminders.ask() } }
    }

    /// The simulator does not always take the appearance a UI test asks for.
    private static func darkForTest() {
        #if DEBUG
            guard ProcessInfo.processInfo.arguments.contains("--dark") else { return }
            for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
                scene.windows.forEach { $0.overrideUserInterfaceStyle = .dark }
            }
        #endif
    }

    /// Behind the section numbers the picture fades into its own paper colour, so that they stay readable.
    private var quietMargin: some View {
        // The same two layers as the backdrop, so that no edge shows where the wash ends.
        ZStack {
            LinearGradient(colors: self.light.sky, startPoint: .top, endPoint: .bottom)
            if let paper = Self.paper(self.light.artwork) {
                Image(uiImage: paper).resizable().interpolation(.high).opacity(self.scheme == .dark ? 0.105 : 1)
            }
        }
        .mask {
            LinearGradient(
                stops: [.init(color: .black.opacity(0.94), location: 0), .init(color: .black.opacity(0.82), location: 0.6), .init(color: .clear, location: 1)],
                startPoint: .leading, endPoint: .trailing)
        }
        .frame(width: 84)
        .frame(maxWidth: .infinity, alignment: .leading)
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    /// The colour of the paper at each height, taken from a stretch of the picture where nothing is painted.
    private static func paper(_ name: String) -> UIImage? {
        if let known = self.papers[name] { return known }
        guard let art = UIImage(named: name)?.cgImage,
              let column = art.cropping(to: CGRect(x: art.width * 55 / 100, y: 0, width: max(1, art.width / 32), height: art.height)),
              let small = CGContext(
                  data: nil, width: 1, height: 64, bitsPerComponent: 8, bytesPerRow: 4,
                  space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { return nil }
        small.interpolationQuality = .high
        small.draw(column, in: CGRect(x: 0, y: 0, width: 1, height: 64))
        let paper = small.makeImage().map { UIImage(cgImage: $0) }
        self.papers[name] = paper
        return paper
    }

    private struct Review: Identifiable {
        var school: School
        var adapter: SchoolAdapter
        var id: String { self.school.id + self.adapter.script }
    }

    /// Straight to the school the change came from.
    private func review() {
        let last = self.watch.memory.last
        if let school = (try? SchoolScripts.schools())?.first(where: { $0.id == last?.id }), let adapter = school.adapters.first(where: { $0.script == last?.script }) {
            self.reviewing = Review(school: school, adapter: adapter)
        } else {
            self.importing = true
        }
    }

    @ViewBuilder
    private func page(_ now: Moment) -> some View {
        let saved = self.store.timetable
        // Until the user says which week it is, the classes still show, as the first week.
        let table = saved.week(of: now.day) == nil ? saved.starting(so: 1, today: now.day) : saved
        let thisWeek = min(max(table.week(of: now.day) ?? 1, 1), table.totalWeeks)
        let week = min(self.week ?? thisWeek, table.totalWeeks)
        if saved.courses.isEmpty {
            VStack(spacing: 12) {
                if self.watch.checking {
                    HStack(spacing: 10) {
                        ProgressView().tint(Glass.accent)
                        Text("正在后台自动找课表，找到后会自动导入并提醒你")
                            .font(.subheadline)
                            .foregroundStyle(Glass.inkSoft)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    .cell()
                }
                Button { self.importing = true } label: { Text("从学校导入").frame(maxWidth: .infinity) }.buttonStyle(MainPill())
            }
            // Low on the page: the middle belongs to the picture.
            .padding(.horizontal, 28)
            .padding(.bottom, 56)
            .frame(maxWidth: 480, maxHeight: .infinity, alignment: .bottom)
            .frame(maxWidth: .infinity)
        } else {
            ScrollView {
                VStack(spacing: 8) {
                    if let lesson = saved.next(now) { NextLessonCard(lesson: lesson, now: now) { self.panel = .details(lesson) } }
                    HStack {
                        self.step("chevron.left", "上一周", week > 1) { self.week = week - 1 }
                        Button(week == thisWeek ? "第 \(week) 周 · 本周" : "第 \(week) 周") { self.week = nil }
                            .buttonStyle(.plain)
                            .font(.song(17, .bold, relativeTo: .headline))
                            .foregroundStyle(Glass.ink)
                            .frame(width: 150)
                            .accessibilityHint("回到本周")
                        self.step("chevron.right", "下一周", week < table.totalWeeks) { self.week = week + 1 }
                    }
                    WeekGrid(table: table, week: week, today: now.day, light: self.light) { self.panel = .details($0) }
                        // Past this size a name no longer fits a column. Opening a class shows it full size.
                        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
                }
                .padding(.horizontal, 12)
                .padding(.bottom, 24)
            }
            .background { self.quietMargin }
        }
    }

    private func step(_ icon: String, _ label: String, _ on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { PocketGlyph(icon, 22).foregroundStyle(Glass.accent).frame(width: 44, height: 44).contentShape(.rect) }
            .buttonStyle(.plain).disabled(!on).opacity(on ? 1 : 0.32).accessibilityLabel(label)
    }
}

/// Where to be next, as a split stationery ticket, matching Android.
struct NextLessonCard: View {
    let lesson: Lesson
    let now: Moment
    let action: () -> Void

    private var line: String {
        if let starts = self.lesson.startsAt, starts <= self.now { return "正在上课" }
        let day = self.lesson.day == self.now.day ? "今天" : self.lesson.day == self.now.day + 1 ? "明天" : dayName(self.lesson.day)
        return "下一节 · \(day) \(self.lesson.start.map(clock) ?? "")"
    }

    var body: some View {
        let who = [self.lesson.room.isEmpty ? "" : self.lesson.course.name, self.lesson.course.teacher]
            .filter { !$0.isEmpty }
            .joined(separator: " · ")
        Button(action: self.action) {
            HStack(spacing: 0) {
                VStack(alignment: .leading, spacing: Glass.Space.xs) {
                    Text(self.line)
                        .font(.song(14, .bold, relativeTo: .subheadline))
                        .tracking(1)
                        .foregroundStyle(Glass.accent)
                    Text(self.lesson.room.isEmpty ? self.lesson.course.name : self.lesson.room)
                        .songLine(self.lesson.room.isEmpty ? self.lesson.course.name : self.lesson.room, 24, .bold, relativeTo: .title2)
                        .foregroundStyle(Glass.ink)
                    if !who.isEmpty {
                        Text(who).font(.footnote).foregroundStyle(Glass.inkSoft)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 20)
                .padding(.vertical, Glass.Space.l)

                VStack(spacing: 2) {
                    Text("\(self.lesson.day.parts.day ?? 0)")
                        .font(.song(28, .bold, relativeTo: .title))
                        .foregroundStyle(Glass.accent)
                    Text(dayName(self.lesson.day))
                        .font(.caption.weight(.medium))
                        .foregroundStyle(Glass.inkSoft)
                }
                .frame(width: 76)
                .frame(maxHeight: .infinity)
                .overlay(alignment: .leading) {
                    Canvas { context, size in
                        var dash = Path()
                        dash.move(to: CGPoint(x: 0.5, y: Glass.Space.s))
                        dash.addLine(to: CGPoint(x: 0.5, y: max(Glass.Space.s, size.height - Glass.Space.s)))
                        context.stroke(dash, with: .color(Glass.gold.opacity(0.55)), style: StrokeStyle(lineWidth: 1, dash: [4, 4]))
                    }
                    .frame(width: 1)
                    .accessibilityHidden(true)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .letterPaper()
            .contentShape(.rect)
        }
        .buttonStyle(Jelly(down: 0.98))
    }
}

/// Which rows of the grid a class covers; one with its own time takes the sections it overlaps.
func rows(of lesson: Lesson, in table: Timetable) -> ClosedRange<Int> {
    if let from = lesson.from { return from...max(from, lesson.to ?? from) }
    guard let start = lesson.start else { return 1...1 }
    let end = lesson.end ?? start + 45
    let slots = table.slots(on: lesson.day)
    let touched = slots.filter { (minutes($0.end) ?? 0) > start && (minutes($0.start) ?? .max) < end }.map(\.number)
    if let first = touched.min(), let last = touched.max() { return first...last }
    // Between or after the sections: beside the nearest earlier one.
    let row = slots.filter { (minutes($0.start) ?? .max) <= start }.map(\.number).max() ?? 1
    return row...row
}

struct PlacedLesson: Identifiable {
    var lesson: Lesson
    var rows: ClosedRange<Int>
    var id: String { self.lesson.id }
}

/// Classes that overlap, together, so that none hides another.
func sideBySide(_ lessons: [PlacedLesson]) -> [[PlacedLesson]] {
    var groups: [[PlacedLesson]] = []
    for item in lessons.sorted(by: { $0.rows.lowerBound < $1.rows.lowerBound }) {
        if let open = groups.last, open.contains(where: { $0.rows.upperBound >= item.rows.lowerBound }) { groups[groups.count - 1].append(item) } else { groups.append([item]) }
    }
    return groups
}

private struct WeekGrid: View {
    let table: Timetable
    let week: Int
    let today: Day
    let light: LensLight
    let onOpen: (Lesson) -> Void
    /// Grows with the text size chosen on the phone, so that two lines of a name still fit one section.
    @ScaledMetric(relativeTo: .caption) private var height: CGFloat = 66

    // Blue, rose, leaf, lilac, sand and sea: same stationery palette and top accent edge as Android.
    private static let tints: [Color] = [
        Glass.both(0xD6E1EE, 0x3E4F63), Glass.both(0xEED6DB, 0x63404A), Glass.both(0xDBEDD4, 0x46603F),
        Glass.both(0xDFD6EF, 0x4E4068), Glass.both(0xECDFD3, 0x5E4D41), Glass.both(0xD5E9EE, 0x385863),
    ]
    private static let edges: [Color] = [
        Glass.both(0x7FA3C8, 0x7FA3C8), Glass.both(0xC4808F, 0xC4808F), Glass.both(0x8FBF7E, 0x8FBF7E),
        Glass.both(0x9A84C9, 0x9A84C9), Glass.both(0xBE9B80, 0xBE9B80), Glass.both(0x7FB5C2, 0x7FB5C2),
    ]

    private var firstTint: Int {
        switch self.light {
        case .folio: 0
        case .mist: 3
        case .pine: 5
        case .iris: 1
        }
    }

    var body: some View {
        let days = self.table.days(of: self.week)
        // The weekend takes room only when something happens on it.
        let shown = days.filter { day in day.weekday <= 5 || self.table.courses.contains { $0.day >= 6 } || !self.table.lessons(on: day).isEmpty }
        let slots = self.table.slots(on: days.first ?? self.today)
        let covered = days.flatMap { self.table.lessons(on: $0) + self.table.cancelled(on: $0) }.map { rows(of: $0, in: self.table).upperBound }
        let count = max(slots.map(\.number).max() ?? 0, covered.max() ?? 0, 1)
        VStack(spacing: Glass.Space.xs) {
            HStack(spacing: 0) {
                Color.clear.frame(width: 34, height: 1)
                ForEach(shown, id: \.self) { day in
                    let isToday = day == self.today
                    VStack(spacing: 1) {
                        Text(dayName(day).replacingOccurrences(of: "周", with: ""))
                            .font(.song(12, .bold, relativeTo: .caption))
                        Text(shortDate(day)).font(.system(size: 11))
                    }
                    .foregroundStyle(isToday ? Glass.onPrimary : Glass.inkSoft)
                    .padding(.vertical, Glass.Space.xs)
                    .frame(maxWidth: .infinity)
                    .background(isToday ? Glass.accent : .clear, in: .rect(cornerRadius: Glass.Radius.paper, style: .continuous))
                    .padding(.horizontal, 1.5)
                }
            }
            HStack(alignment: .top, spacing: 0) {
                VStack(spacing: 0) {
                    ForEach(1...count, id: \.self) { row in
                        VStack(spacing: 1) {
                            Text("\(row)").font(.caption.weight(.medium)).foregroundStyle(Glass.ink)
                            if let slot = slots.first(where: { $0.number == row }) {
                                Text(slot.start).font(.system(size: 9)).foregroundStyle(Glass.inkSoft).lineLimit(1)
                            }
                        }
                        .frame(width: 34, height: self.height)
                    }
                }
                ForEach(shown, id: \.self) { day in self.column(day, count) }
            }
        }
        .padding(.horizontal, Glass.Space.xs)
        .padding(.vertical, Glass.Space.s)
        .letterPaper()
    }

    private func column(_ day: Day, _ count: Int) -> some View {
        let off = self.table.cancelled(on: day)
        let groups = sideBySide((self.table.lessons(on: day) + off).map { PlacedLesson(lesson: $0, rows: rows(of: $0, in: self.table)) })
        return ZStack(alignment: .top) {
            Color.clear
            ForEach(groups.indices, id: \.self) { at in
                HStack(alignment: .top, spacing: 2) {
                    ForEach(groups[at]) { item in
                        self.cell(item.lesson, item.rows, off: off.contains(item.lesson)).padding(.top, CGFloat(item.rows.lowerBound - 1) * self.height)
                    }
                }
            }
        }
        .padding(.horizontal, 1.5)
        .frame(maxWidth: .infinity)
        .frame(height: CGFloat(count) * self.height)
        .background(day == self.today ? Glass.accent.opacity(0.06) : .clear, in: .rect(cornerRadius: Glass.Radius.paper, style: .continuous))
    }

    private func cell(_ lesson: Lesson, _ rows: ClosedRange<Int>, off: Bool) -> some View {
        var names: [String] = []
        for course in self.table.courses where !names.contains(course.name) { names.append(course.name) }
        let at = ((names.firstIndex(of: lesson.course.name) ?? 0) + self.firstTint) % Self.tints.count
        let tint = Self.tints[at]
        let edge = Self.edges[at]
        return Button { self.onOpen(lesson) } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(lesson.course.name)
                    .songLine(lesson.course.name, 12, .bold, relativeTo: .caption)
                    .foregroundStyle(Glass.ink)
                    .lineLimit(rows.count == 1 ? 2 : 4)
                Text(lesson.room)
                    .font(.system(size: 11))
                    .foregroundStyle(Glass.ink.opacity(0.82))
                    .lineLimit(rows.count == 1 ? 1 : 3)
            }
            .strikethrough(off)
            .multilineTextAlignment(.leading)
            .padding(.horizontal, 5)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(tint)
            .overlay(alignment: .top) { Rectangle().fill(edge).frame(height: 2) }
            .clipShape(.rect(cornerRadius: 3, style: .continuous))
            .opacity(off ? 0.45 : 1)
        }
        .buttonStyle(.plain)
        .frame(height: CGFloat(rows.count) * self.height - 3)
        .padding(.vertical, 1.5)
        .accessibilityElement(children: .combine)
    }
}
