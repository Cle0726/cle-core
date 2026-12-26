import SwiftUI

/// The serif wordmark above the sign-in card. What was typed is kept for the
/// scene, so a trip to the mail app loses nothing; passwords are never stored.
struct SignInView: View {
    private enum Step: String { case signIn, email, code, forgot, sent }

    private enum Target { case account, password, email, invite, code, nickname, newPassword }

    let model: PinkieModel
    let letter: LetterFlight
    @SceneStorage("pinkie.signin.step") private var step = Step.signIn
    @SceneStorage("pinkie.signin.account") private var account = ""
    @SceneStorage("pinkie.signin.email") private var email = ""
    @SceneStorage("pinkie.signin.invite") private var invite = ""
    @SceneStorage("pinkie.signin.code") private var code = ""
    @SceneStorage("pinkie.signin.nickname") private var nickname = ""
    @SceneStorage("pinkie.signin.resendAt") private var resendAt = 0.0
    @State private var password = ""
    @State private var newPassword = ""
    @State private var open = false
    @State private var doing = Doing()
    @FocusState private var typing: Target?

    var body: some View {
        VStack(spacing: 0) {
            // Takes what the card and the keyboard leave, and shrinks with it.
            GeometryReader { space in
                let points = min(space.size.height * 0.62, space.size.width / 3.55, 96)
                Group {
                    if points > 14 {
                        RibbonTitle(cue: "\(self.step)", points: points, working: self.doing.busy)
                            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { self.letter.from = $0 }
                    } else {
                        Color.clear
                    }
                }
                .offset(y: min(space.size.height * 0.09, 32))
                .frame(width: space.size.width, height: space.size.height)
                .contentShape(.rect)
                .onTapGesture { self.typing = nil }
            }
            self.card
            self.links.frame(height: 40)
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 4)
        .frame(maxWidth: 460)
        .frame(maxWidth: .infinity)
        .task { self.open = await self.model.accounts.signupOpen() }
        // Signed in: the next time this page shows it starts empty.
        .onDisappear(perform: self.forgetTyped)
    }

