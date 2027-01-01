import SwiftUI
import UIKit

/// Slides in under the top bar when there is a newer version, without taking over: the page under it keeps
/// working. Swipe it up or put it off, and that version does not come back.
struct UpdateReminder: ViewModifier {
    /// Only over the signed-in pages, never over the welcome or the sign-in form.
    private let allowed: Bool
    private let updates: PhoneUpdates
    @State private var drag: CGFloat = 0
    @State private var reading: PhoneRelease?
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
                            // Follows the finger upwards; let go early and it comes back. Ahead of the card's own
                            // tap, or a swipe that starts on the words goes nowhere.
                            .offset(y: min(0, self.drag))
                            .highPriorityGesture(DragGesture(minimumDistance: 10)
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
            .sheet(item: self.$reading) { release in
                UpdateSheet(
                    release: release, page: self.updates.routes.page(release.version), installed: self.updates.installed,
                    onDone: { self.updates.later() })
            }
    }

    /// One line, so the page under it stays in view; a tap shows what changed.
    private func card(_ release: PhoneRelease) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) {
                self.title(release).fixedSize()
                Spacer(minLength: 4)
                self.buttons(release)
            }
            // Large text gets the buttons on a line of their own.
            VStack(alignment: .leading, spacing: 8) {
                self.title(release)
                HStack(spacing: 8) { self.buttons(release) }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .frame(maxWidth: 520, alignment: .leading)
        .contentShape(.rect)
        .onTapGesture { self.reading = release }
        .glass(RoundedRectangle(cornerRadius: Glass.Radius.card, style: .continuous))
    }

    private func title(_ release: PhoneRelease) -> some View {
        Text("新版本 \(release.version)").font(.subheadline.weight(.semibold)).foregroundStyle(Glass.ink).lineLimit(1)
    }

    @ViewBuilder private func buttons(_ release: PhoneRelease) -> some View {
        Button("以后再说") { self.updates.later() }
            .buttonStyle(QuietPill())
            .fixedSize()
        Button("下载") {
            self.openURL(self.updates.routes.page(release.version))
            self.updates.later()
        }
        .buttonStyle(MainPill())
        .fixedSize()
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
            .padding(16)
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
    /// What the reminder does when its sheet is answered; the settings line has nothing to add.
    var onDone: () -> Void = {}
    @State private var copiedSource = false
    // Fileprivate, so the views above can still make one.
    @Environment(\.dismiss) fileprivate var dismiss
    @Environment(\.openURL) fileprivate var openURL

    var body: some View {
        ZStack {
            Glass.base.ignoresSafeArea()
            HomePaper(charm: false)
            VStack(spacing: 0) {
                HStack(spacing: 0) {
                    RoundButton(icon: "chevron.left", label: "返回") { self.dismiss() }
                    PageTitle(title: "更新", english: "Parcel")
                        .padding(.horizontal, Glass.Space.m)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(.horizontal, Glass.Space.l)
                .padding(.top, Glass.Space.m)
                .padding(.bottom, Glass.Space.s)

                ScrollView {
                    VStack(spacing: Glass.Space.xl) {
                        UpdateParcel(version: self.release.version)
                        VStack(alignment: .leading, spacing: Glass.Space.s) {
                            Text("新版本 \(self.release.version)")
                                .font(.song(20, .bold, relativeTo: .title3))
                                .foregroundStyle(Glass.ink)
                            Text("当前 \(self.installed)")
                                .font(.footnote)
                                .foregroundStyle(Glass.inkSoft)
                            if !self.release.notes.isEmpty {
                                StitchLine().padding(.vertical, Glass.Space.xs)
                                ForEach(Array(self.release.notes.enumerated()), id: \.offset) { _, note in
                                    Text("· \(note)")
                                        .font(.song(15, relativeTo: .callout))
                                        .foregroundStyle(Glass.ink)
                                }
                            }
                            StitchLine().padding(.vertical, Glass.Space.xs)
                            Text("iOS 暂不支持 App 内直接覆盖安装。点下方去官网国内直连下载，或添加 SideStore / AltStore 订阅源一键更新；不要卸载旧版，聊天记录与课表都会保留。")
                                .font(.footnote)
                                .foregroundStyle(Glass.inkSoft)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(20)
                        .letterPaper()

                        HStack(spacing: 10) {
                            Button {
                                self.onDone()
                                self.dismiss()
                            } label: { Text("以后再说").frame(maxWidth: .infinity) }
                                .buttonStyle(QuietPill())
                            Button {
                                self.openURL(self.page)
                                self.onDone()
                                self.dismiss()
                            } label: { Text("打开下载页").frame(maxWidth: .infinity) }
                                .buttonStyle(MainPill())
                        }

                        Button {
                            UIPasteboard.general.string = UpdateRoutes.altStoreSource
                            self.copiedSource = true
                        } label: {
                            Text(self.copiedSource ? "已复制 SideStore / AltStore 订阅源地址" : "复制 SideStore / AltStore 订阅源地址")
                                .font(.footnote)
                                .foregroundStyle(Glass.primary)
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(.horizontal, Glass.Space.l)
                    .padding(.vertical, Glass.Space.l)
                }
                .scrollBounceBehavior(.basedOnSize)
            }
        }
        .presentationDetents([.fraction(0.78), .large])
        .presentationDragIndicator(.visible)
    }
}

/// The wrapped kraft parcel tied with a ribbon bow and a tilted address label, as on Android.
private struct UpdateParcel: View {
    let version: String

    var body: some View {
        let kraft = Glass.both(0xEBD5B8, 0x705565)
        let shape = RoundedRectangle(cornerRadius: Glass.Radius.paper, style: .continuous)
        ZStack(alignment: .topLeading) {
            shape.fill(kraft).lift(.resting)
            Canvas { context, size in
                let center = CGPoint(x: size.width / 2, y: size.height / 2)
                let tied = Glass.primary.opacity(0.8)
                var across = Path()
                across.move(to: CGPoint(x: 0, y: center.y))
                across.addLine(to: CGPoint(x: size.width, y: center.y))
                context.stroke(across, with: .color(tied), lineWidth: 5)

                var down = Path()
                down.move(to: CGPoint(x: center.x, y: 0))
                down.addLine(to: CGPoint(x: center.x, y: size.height))
                context.stroke(down, with: .color(tied), lineWidth: 5)

                for side in [-1.0, 1.0] {
                    let s = CGFloat(side)
                    var loop = Path()
                    loop.move(to: center)
                    loop.addCurve(
                        to: center,
                        control1: CGPoint(x: center.x + 34 * s, y: center.y - 34),
                        control2: CGPoint(x: center.x + 45 * s, y: center.y + 20))
                    loop.addLine(to: CGPoint(x: center.x + 13 * s, y: center.y + 22))
                    context.stroke(loop, with: .color(Glass.primary), style: StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round))
                }
            }
            .clipShape(shape)
            .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 2) {
                Text("SUPER PINKIE")
                    .font(.system(size: 10, weight: .medium))
                    .tracking(0.6)
                    .foregroundStyle(Glass.inkSoft)
                Text(self.version)
                    .font(.song(15, .bold, relativeTo: .subheadline))
                    .foregroundStyle(Glass.ink)
            }
            .padding(Glass.Space.s)
            .frame(maxWidth: 124, alignment: .leading)
            .letterPaper()
            .rotationEffect(.degrees(-5))
            .padding(Glass.Space.l)
        }
        .frame(maxWidth: 280)
        .aspectRatio(1.28, contentMode: .fit)
    }
}
