import EventKit
import EventKitUI
import SwiftUI

/// The user, not a background job, commits the event in the system editor.
struct PhoneEventEditor: UIViewControllerRepresentable {
    let draft: CalendarDraft
    let finish: @MainActor (Bool) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(finish: self.finish) }

    func makeUIViewController(context: Context) -> EKEventEditViewController {
        let controller = EKEventEditViewController()
        let store = EKEventStore()
        let event = EKEvent(eventStore: store)
        event.title = self.draft.title
        event.startDate = self.draft.begin
        event.endDate = self.draft.end
        controller.eventStore = store
        controller.event = event
        controller.editViewDelegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: EKEventEditViewController, context: Context) {}

    @MainActor final class Coordinator: NSObject, EKEventEditViewDelegate {
        let finish: @MainActor (Bool) -> Void
        init(finish: @escaping @MainActor (Bool) -> Void) { self.finish = finish }
        nonisolated func eventEditViewController(
            _ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction)
        {
            // EventKit's delegate requirement is nonisolated. Only the result crosses to the UI.
            let saved = action == .saved
            Task { @MainActor in self.finish(saved) }
        }
    }
}