    private var card: some View {
        VStack(spacing: 0) {
            switch self.step {
            case .signIn:
                VStack(alignment: .leading, spacing: 6) {
                    Text("欢迎回来").font(.custom("Songti SC", size: 26).weight(.semibold))
                    Text("用电脑上的账号登录，自动连接。").font(.subheadline).foregroundStyle(Glass.inkSoft)
                }.frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 18)
                Divider()
                self.signInRows
            case .email: self.emailRows
            case .code: self.codeRows
            case .forgot: self.forgotRows
            case .sent: Text("去邮箱里点链接").font(.title3.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 100)
            }
            // The line for a problem is always there, so the fields do not jump when one appears.
            Color.clear.frame(height: self.step == .signIn ? 34 : 28).overlay { Problem(text: self.doing.problem).lineLimit(2).minimumScaleFactor(0.8) }
            Button(action: self.main) { Text(self.mainTitle).frame(maxWidth: .infinity, minHeight: self.step == .signIn ? 58 : 50) }
                .buttonStyle(MainPill())
                .disabled(self.doing.busy || !self.ready)
                .shake(self.doing.problem)
        }
        .padding(.horizontal, 22)
        .padding(.top, 6)
        .padding(.bottom, self.step == .signIn ? 20 : 14)
        .glass(.rect(cornerRadius: 36, style: .continuous))
    }

    @ViewBuilder private var signInRows: some View {
        self.row("账号或邮箱", .account, height: 60) {
            TextField("", text: self.$account)
                .textContentType(.username)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.next)
                .onSubmit { self.typing = .password }
        }
        RowDivider()
        self.row("密码", .password, height: 60) {
            SecureField("", text: self.$password)
                .textContentType(.password)
                .submitLabel(.go)
                .onSubmit(self.signIn)
        }
    }

    @ViewBuilder private var emailRows: some View {
        self.title("注册", back: .signIn)
        self.emailRow(next: true)
        RowDivider()
        self.row("邀请码", .invite) {
            TextField("", text: self.$invite)
                .keyboardType(.asciiCapable)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.go)
                .onSubmit(self.sendCode)
        }
    }

    /// Rows are lower from here on: three of them and the button still clear the keyboard on a small phone.
    @ViewBuilder private var codeRows: some View {
        self.title("注册", back: .email)
        self.row("验证码", .code, trailing: AnyView(self.resend)) {
            TextField("", text: self.$code)
                .textContentType(.oneTimeCode)
                .keyboardType(.asciiCapable)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.next)
                .onSubmit { self.typing = .nickname }
                .onChange(of: self.code) { _, typed in
                    let clean = String(typed.filter { !$0.isWhitespace }.prefix(6))
                    if clean != typed { self.code = clean }
                }
        }
        RowDivider()
        self.row("名字", .nickname) {
            TextField("选填", text: self.$nickname)
                .textContentType(.name)
                .submitLabel(.next)
                .onSubmit { self.typing = .newPassword }
                .onChange(of: self.nickname) { _, typed in
                    if typed.count > 20 { self.nickname = String(typed.prefix(20)) }
                }
        }
        RowDivider()
        self.row("密码", .newPassword) {
            SecureField("8–64 位", text: self.$newPassword)
                // UI tests pass "-pinkie.noStrongPassword": the offered password covers the field and swallows typing.
                .textContentType(UserDefaults.standard.bool(forKey: "pinkie.noStrongPassword") ? .oneTimeCode : .newPassword)
                .submitLabel(.go)
                .onSubmit(self.register)
        }
    }

    @ViewBuilder private var forgotRows: some View {
        self.title("找回密码", back: .signIn)
        self.emailRow(next: false)
    }

    private func emailRow(next: Bool) -> some View {
        self.row("邮箱", .email) {
            TextField("", text: self.$email)
                .textContentType(.emailAddress)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(next ? .next : .go)
                .onSubmit { if next { self.typing = .invite } else { self.sendLink() } }
        }
    }

    private var resend: some View {
        TimelineView(.periodic(from: .now, by: 1)) { clock in
            let left = max(0, Int((self.resendAt - clock.date.timeIntervalSince1970).rounded(.up)))
            Button(left > 0 ? "\(left) 秒" : "重发", action: self.sendCode)
                .font(.subheadline.weight(.semibold))
                .buttonStyle(.plain)
                .foregroundStyle(left > 0 ? Glass.inkSoft : Glass.ink)
                .disabled(left > 0 || self.doing.busy)
                .frame(minWidth: 40, minHeight: 44)
        }
        .fixedSize()
    }

    @ViewBuilder private var links: some View {
        HStack(spacing: 12) {
            switch self.step {
            case .signIn:
                if self.open { self.link("注册") { self.go(.email) } }
                self.link("忘记密码") {
                    if self.email.isEmpty, self.account.contains("@") { self.email = self.account }
                    self.go(.forgot)
                }
            case .code:
                Text("没收到？这个邮箱可能注册过").font(.footnote).foregroundStyle(Glass.inkSoft)
                self.link("去登录") {
                    self.account = self.email
                    self.go(.signIn)
                }
            default:
                EmptyView()
            }
        }
    }

    private func link(_ text: String, action: @escaping () -> Void) -> some View {
        Button(action: action) { Text(text).font(.subheadline.weight(.semibold)).padding(.horizontal, 8).frame(minHeight: 40).contentShape(.rect) }
            .buttonStyle(.plain)
    }

    /// The head of the steps that are not signing in: back, and what this is.
    private func title(_ text: String, back: Step) -> some View {
        HStack(spacing: 4) {
            Button { self.go(back) } label: { PocketGlyph("chevron.left", 15).font(.body.weight(.semibold)).frame(width: 36, height: 42, alignment: .leading).contentShape(.rect) }
                .buttonStyle(.plain)
                .accessibilityLabel("上一步")
            Text(text).font(.headline)
            Spacer()
        }
    }

    /// A line of the card: the label on the left, what is typed on the right.
    private func row(_ label: String, _ target: Target, height: CGFloat = 50, trailing: AnyView? = nil, @ViewBuilder input: () -> some View) -> some View {
        HStack(spacing: 16) {
            Text(label).font(.subheadline.weight(.medium)).foregroundStyle(Glass.inkSoft).accessibilityHidden(true)
            input()
                .font(.title3)
                .multilineTextAlignment(.trailing)
                .focused(self.$typing, equals: target)
                .accessibilityLabel(label)
            if let trailing { trailing }
        }
        .frame(minHeight: height)
        .contentShape(.rect)
        .onTapGesture { self.typing = target }
    }

    private var mainTitle: String {
        switch self.step {
        case .signIn: self.doing.busy ? "登录中…" : "登录"
        case .email: self.doing.busy ? "发送中…" : "发验证码"
        case .code: self.doing.busy ? "注册中…" : "注册并登录"
        case .forgot: self.doing.busy ? "发送中…" : "发邮件"
        case .sent: "返回登录"
        }
    }

    private var ready: Bool {
        switch self.step {
        case .signIn, .sent: true
        case .email: !self.email.isEmpty && !self.invite.isEmpty
        case .code: self.code.count == 6 && (8...64).contains(self.newPassword.count)
        case .forgot: !self.email.isEmpty
        }
    }

    private func main() {
        switch self.step {
        case .signIn: self.signIn()
        case .email: self.sendCode()
        case .code: self.register()
        case .forgot: self.sendLink()
        case .sent: self.go(.signIn)
        }
    }

    private func go(_ next: Step) {
        self.doing.clear()
        self.typing = nil
        self.step = next
    }

    private func signIn() {
        self.doing.run { try await self.model.signIn(username: self.account, password: self.password) }
    }

    private func sendCode() {
        guard !self.email.isEmpty, !self.invite.isEmpty else { return }
        self.doing.run {
            let wait = try await self.model.accounts.signupCode(email: self.email, invite: self.invite)
            self.resendAt = Date().timeIntervalSince1970 + Double(wait)
            self.code = ""
            self.step = .code
        }
    }

    private func register() {
        guard self.step == .code, self.ready else { return }
        self.doing.run {
            let mail = self.email.trimmingCharacters(in: .whitespaces)
            do {
                try await self.model.accounts.signup(email: mail, code: self.code, password: self.newPassword, name: self.nickname, invite: self.invite)
            } catch let problem as PinkieProblem where problem.code == "EMAIL_TAKEN" {
                self.account = mail
                self.step = .signIn
                throw problem
            }
            // The account exists from here on, so a sign-in that fails must land on a filled-in card.
            self.account = mail
            self.password = self.newPassword
            self.step = .signIn
            try await self.model.signIn(username: mail, password: self.password)
        }
    }

    private func sendLink() {
        guard !self.email.isEmpty else { return }
        self.doing.run {
            try await self.model.accounts.passwordCode(email: self.email)
            self.step = .sent
        }
    }

    private func forgetTyped() {
        guard self.model.session != nil else { return }
        self.step = .signIn
        self.account = ""
        self.email = ""
        self.invite = ""
        self.code = ""
        self.nickname = ""
        self.resendAt = 0
    }
}

