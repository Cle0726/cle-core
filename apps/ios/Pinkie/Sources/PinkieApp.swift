import SwiftUI

@main
struct PinkieApp: App {
    @State private var model = PinkieModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView(model: self.model)
                .onChange(of: self.phase) { _, phase in
                    switch phase {
                    case .active: self.model.wake()
                    case .background: PinkieReminders.schedule()
                    default: break
                    }
                }
        }
        .backgroundTask(.appRefresh(PinkieReminders.taskID)) { [model = self.model] in
            await PinkieReminders.schedule()
            await PinkieReminders.look(model)
        }
    }
}

struct RootView: View {
    let model: PinkieModel
    @State private var choosing = false

    var body: some View {
        ZStack {
            Backdrop()
            if self.model.session == nil {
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
