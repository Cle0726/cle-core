import BackgroundTasks
import UIKit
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

    /// Marks everything so far as seen, when the app comes to the screen and when it leaves. The extra time
    /// lets that finish after the app is gone.
    static func seen(_ model: PinkieModel) {
        let extra = ExtraTime()
        Task {
            await model.markEventsSeen()
            extra.end()
        }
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

/// A little more time from the system after the app has left the screen.
@MainActor
private final class ExtraTime {
    private var id = UIBackgroundTaskIdentifier.invalid

    init() { self.id = UIApplication.shared.beginBackgroundTask { [weak self] in self?.end() } }

    func end() {
        guard self.id != .invalid else { return }
        UIApplication.shared.endBackgroundTask(self.id)
        self.id = .invalid
    }
}
