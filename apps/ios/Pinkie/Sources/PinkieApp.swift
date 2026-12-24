import SwiftUI

@main
struct PinkieApp: App {
    @State private var model = PinkieModel()
    @State private var timetable: TimetableStore
    private let taps: NotificationTaps
    @Environment(\.scenePhase) private var phase

    init() {
        let timetable = TimetableStore()
        self._timetable = State(initialValue: timetable)
        self.taps = NotificationTaps(store: timetable)
        #if DEBUG
        timetable.prepareForTest(ProcessInfo.processInfo.arguments)
        #endif
    }

    var body: some Scene {
        WindowGroup {
            RootView(model: self.model)
                .environment(self.timetable)
                .onChange(of: self.phase) { _, phase in
                    switch phase {
                    case .active:
                        self.model.wake()
                        ClassReminders.schedule(self.timetable.timetable)
                    case .background: PinkieReminders.schedule()
                    default: break
                    }
                }
        }
        .backgroundTask(.appRefresh(PinkieReminders.taskID)) { [model = self.model, timetable = self.timetable] in
            await PinkieReminders.schedule()
            await ClassReminders.schedule(timetable.timetable)
            await ClassReminders.finished()
            await PinkieReminders.look(model)
        }
    }
}

struct RootView: View {
    let model: PinkieModel
    @Environment(TimetableStore.self) private var timetable
    @State private var choosing = false

    var body: some View {
        ZStack {
            Backdrop()
            if self.timetable.shown, self.model.session != nil || self.timetable.alone {
                TimetableView(store: self.timetable) { self.timetable.shown = false }
            } else if self.model.session == nil {
                SignInView(model: self.model)
            } else if self.choosing || self.model.computerId == nil {
                ComputersView(model: self.model, onClose: self.model.computerId == nil ? nil : { self.choosing = false })
            } else {
                HomeView(model: self.model) { self.choosing = true }
            }
        }
        .tint(Glass.accent)
        .foregroundStyle(Glass.ink)
        .onChange(of: self.model.session == nil) { self.choosing = false }
    }
}
