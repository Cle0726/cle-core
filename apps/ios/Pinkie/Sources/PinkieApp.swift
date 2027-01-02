import SwiftUI

@main
struct PinkieApp: App {
    @State private var model: PinkieModel
    @State private var watch: SchoolWatch
    @State private var timetable: TimetableStore
    private let taps: NotificationTaps
    @Environment(\.scenePhase) private var phase

    init() {
        let timetable = TimetableStore(), model = PinkieModel(), memory = SchoolMemory()
        #if DEBUG
        // UI tests need not wait until the last look is old.
        if ProcessInfo.processInfo.arguments.contains("--look-now") { memory.checkedAt = nil }
        #endif
        model.timetable = timetable
        model.briefing.table = timetable
        model.briefing.schedule()
        self._model = State(initialValue: model)
        self._watch = State(initialValue: SchoolWatch(store: timetable, memory: memory, reader: NoticeReader { try await model.ask($0, $1) }))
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
                .environment(self.watch)
                .onChange(of: self.timetable.timetable) { self.model.briefing.schedule() }
                .onChange(of: self.phase) { _, phase in
                    switch phase {
                    case .active:
                        self.model.wake()
                        ClassReminders.schedule(self.timetable.timetable)
                        PinkieReminders.seen(self.model)
                        Task {
                            await self.watch.check()
                            await self.model.briefing.deliverDueIfNeeded { [model = self.model] in try await model.ask($0, $1) }
                            self.model.briefing.schedule()
                        }
                    case .background:
                        PinkieReminders.schedule()
                        PinkieReminders.seen(self.model)
                    default: break
                    }
                }
        }
        .backgroundTask(.appRefresh(PinkieReminders.taskID)) { [model = self.model, timetable = self.timetable, watch = self.watch] in
            await PinkieReminders.schedule()
            await ClassReminders.schedule(timetable.timetable)
            await ClassReminders.finished()
            await PinkieReminders.look(model)
            await model.briefing.deliverDueIfNeeded { try await model.ask($0, $1) }
            await model.briefing.schedule()
            await TodoNotifications.schedule(model.todos.items)
            // The system gives about half a minute.
            await watch.check(within: 20)
            await ClassReminders.finished()
            await PhoneUpdates.shared.notifyIfNew()
        }
    }
}

struct RootView: View {
    @AppStorage("pinkie.light") private var light = LensLight.folio
    let model: PinkieModel
    @Environment(TimetableStore.self) private var timetable
    @State private var choosing = false
    @State private var letter = LetterFlight()
    @AppStorage("pinkie.letter.read") private var read = false

    var body: some View {
        ZStack {
            if self.model.session != nil {
                PageStack(isOver: self.timetable.shown, onBack: { self.timetable.shown = false }) {
                    PageStack(isOver: self.choosing, onBack: { self.choosing = false }) {
                        // The wallpaper is inside, so the drawer pushes it aside together with the page.
                        RoomShell(model: self.model) {
                            ZStack {
                                HomePaper()
                                HomeView(model: self.model, letter: self.letter) { self.choosing = true }
                            }
                        }
                    } over: {
                        ZStack {
                            Backdrop()
                            ComputersView(model: self.model, letter: self.letter, onClose: { self.choosing = false })
                        }
                    }
                } over: {
                    ZStack {
                        Backdrop(charm: false)
                        TimetableView(store: self.timetable) { self.timetable.shown = false }
                    }
                }
            } else if self.timetable.shown, self.timetable.alone {
                Backdrop(charm: false)
                TimetableView(store: self.timetable) { self.timetable.shown = false }
            } else {
                if self.timetable.shown || self.read { Backdrop() } else { AirMail() }
                if self.read {
                    SignInView(model: self.model, letter: self.letter)
                } else {
                    FirstLetter(returning: false) { self.read = true }
                }
            }
        }
        .overlay { InkArrival() }
        .modifier(UpdateReminder(allowed: self.model.session != nil))
        .environment(\.lensLight, self.light)
        .tint(self.light.accent)
        .foregroundStyle(Glass.ink)
        .onChange(of: self.model.session == nil) { self.choosing = false }
        .task(id: self.model.session?.deviceId) {
            guard self.model.session != nil, self.model.computerId == nil else { return }
            await self.model.autoConnectIfSingleOnline()
        }
        .task(id: self.model.connection == .on ? self.timetable.timetable : nil) {
            guard self.model.connection == .on else { return }
            try? await self.model.cards.syncTimetable(self.timetable.timetable)
        }
    }
}
