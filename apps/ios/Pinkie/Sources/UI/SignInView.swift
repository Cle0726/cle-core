import SwiftUI

/// The name, written by Pinkie's own pointer, over a small card with the two fields.
struct SignInView: View {
    private enum Target { case name, password }

    let model: PinkieModel
    @State private var name = ""
    @State private var password = ""
    @State private var doing = Doing()
    @FocusState private var typing: Target?

    var body: some View {
        VStack(spacing: 0) {
            // Takes what the card and the keyboard leave, and shrinks with it.
            Wordmark()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .contentShape(.rect)
                .onTapGesture { self.typing = nil }
            self.card
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 16)
        .frame(maxWidth: 460)
        .frame(maxWidth: .infinity)
    }

    private var card: some View {
        VStack(spacing: 0) {
            self.row("账号", .name) {
                TextField("", text: self.$name)
                    .textContentType(.username)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.next)
                    .onSubmit { self.typing = .password }
            }
            RowDivider()
            self.row("密码", .password) {
                SecureField("", text: self.$password)
                    .textContentType(.password)
                    .submitLabel(.go)
                    .onSubmit(self.submit)
            }
            // The line for a problem is always there, so the fields do not jump when one appears.
            Color.clear.frame(height: 34).overlay { Problem(text: self.doing.problem).lineLimit(2).minimumScaleFactor(0.8) }
            Button(action: self.submit) { Text(self.doing.busy ? "登录中…" : "登录").frame(maxWidth: .infinity, minHeight: 58) }
                .buttonStyle(MainPill())
                .disabled(self.doing.busy)
        }
        .padding(.horizontal, 22)
        .padding(.top, 8)
        .padding(.bottom, 20)
        .background(Glass.cell, in: .rect(cornerRadius: 34, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 34, style: .continuous).strokeBorder(Glass.edge, lineWidth: 1))
    }

    /// A line of the card: the label on the left, what is typed on the right.
    private func row(_ label: String, _ target: Target, @ViewBuilder input: () -> some View) -> some View {
        HStack(spacing: 16) {
            Text(label).font(.subheadline.weight(.medium)).foregroundStyle(Glass.inkSoft).accessibilityHidden(true)
            input()
                .font(.title3)
                .multilineTextAlignment(.trailing)
                .focused(self.$typing, equals: target)
                .accessibilityLabel(label)
        }
        .frame(minHeight: 60)
        .contentShape(.rect)
        .onTapGesture { self.typing = target }
    }

    private func submit() {
        self.doing.run { try await self.model.signIn(username: self.name, password: self.password) }
    }
}

/// The user's computers. With just one online there is nothing to choose, so it connects by itself.
struct ComputersView: View {
    let model: PinkieModel
    let onClose: (() -> Void)?
    @State private var doing = Doing()
    @State private var asked = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 12) {
                    if let onClose { RoundButton(icon: "chevron.left", label: "返回", action: onClose) }
                    Text("我的电脑").font(.title2.weight(.semibold))
                }
                .frame(height: 56)
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array((self.model.computers ?? []).enumerated()), id: \.element.id) { index, computer in
                        if index > 0 { RowDivider() }
                        self.row(computer)
                    }
                    if self.model.computers?.isEmpty == true { Text("在电脑的 Pinkie 里登录同一个账号").foregroundStyle(Glass.inkSoft).padding(8) }
                    if self.model.computers == nil || self.doing.busy {
                        HStack(spacing: 10) {
                            ProgressView()
                            Text("正在连接电脑").foregroundStyle(Glass.inkSoft)
                        }
                        .padding(8)
                    }
                }
                .padding(.vertical, 4)
                .frame(maxWidth: .infinity, alignment: .leading)
                .glass(.rect(cornerRadius: Glass.Radius.card, style: .continuous))
                Problem(text: self.doing.problem).frame(maxWidth: .infinity)
            }
            .padding(.horizontal, 16)
        }
        // At the bottom of the screen, where computers arriving in the list cannot push it.
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if self.onClose == nil {
                Button("退出登录") { self.doing.run { await self.model.signOut() } }.foregroundStyle(Glass.inkSoft).frame(maxWidth: .infinity, minHeight: 44)
            }
        }
        .task {
            while !Task.isCancelled {
                // A computer that signs in while this page is open shows up by itself.
                try? await self.model.refreshComputers()
                let online = (self.model.computers ?? []).filter { $0.online == true }
                if !self.asked, self.onClose == nil, !online.isEmpty {
                    self.asked = true
                    if online.count == 1 { self.connect(online[0]) }
                }
                try? await Task.sleep(for: .seconds(4))
            }
        }
    }

    private func row(_ computer: PinkieDevice) -> some View {
        let online = computer.online == true
        let current = self.model.computerId == computer.id && self.model.connection == .on
        return Button {
            if current { self.onClose?() } else { self.connect(computer) }
        } label: {
            HStack(spacing: 12) {
                Circle().fill(online ? Glass.good : Glass.inkSoft.opacity(0.4)).frame(width: 9, height: 9)
                VStack(alignment: .leading, spacing: 2) {
                    Text(computer.name).font(.headline)
                    Text(online ? "在线" : "离线").font(.footnote).foregroundStyle(Glass.inkSoft)
                }
                Spacer()
                if online { Text(current ? "已连接" : "连接").font(.subheadline.weight(.semibold)).foregroundStyle(Glass.accent) }
            }
            .padding(16)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(!online || self.doing.busy)
    }

    private func connect(_ computer: PinkieDevice) {
        self.doing.run {
            try await self.model.connect(computer)
            self.onClose?()
        }
    }
}
