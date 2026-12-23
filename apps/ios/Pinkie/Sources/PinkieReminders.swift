import BackgroundTasks
import UserNotifications

/// Tells the user that a task finished or that Pinkie is waiting for an answer. Without a push service iOS
/// decides when a sleeping app may look, so this is best effort; it is exact while the app is still awake.
@MainActor
enum PinkieReminders {
    static let taskID = "cv.cle0726.pinkie.reminders"

    static func ask() async { _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) }

    static func schedule() {
        let request = BGAppRefreshTaskRequest(identifier: self.taskID)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 5 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }

    static func look(_ model: PinkieModel) async {
        guard let events = try? await model.newEvents() else { return }
        for event in events {
            let content = UNMutableNotificationContent()
            content.title = event.title
            content.body = event.body ?? ""
            content.sound = .default
            try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "event-\(event.seq)", content: content, trigger: nil))
        }
    }
}
