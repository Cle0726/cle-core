import Foundation
import Observation
import UserNotifications

/// The timetable on this phone. It needs neither the network nor the computer.
@MainActor
@Observable
final class TimetableStore {
    private(set) var timetable: Timetable
    /// The timetable page is open.
    var shown = false
    /// The timetable without an account, for its own test.
    private(set) var alone = false
    @ObservationIgnored private let file: URL
    @ObservationIgnored private let onChange: @MainActor (Timetable) -> Void

    init(file: URL = .applicationSupportDirectory.appending(path: "timetable.json"), onChange: @escaping @MainActor (Timetable) -> Void = { ClassReminders.schedule($0) }) {
        self.file = file
        self.onChange = onChange
        self.timetable = (try? JSONDecoder().decode(Timetable.self, from: Data(contentsOf: file))) ?? Timetable()
    }

    func update(_ change: (inout Timetable) -> Void) throws {
        var next = self.timetable
        change(&next)
        guard next != self.timetable else { return }
        try FileManager.default.createDirectory(at: self.file.deletingLastPathComponent(), withIntermediateDirectories: true)
        // Readable before the first unlock after a restart, when a refresh may already run.
        try JSONEncoder().encode(next).write(to: self.file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        self.timetable = next
        self.onChange(next)
    }

    #if DEBUG
    /// UI tests open the timetable directly; `--class-soon` puts a class just after the next reminder.
    func prepareForTest(_ arguments: [String]) {
        guard arguments.contains("--timetable") else { return }
        self.alone = true
        self.shown = true
        if arguments.contains("--no-classes") { try? self.update { $0 = Timetable() } }
        if arguments.contains("--class-soon") {
            let start = Moment(Date()) - -24
            let soon = Course(id: "soon", name: "数据结构", teacher: "周敏", room: "教四-308", day: start.day.weekday, start: clock(start.minute), end: "23:59", mine: true)
            try? self.update { table in
                table.semesterStart = Day(Date()).text
                table.courses.removeAll { $0.id == "soon" }
                table.courses.append(soon)
            }
        }
    }
    #endif
}

/// Says which room to go to before each class. The system delivers these by itself, also after a restart and with
/// the app closed. It keeps at most 64, so the list is topped up whenever the app is opened or refreshed.
@MainActor
enum ClassReminders {
    static let prefix = "class-"
    static let morningPrefix = "morning-"
    static let limit = 24
    static let morningLimit = 10
    private static var working: Task<Void, Never>?

    static func schedule(_ timetable: Timetable) {
        let before = self.working
        self.working = Task {
            await before?.value
            let now = Moment(Date())
            await self.replace(
                with: timetable.reminders(after: now, limit: self.limit),
                mornings: timetable.morningClasses(after: now, limit: self.morningLimit))
        }
    }

    static func finished() async { await self.working?.value }

    private static func replace(with next: [Reminder], mornings: [MorningClass]) async {
        let center = UNUserNotificationCenter.current()
        let old = await withCheckedContinuation { reply in center.getPendingNotificationRequests { reply.resume(returning: $0.map(\.identifier)) } }
        center.removePendingNotificationRequests(withIdentifiers: old.filter { $0.hasPrefix(self.prefix) || $0.hasPrefix(self.morningPrefix) })
        for reminder in next {
            let lesson = reminder.lesson
            let content = UNMutableNotificationContent()
            content.title = lesson.reminderTitle
            content.body = lesson.reminderText
            content.sound = .default
            content.threadIdentifier = "classes"
            content.interruptionLevel = .timeSensitive
            try? await center.add(UNNotificationRequest(identifier: self.prefix + lesson.id, content: content, trigger: UNCalendarNotificationTrigger(dateMatching: self.date(reminder.at), repeats: false)))
        }
        for wake in mornings {
            let content = UNMutableNotificationContent()
            content.title = wake.title
            content.body = wake.text
            content.sound = .default
            content.threadIdentifier = "classes"
            content.interruptionLevel = .timeSensitive
            try? await center.add(UNNotificationRequest(identifier: self.morningPrefix + wake.date, content: content, trigger: UNCalendarNotificationTrigger(dateMatching: self.date(wake.at), repeats: false)))
        }
    }

    static func date(_ moment: Moment) -> DateComponents {
        var date = moment.day.parts
        date.calendar = .gregorian
        date.hour = moment.minute / 60
        date.minute = moment.minute % 60
        return date
    }
}

/// Opens the timetable when a class reminder is tapped, and shows reminders while the app is open.
@MainActor
final class NotificationTaps: NSObject, UNUserNotificationCenterDelegate {
    private let store: TimetableStore

    init(store: TimetableStore) {
        self.store = store
        super.init()
        UNUserNotificationCenter.current().delegate = self
    }

    private nonisolated static func isOurs(_ id: String) -> Bool { id.hasPrefix("class-") || id.hasPrefix("morning-") || id.hasPrefix("school-") }

    // The forms with a completion handler: UIKit wants the answer on the thread it asked on.
    nonisolated func userNotificationCenter(_: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        if Self.isOurs(response.notification.request.identifier) { Task { @MainActor in self.store.shown = true } }
        done()
    }

    nonisolated func userNotificationCenter(_: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done(Self.isOurs(notification.request.identifier) || notification.request.identifier.hasPrefix("todo-") || notification.request.identifier.hasPrefix("brief-") ? [.banner, .list, .sound] : [])
    }
}