/// The user's computers. With just one online there is nothing to choose, so it connects by itself.
struct ComputersView: View {
    let model: PinkieModel
    let letter: LetterFlight
    let onClose: (() -> Void)?
    @State private var doing = Doing()
    @State private var asked = false
    @State private var unreachable = false
    @State private var confirmExit = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if self.onClose == nil {
                    RibbonTitle(cue: "connecting", working: true)
                        .modifier(Landing(letter: self.letter))
                        .frame(maxWidth: .infinity, minHeight: 64)
                        .zIndex(1)
                }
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
                            // Say so when the list cannot be read, instead of looking busy forever.
                            Text(self.model.computers == nil && self.unreachable ? "读不到电脑列表，请检查网络，正在重试…" : "正在连接电脑").foregroundStyle(Glass.inkSoft)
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
                Button("退出登录") { self.confirmExit = true }.foregroundStyle(Glass.inkSoft).frame(maxWidth: .infinity, minHeight: 44)
                    .confirmationDialog("从这台手机退出当前账号？", isPresented: self.$confirmExit, titleVisibility: .visible) {
                        Button("退出登录", role: .destructive) { self.doing.run { await self.model.signOut() } }
                        Button("取消", role: .cancel) {}
                    }
            }
        }
        .task {
            while !Task.isCancelled {
                // A computer that signs in while this page is open shows up by itself.
                do {
                    try await self.model.refreshComputers()
                    self.unreachable = false
                } catch {
                    self.unreachable = !Task.isCancelled
                }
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
