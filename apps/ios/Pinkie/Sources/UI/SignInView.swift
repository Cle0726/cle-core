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
    @State private var signupOpen: Bool?
    @State private var checkingSignup = true
    @State private var doing = Doing()
    @State private var resendLeft = 0
    @FocusState private var typing: Target?

    var body: some View {
        VStack(spacing: 0) {
            // Takes what the card and the keyboard leave, and shrinks with it.
            GeometryReader { space in
                let points = min(space.size.height * 0.56, space.size.width / 4.2, 68)
                Group {
                    if points > 14 {
                        RibbonTitle(cue: "\(self.step)", points: points, working: self.doing.busy)
                            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { self.letter.from = $0 }
                    } else {
                        Color.clear
                    }
                }
                .frame(width: space.size.width, height: space.size.height)
                .contentShape(.rect)
                .onTapGesture { self.typing = nil }
            }
            .frame(maxHeight: 136)

            VStack(spacing: 0) {
                self.card
                self.actionKey
                    .offset(y: -34)
                self.links
                    .offset(y: -22)
            }
            .padding(.top, Glass.Space.s)
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 4)
        .frame(maxWidth: 460)
        .frame(maxWidth: .infinity)
        .task(id: self.checkingSignup) {
            guard self.checkingSignup else { return }
            let open = await self.model.accounts.signupOpen()
            guard !Task.isCancelled else { return }
            self.signupOpen = open
            self.checkingSignup = false
        }
        // Signed in: the next time this page shows it starts empty.
        .onDisappear(perform: self.forgetTyped)
    }

    private var card: some View {
        let day = Calendar.current.dateComponents([.month, .day], from: Date())
        return VStack(spacing: 0) {
            switch self.step {
            case .signIn:
                HStack(alignment: .center, spacing: 8) {
                    Text("欢迎回来")
                        .font(.song(24, .bold, relativeTo: .title2))
                        .foregroundStyle(Glass.ink)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Postmark(date: "\(day.month ?? 0)·\(day.day ?? 0)", note: "寄达")
                }
                .padding(.bottom, Glass.Space.s)
                self.signInRows
            case .email: self.emailRows
            case .code: self.codeRows
            case .forgot: self.forgotRows
            case .sent:
                Text("去邮箱里点链接")
                    .font(.song(20, .bold, relativeTo: .title3))
                    .foregroundStyle(Glass.ink)
                    .frame(maxWidth: .infinity, minHeight: 112)
            }
            // The line for a problem is always there, so the fields do not jump when one appears.
            Color.clear
                .frame(height: self.step == .signIn ? 30 : 26)
                .overlay { Problem(text: self.doing.problem).lineLimit(2).minimumScaleFactor(0.8) }
                .padding(.top, Glass.Space.xs)
        }
        .padding(.horizontal, Glass.Space.l)
        .padding(.top, self.step == .code ? Glass.Space.m : Glass.Space.l)
        .padding(.bottom, self.step == .code ? 34 : 42)
        .frame(maxWidth: .infinity)
        .letterPaper(airmail: true)
    }

    @ViewBuilder private var actionKey: some View {
        switch self.step {
        case .signIn:
            SealButton(text: self.doing.busy ? "…" : "登录", label: "登录", enabled: !self.doing.busy, action: self.signIn)
                .shake(self.doing.problem)
        case .code:
            SealButton(text: self.doing.busy ? "…" : "注册", label: "注册并登录", enabled: self.ready && !self.doing.busy, action: self.register)
                .shake(self.doing.problem)
        default:
            Button(action: self.main) { Text(self.mainTitle).frame(minWidth: 164, minHeight: 50) }
                .buttonStyle(MainPill(forward: true))
                .disabled(self.doing.busy || !self.ready)
                .shake(self.doing.problem)
        }
    }

    @ViewBuilder private var signInRows: some View {
        self.row("账号或邮箱", .account, height: 54) {
            TextField("", text: self.$account)
                .textContentType(.username)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.next)
                .onSubmit { self.typing = .password }
        }
        self.row("密码", .password, height: 54) {
            SecureField("", text: self.$password)
                .textContentType(.password)
                .submitLabel(.go)
                .onSubmit(self.signIn)
        }
    }

    @ViewBuilder private var emailRows: some View {
        self.title("注册", back: .signIn)
        self.emailRow(next: true)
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
        self.row("名字", .nickname) {
            TextField("选填", text: self.$nickname)
                .textContentType(.name)
                .submitLabel(.next)
                .onSubmit { self.typing = .newPassword }
                .onChange(of: self.nickname) { _, typed in
                    if typed.count > 20 { self.nickname = String(typed.prefix(20)) }
                }
        }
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
        Button(self.resendLeft > 0 ? "\(self.resendLeft) 秒" : "重发", action: self.sendCode)
            .font(.subheadline.weight(.semibold))
            .buttonStyle(.plain)
            .foregroundStyle(self.resendLeft > 0 ? Glass.inkSoft : Glass.accent)
            .disabled(self.resendLeft > 0 || self.doing.busy)
            .frame(minWidth: 40, minHeight: 44)
            .fixedSize()
            .task(id: self.resendAt) {
                while !Task.isCancelled {
                    let left = max(0, Int((self.resendAt - Date().timeIntervalSince1970).rounded(.up)))
                    self.resendLeft = left
                    if left <= 0 { break }
                    try? await Task.sleep(for: .seconds(1))
                }
            }
    }

    @ViewBuilder private var links: some View {
        HStack(spacing: 12) {
            switch self.step {
            case .signIn:
                if self.signupOpen == true {
                    self.link("注册") { self.go(.email) }
                } else if self.signupOpen == nil && !self.checkingSignup {
                    self.link("重查注册状态") { self.checkingSignup = true }
                }
                self.link("忘记密码") {
                    if self.email.isEmpty, self.account.contains("@") { self.email = self.account }
                    self.go(.forgot)
                }
            case .code:
                Text("没收到？这个邮箱可能注册过")
                    .font(.footnote)
                    .foregroundStyle(Glass.inkSoft)
                    .frame(maxWidth: .infinity, alignment: .leading)
                self.link("去登录") {
                    self.account = self.email
                    self.go(.signIn)
                }
            default:
                EmptyView()
            }
        }
        .frame(maxWidth: .infinity, minHeight: 46)
        .padding(.horizontal, self.step == .code ? Glass.Space.l : 0)
        .background {
            if self.step == .code {
                RoundedRectangle(cornerRadius: Glass.Radius.paper, style: .continuous).fill(Glass.paper)
            }
        }
    }

    private func link(_ text: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(text)
                .font(.song(14, .semibold, relativeTo: .subheadline))
                .foregroundStyle(Glass.accent)
                .padding(.horizontal, 8)
                .frame(minHeight: 40)
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }

    /// The head of the steps that are not signing in: back, and what this is.
    private func title(_ text: String, back: Step) -> some View {
        HStack(spacing: 4) {
            Button { self.go(back) } label: { PocketGlyph("chevron.left", 15).font(.body.weight(.semibold)).frame(width: 36, height: 42, alignment: .leading).contentShape(.rect) }
                .buttonStyle(.plain)
                .accessibilityLabel("上一步")
            Text(text).font(.song(20, .bold, relativeTo: .headline)).foregroundStyle(Glass.ink)
            Spacer()
        }
        .padding(.bottom, Glass.Space.xs)
    }

    /// A line of the card: the label on the left, what is typed on the right, over a gold rule.
    private func row(_ label: String, _ target: Target, height: CGFloat = 48, trailing: AnyView? = nil, @ViewBuilder input: () -> some View) -> some View {
        HStack(spacing: 14) {
            Text(label).font(.subheadline.weight(.medium)).foregroundStyle(Glass.inkSoft).accessibilityHidden(true)
                .onTapGesture { self.typing = target }
            input()
                .font(.body)
                .foregroundStyle(Glass.ink)
                .tint(Glass.accent)
                .multilineTextAlignment(.trailing)
                .focused(self.$typing, equals: target)
                .accessibilityLabel(label)
            if let trailing { trailing }
        }
        .frame(minHeight: height)
        .overlay(alignment: .bottom) { Rectangle().fill(Glass.gold.opacity(0.55)).frame(height: 1).allowsHitTesting(false) }
        .background(Color.clear.contentShape(.rect).onTapGesture { self.typing = target })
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
