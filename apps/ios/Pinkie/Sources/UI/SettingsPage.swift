import SwiftUI

/// A page of its own over the home screen: back at the top, one subject below. It can be pulled off
/// from the left edge, follows the finger and springs back if let go early.
struct HomeSubpage<Content: View>: View {
    let title: String
    let onBack: () -> Void
    @ViewBuilder let content: Content
    @GestureState(resetTransaction: Transaction(animation: .spring(response: 0.3, dampingFraction: 0.85))) private var pulled: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        ZStack {
            HomePaper()
            VStack(spacing: 0) {
                HStack(spacing: 12) {
                    RoundButton(icon: "chevron.left", label: "返回", action: self.onBack)
                    Text(self.title).font(.title2.weight(.semibold))
                    Spacer()
                }
                .frame(height: 64)
                .padding(.horizontal, 16)
                ScrollView {
                    VStack(spacing: 12) { self.content }.padding(.horizontal, 16).padding(.bottom, 24)
                }
                .scrollBounceBehavior(.basedOnSize)
            }
        }
        .contentShape(.rect)
        .offset(x: motionShift(self.pulled, still: self.still))
        .simultaneousGesture(DragGesture(minimumDistance: 16, coordinateSpace: .global)
            .updating(self.$pulled) { value, pulled, _ in
                if value.startLocation.x < 32 { pulled = max(0, value.translation.width) }
            }
            .onEnded { value in
                if value.startLocation.x < 32, value.predictedEndTranslation.width > 140 { self.onBack() }
            })
        .accessibilityAddTraits(.isModal)
        .accessibilityAction(.escape, self.onBack)
    }
}

struct SettingsPage: View {
    let model: PinkieModel
    let onMemory: () -> Void
    let onBack: () -> Void
    @State private var doing = Doing()
    @State private var saving = ""
    @State private var confirming = false
    @State private var guide = false
    @State private var readDevice: String?
    private var host: String? { self.model.connection == .on ? self.model.computerId : nil }

    var body: some View {
        HomeSubpage(title: "设置", onBack: self.onBack) {
            VStack(spacing: 0) {
                self.accessRow
                RowDivider()
                self.switchRow("每日早晚报", on: self.model.cards.briefing) { try await self.model.cards.setBriefing($0) }
            }
            .cell()
            VStack(spacing: 0) {
                self.row("手机记忆", action: self.onMemory)
                RowDivider()
                self.row("使用引导") { self.guide = true }
            }
            .cell()
            Problem(text: self.doing.problem)
        }
        .fullScreenCover(isPresented: self.$guide) {
            FirstLetter(returning: true) { self.guide = false }
        }
        .task(id: self.host) {
            self.readDevice = nil
            self.confirming = false
            guard let host = self.host else { return }
            try? await self.model.cards.refreshTrust()
            if !Task.isCancelled { self.readDevice = host }
        }
        .task { try? await self.model.cards.refreshBriefing() }
    }

    private func row(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).frame(maxWidth: .infinity, alignment: .leading).padding(16).contentShape(.rect)
        }
        .buttonStyle(RowPress())
    }

    private var accessRow: some View {
        let ready = self.host != nil && self.readDevice == self.host
        let full = ready ? self.model.cards.fullTrust : nil
        return VStack(alignment: .leading, spacing: 0) {
            self.switchRow("完全访问", on: full) { wanted in
                if wanted {
                    self.confirming = true
                } else {
                    try await self.model.cards.setFullTrust(false)
                }
            }
            if self.confirming {
                // Said at the moment it matters, not on the page all the time.
                VStack(alignment: .leading, spacing: 10) {
                    Text("发送、删除等操作也不再问你。").font(.subheadline)
                    HStack(spacing: 10) {
                        Button { self.confirming = false } label: { Text("取消").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
                        Button {
                            self.confirming = false
                            self.saving = "完全访问"
                            self.doing.run { try await self.model.cards.setFullTrust(true) }
                        } label: { Text("开启").frame(maxWidth: .infinity) }.buttonStyle(MainPill())
                    }
                }
                .padding(.horizontal, 16).padding(.bottom, 14)
            }
            if self.host == nil {
                Text("连接电脑后可设置").font(.footnote).foregroundStyle(Glass.inkSoft).padding(.horizontal, 16).padding(.bottom, 14)
            } else if ready, full == nil, !self.doing.busy {
                Button("读取失败，点此重试") {
                    self.doing.run { try await self.model.cards.refreshTrust() }
                }
                .font(.footnote).foregroundStyle(Glass.inkSoft).padding(.horizontal, 16).padding(.bottom, 14)
            }
        }
    }

    /// Unknown until the computer says: no switch rather than a wrong one, in a row of the same height.
    private func switchRow(_ title: String, on: Bool?, set: @escaping @MainActor (Bool) async throws -> Void) -> some View {
        HStack {
            Text(title).accessibilityHidden(on != nil)
            Spacer()
            // Spins until the computer answers.
            if self.doing.busy, self.saving == title { ProgressView().controlSize(.small).padding(.trailing, 6) }
            if let on {
                Toggle(title, isOn: Binding(get: { on }, set: { next in
                    self.saving = title
                    self.doing.run { try await set(next) }
                }))
                    .labelsHidden()
                    .tint(Glass.accent)
                    .disabled(self.doing.busy)
                    .sensoryFeedback(.selection, trigger: on)
            }
        }
        .padding(.horizontal, 16)
        .frame(height: 54)
    }
}

struct LookPage: View {
    let onBack: () -> Void

    var body: some View {
        HomeSubpage(title: "外观", onBack: self.onBack) {
            VStack(spacing: 0) {
                SkinRow()
                RowDivider()
                PhotoRow()
            }
            .cell()
        }
    }
}
