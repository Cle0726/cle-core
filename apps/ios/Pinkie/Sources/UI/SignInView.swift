import SwiftUI

struct SignInView: View {
    let model: PinkieModel
    @State private var name = ""
    @State private var password = ""
    @State private var doing = Doing()
    @FocusState private var onPassword: Bool

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                Avatar(size: 96).padding(.top, 88)
                Text("碧琪").font(.largeTitle.weight(.semibold)).padding(.bottom, 20)
                Field(label: "账号", text: self.$name)
                    .textContentType(.username)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.next)
                    .onSubmit { self.onPassword = true }
                Field(label: "密码", text: self.$password, secure: true)
                    .textContentType(.password)
                    .focused(self.$onPassword)
                    .submitLabel(.go)
                    .onSubmit(self.submit)
                Problem(text: self.doing.problem)
                Button(action: self.submit) { Text(self.doing.busy ? "登录中…" : "登录").frame(maxWidth: .infinity) }
                    .buttonStyle(MainPill())
                    .disabled(self.doing.busy)
            }
            .padding(.horizontal, 28)
            .frame(maxWidth: 460)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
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
                    if self.model.computers?.isEmpty == true { Text("在电脑的碧琪里登录同一个账号").foregroundStyle(Glass.inkSoft).padding(8) }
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
                if self.onClose == nil {
                    Button("退出登录") { self.doing.run { await self.model.signOut() } }.foregroundStyle(Glass.inkSoft).frame(maxWidth: .infinity, minHeight: 44)
                }
            }
            .padding(.horizontal, 16)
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
