import SwiftUI

/// Slides in under the top bar when there is a newer version, without taking over: the page under it keeps
/// working. Swipe it up or put it off, and that version does not come back.
struct UpdateReminder: ViewModifier {
    /// Only over the signed-in pages, never over the welcome or the sign-in form.
    private let allowed: Bool
    private let updates: PhoneUpdates
    @State private var drag: CGFloat = 0
    @Environment(\.scenePhase) private var phase
    @Environment(\.openURL) private var openURL

    init(allowed: Bool, updates: PhoneUpdates = .shared) {
        self.allowed = allowed
        self.updates = updates
    }

    private var shown: Bool { self.allowed && self.updates.banner }

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .top) {
                ZStack {
                    if self.shown, let release = self.updates.available {
                        self.card(release)
                            .padding(.horizontal, 12)
                            .padding(.top, 64)
                            // Follows the finger upwards; let go early and it comes back.
                            .offset(y: min(0, self.drag))
                            .gesture(DragGesture()
                                .onChanged { self.drag = $0.translation.height }
                                .onEnded { value in
                                    if value.translation.height < -36 || value.predictedEndTranslation.height < -140 {
                                        self.updates.later()
                                    }
                                    withAnimation(.spring(response: 0.3, dampingFraction: 0.7)) { self.drag = 0 }
                                })
                            .transition(.move(edge: .top).combined(with: .opacity))
                    }
                }
                .animation(.spring(response: 0.45, dampingFraction: 0.8), value: self.shown)
            }
            .task(id: self.phase) {
                if self.phase == .active { await self.updates.checkIfDue() }
            }
    }

    private func card(_ release: PhoneRelease) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("新版本 \(release.version)").font(.headline).foregroundStyle(Glass.ink)
            ForEach(Array(release.notes.prefix(3).enumerated()), id: \.offset) { _, note in
                Text(note).font(.footnote).foregroundStyle(Glass.inkSoft).lineLimit(1)
            }
            HStack(spacing: 10) {
                Button { self.updates.later() } label: { Text("以后再说").frame(maxWidth: .infinity) }
                    .buttonStyle(QuietPill())
                Button {
                    self.openURL(self.updates.routes.page(release.version))
                    self.updates.later()
                } label: { Text("打开下载页").frame(maxWidth: .infinity) }
                    .buttonStyle(MainPill())
            }
        }
        .padding(16)
        .frame(maxWidth: 520, alignment: .leading)
        .glass(RoundedRectangle(cornerRadius: Glass.Radius.card, style: .continuous))
    }
}

/// The settings line: the current version, a dot when there is a newer one, and a check on tap.
struct UpdateRow: View {
    private let updates: PhoneUpdates
    @State private var showing = false

    init(updates: PhoneUpdates = .shared) {
        self.updates = updates
    }

    var body: some View {
        Button(action: self.tap) {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("检查更新").font(.body).foregroundStyle(Glass.ink)
                    Text(self.detail).font(.footnote).foregroundStyle(Glass.inkSoft)
                }
                Spacer(minLength: 0)
                if self.updates.available != nil {
                    Circle().fill(Glass.danger).frame(width: 9, height: 9).accessibilityLabel("有新版本")
                }
                if self.updates.status == .checking {
                    ProgressView()
                } else {
                    PocketGlyph("chevron.right", 16).foregroundStyle(Glass.inkSoft)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .sheet(isPresented: self.$showing) {
            if let release = self.updates.available {
                UpdateSheet(release: release, page: self.updates.routes.page(release.version), installed: self.updates.installed)
            }
        }
    }

    private var detail: String {
        switch self.updates.status {
        case .checking: "正在检查…"
        case .upToDate: "\(self.updates.installed) 已是最新版本"
        case let .failed(problem): problem.words
        case .idle: self.updates.available.map { "有新版本 \($0.version)" } ?? "当前版本 \(self.updates.installed)"
        }
    }

    private func tap() {
        if self.updates.available != nil {
            self.showing = true
            return
        }
        Task {
            await self.updates.check(manual: true)
            if self.updates.available != nil { self.showing = true }
        }
    }
}

private struct UpdateSheet: View {
    let release: PhoneRelease
    let page: URL
    let installed: String
    // Fileprivate, so the row above can still make one.
    @Environment(\.dismiss) fileprivate var dismiss
    @Environment(\.openURL) fileprivate var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("新版本 \(self.release.version)").font(.title3.weight(.semibold)).foregroundStyle(Glass.ink)
            if !self.release.notes.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(self.release.notes.enumerated()), id: \.offset) { _, note in
                        Text(note).font(.callout).foregroundStyle(Glass.ink)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .cell()
            }
            Text("当前 \(self.installed)").font(.footnote).foregroundStyle(Glass.inkSoft)
            HStack(spacing: 10) {
                Button { self.dismiss() } label: { Text("以后再说").frame(maxWidth: .infinity) }
                    .buttonStyle(QuietPill())
                Button {
                    self.openURL(self.page)
                    self.dismiss()
                } label: { Text("打开下载页").frame(maxWidth: .infinity) }
                    .buttonStyle(MainPill())
            }
        }
        .padding(20)
        .presentationDetents([.medium])
        .presentationDragIndicator(.visible)
    }
}
