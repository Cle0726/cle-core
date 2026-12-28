import Foundation
import UserNotifications

@MainActor
enum TodoNotifications {
    private static var working: Task<Void, Never>?

    static func schedule(_ items: [Todo], switched: Bool = false) {
        let previous = self.working
        self.working = Task {
            await previous?.value
            let center = UNUserNotificationCenter.current()
            let pending = await withCheckedContinuation { reply in
                center.getPendingNotificationRequests { reply.resume(returning: $0.map(\.identifier)) }
            }
            center.removePendingNotificationRequests(withIdentifiers: pending.filter { $0.hasPrefix("todo-") })
            if switched {
                let ids = await withCheckedContinuation { reply in
                    center.getDeliveredNotifications { reply.resume(returning: $0.map(\.request.identifier)) }
                }
                center.removeDeliveredNotifications(withIdentifiers: ids.filter { $0.hasPrefix("todo-") })
            }
            let now = TodoTime.now()
            let times = items.filter { !$0.done }.flatMap { row in row.remind.filter { $0 > now }.map { ($0, row) } }
            for (at, row) in times.sorted(by: { $0.0 < $1.0 }).prefix(20) {
                let content = UNMutableNotificationContent()
                content.title = row.title
                content.body = [TodoTime.format(row.due, row.timed), row.note].filter { !$0.isEmpty }.joined(separator: " · ")
                content.sound = .default
                content.interruptionLevel = .timeSensitive
                let id = "todo-\(row.id)-\(at)"
                let delta = TodoTime.date(at).timeIntervalSinceNow
                guard delta > 0 else { continue }
                let trigger = UNTimeIntervalNotificationTrigger(timeInterval: delta, repeats: false)
                try? await center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
            }
        }
    }

    static func delivered() async -> Set<String> {
        let ids: [String] = await withCheckedContinuation { reply in
            UNUserNotificationCenter.current().getDeliveredNotifications { reply.resume(returning: $0.map(\.request.identifier)) }
        }
        return Set(ids)
    }

    static func filter(_ card: PinkieCard, items: [Todo], delivered: Set<String>) -> PinkieCard? {
        guard card.what == .notice, let at = card.at else { return card }
        let lines = card.body.components(separatedBy: "\n")
        let kept = lines.filter { line in
            !items.contains { row in
                guard let time = row.remind.last(where: { $0 <= at }), delivered.contains("todo-\(row.id)-\(time)") else { return false }
                return row.due > 0 ? line.hasPrefix(row.title + "：") && line.contains("截止") : line == row.title + (row.note.isEmpty ? "" : "（\(row.note)）")
            }
        }
        if kept.isEmpty { return nil }
        if kept.count == lines.count { return card }
        var result = card
        result.title = "\(kept.count) 件事快到时间了"
        result.body = kept.joined(separator: "\n")
        return result
    }
}
