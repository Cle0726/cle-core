import SwiftUI

struct AirMail: View {
    var page: Int = 0
    @Environment(\.colorScheme) private var scheme
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var drift: CGFloat = 0
    @State private var glide: CGFloat = 0

    var body: some View {
        let moving = self.phase == .active && !self.still
        GeometryReader { box in
            let size = box.size
            let sky = size.height * 0.104
            let paper = size.height * 0.31
            let slide = CGFloat(self.page) * size.width * 0.023
            ZStack {
                LinearGradient(colors: LensLight.folio.sky, startPoint: .top, endPoint: .bottom)
                // Crop on quiet seams so the hanging envelope drifts independently of clouds and hills.
                self.art
                    .scaleEffect(x: 1.18, y: 1)
                    .offset(x: self.drift * size.width * 0.06 - slide)
                    .mask(alignment: .top) { Rectangle().frame(height: sky) }
                self.art
                    .scaleEffect(x: 1.11, y: 1)
                    .offset(x: -slide + 5 * self.glide, y: 8 * self.glide)
                    .mask(alignment: .top) { Rectangle().frame(height: max(0, paper - sky)).offset(y: sky) }
                self.art
                    .scaleEffect(x: 1.06, y: 1)
                    .offset(x: -self.drift * size.width * 0.018)
                    .mask(alignment: .top) { Rectangle().frame(height: max(0, size.height - paper)).offset(y: paper) }
            }
            .animation(self.still ? nil : .timingCurve(0.21, 0.82, 0.2, 1, duration: 0.49), value: self.page)
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
        .allowsHitTesting(false)
        .task(id: moving) {
            guard moving else { return }
            withAnimation(.easeInOut(duration: 15).repeatForever(autoreverses: true)) { self.drift = 1 }
            withAnimation(.easeInOut(duration: 3.1).repeatForever(autoreverses: true)) { self.glide = 1 }
        }
    }

    private var art: some View {
        Image("pinkie_airmail")
            .resizable()
            .opacity(self.scheme == .dark ? 0.22 : 1)
    }
}

/// On short displays the hanging letter shares the navigation row. Leave its right quarter free.
func guideSkipInset(width: CGFloat, height: CGFloat) -> CGFloat {
    height < 700 ? min(width, 480) * 0.25 : 0
}

func pagePull(_ x: CGFloat) -> CGFloat { 87 * tanh(x / 144) }

func practicePull(_ delta: CGSize) -> CGSize {
    CGSize(width: 57 * tanh(delta.width / 86), height: 45 * tanh(delta.height / 98))
}

func pageTurn(_ page: Int, distance: CGFloat, vertical: CGFloat = 0) -> Int {
    guard abs(distance) > abs(vertical) else { return page }
    if distance < -45 { return min(2, page + 1) }
    if distance > 45 { return max(0, page - 1) }
    return page
}

func nextPractice(_ step: Int, control: Bool) -> Int {
    (step + 1) % (control ? 2 : 3)
}

struct FirstLetter: View {
    let returning: Bool
    let onEnd: () -> Void
    @State private var page = 0
    @State private var replay = 0
    @GestureState(resetTransaction: Transaction(animation: .timingCurve(0.21, 0.82, 0.2, 1, duration: 0.33)))
    private var pull: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var arrival: CGFloat = 44

    private func turn(_ next: Int) {
        guard next != self.page else { return }
        self.arrival = next > self.page ? 44 : -44
        self.page = next
    }

    private var pageGesture: some Gesture {
        DragGesture(minimumDistance: 10)
            .updating(self.$pull) { value, pull, transaction in
                // The signature and practice screen have their own gestures.
                guard value.startLocation.y > (self.page == 0 ? 138 : 206),
                      abs(value.translation.width) > abs(value.translation.height) else { return }
                transaction.animation = nil
                pull = pagePull(value.translation.width)
            }
            .onEnded { value in
                guard value.startLocation.y > (self.page == 0 ? 138 : 206) else { return }
                self.turn(pageTurn(self.page, distance: value.translation.width, vertical: value.translation.height))
            }
    }

    private let headline = ["让自己的电脑，随身走。", "边聊，边看它在做什么。", "想自己来，随时接管。"]
    private let copy = [
        "在手机和电脑上登录同一账号。电脑在线时会自动连接，不用扫码。",
        "上滑电脑画面，把它变成小窗。向外甩到边缘收起，轻点拉手就能拉回来。",
        "点「接管」后，由你操作电脑。处理完再点「交还」，让 Pinkie 继续。",
    ]

    var body: some View {
        GeometryReader { box in
            let skipInset = guideSkipInset(width: box.size.width, height: box.size.height)
            ScrollView {
                VStack(spacing: 0) {
                    HStack {
                        if self.page > 0 {
                            RoundButton(icon: "chevron.left", label: "上一步") { self.turn(self.page - 1) }
                        }
                        Spacer()
                        Button(action: self.onEnd) {
                            Text("跳过")
                                .font(.song(15, .semibold, relativeTo: .subheadline))
                                .foregroundStyle(Glass.accent)
                                .frame(minWidth: 44, minHeight: 46)
                        }
                        .buttonStyle(Jelly())
                        .padding(.trailing, skipInset)
                    }
                    Spacer(minLength: 26)
                    VStack(spacing: 0) {
                        if self.page == 0 {
                            RibbonTitle(cue: "letter", points: min(92, box.size.height * 0.10, max(18, box.size.width - 48) / 3.55))
                                .id(self.replay)
                                .onTapGesture { self.replay += 1 }
                                .accessibilityHint("轻点重播签名")
                                .frame(height: 138)
                        } else {
                            Practice(control: self.page == 2)
                        }
                        Text(self.headline[self.page])
                            .font(.song(26, .bold, relativeTo: .title2))
                            .foregroundStyle(Glass.ink)
                            .padding(.top, 22).padding(.bottom, 12)
                        Text(self.copy[self.page]).font(.body).lineSpacing(5).foregroundStyle(Glass.inkSoft)
                            .frame(maxWidth: 292, minHeight: 90, alignment: .top)
                    }
                    .multilineTextAlignment(.center)
                    .contentShape(.rect)
                    .offset(x: self.still ? 0 : self.pull)
                    .id(self.page)
                    .transition(self.still ? .opacity : .asymmetric(
                        insertion: .opacity.combined(with: .offset(x: self.arrival)).combined(with: .scale(scale: 0.94)),
                        removal: .opacity))
                    .simultaneousGesture(self.pageGesture)
                    Spacer(minLength: 22)
                    HStack(alignment: .center) {
                        HStack(spacing: 7) {
                            ForEach(0..<3, id: \.self) { index in
                                Capsule().fill(Glass.primary.opacity(self.page == index ? 1 : 0.18))
                                    .frame(width: self.page == index ? 24 : 6, height: 6)
                            }
                        }
                        .accessibilityElement().accessibilityLabel("第 \(self.page + 1) 页，共 3 页")
                        Spacer()
                        if self.page < 2 {
                            Button { self.turn(self.page + 1) } label: {
                                Text("下一步").padding(.horizontal, 12)
                            }
                            .buttonStyle(QuietPill())
                        } else {
                            SealButton(
                                text: self.returning ? "回去" : "开始",
                                label: self.returning ? "回到首页" : "前往登录",
                                enabled: true,
                                action: self.onEnd)
                        }
                    }
                    .frame(minHeight: 68)
                }
                .frame(minHeight: max(0, box.size.height - 24))
                .padding(.top, 8).padding(.bottom, 16).padding(.horizontal, 24)
                .frame(maxWidth: 480)
                .frame(maxWidth: .infinity)
            }.scrollBounceBehavior(.basedOnSize)
        }
        .background { AirMail(page: self.page) }
        .animation(self.still ? nil : .timingCurve(0.21, 0.82, 0.2, 1, duration: 0.49), value: self.page)
        .sensoryFeedback(.selection, trigger: self.page)
    }
}

// Training controls are isolated from the actual computer.
private struct Practice: View {
    let control: Bool
    @State private var step = 0
    @GestureState(resetTransaction: Transaction(animation: .spring(response: 0.33, dampingFraction: 0.81)))
    private var drag: CGSize = .zero
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        let shift = self.still ? CGSize.zero : practicePull(self.drag)
        let grip = !self.control && self.step == 2
        let small = !self.control && self.step == 1
        let size: CGFloat = grip ? 44 : small ? 124 : 238
        let notes = self.control ? ["练习模式 · 不操作电脑", "练习模式 · 你正在操作"] : ["试试轻点画面", "向外甩或轻点，收成拉手", "轻点拉手，回到大画面"]
        ZStack(alignment: .top) {
            if grip || small {
                VStack(alignment: .leading, spacing: 11) {
                    ForEach(0..<3, id: \.self) { index in
                        Capsule().fill(Glass.inkSoft.opacity(0.2))
                            .frame(width: index == 0 ? 103 : 178, height: 10)
                    }
                }
                .padding(.horizontal, 18).padding(.vertical, 21)
                .frame(maxWidth: .infinity, minHeight: 145, alignment: .topLeading)
                .glass(.rect(cornerRadius: Glass.Radius.card))
                .padding(.top, 9).opacity(0.8).transition(.opacity)
                .accessibilityHidden(true).allowsHitTesting(false)
            }
            Button(action: self.cycle) {
                ZStack {
                    if grip {
                        PocketGlyph("chevron.left", 19).foregroundStyle(.tint)
                    } else {
                        GeometryReader { box in
                            Image("pinkie_practice").resizable().scaledToFill()
                                .frame(width: box.size.width, height: box.size.height, alignment: .center)
                                .clipShape(.rect(cornerRadius: grip || small ? 10 : 16))
                        }
                        if self.control {
                            Image("pinkie_curl").resizable().frame(width: 40, height: 40)
                                .scaleEffect(self.still || self.step == 0 ? 1 : 0.1)
                                .offset(y: self.still || self.step == 0 ? 0 : -12)
                                .opacity(self.step == 0 ? 1 : 0)
                            Text(self.step == 0 ? "接管" : "交还")
                                .font(.subheadline.weight(.semibold)).foregroundStyle(.white)
                                .padding(.horizontal, 20).padding(.vertical, 9)
                                .background(self.step == 0 ? Color(red: 0.45, green: 0.15, blue: 0.26) : Color(red: 0.14, green: 0.38, blue: 0.35), in: .capsule)
                                .padding(9)
                                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                        }
                    }
                }
                .padding(small || grip ? 4 : 6)
                .frame(width: size, height: max(62, size / 1.55))
                .glass(.rect(cornerRadius: small || grip ? 14 : 22), responsive: true)
            }
            .buttonStyle(Jelly())
            .accessibilityLabel(notes[self.step])
            .scaleEffect(1 + 0.046 * min(1, hypot(shift.width, shift.height) / 35))
            .rotationEffect(.degrees(Double(shift.width) / 19))
            .offset(shift)
            .simultaneousGesture(DragGesture(minimumDistance: 10)
                .updating(self.$drag) { value, drag, transaction in
                    guard !self.control else { return }
                    transaction.animation = nil
                    drag = value.translation
                }
                .onEnded { value in
                    if !self.control, hypot(value.translation.width, value.translation.height) > 28 { self.cycle() }
                })
            .scaleEffect(self.control && self.step == 1 && !self.still ? 0.96 : 1)
            .offset(x: (238 - size) / 2 + (small || grip ? 18 : 0), y: grip ? 66 : small ? 82 : 0)
            Text(notes[self.step]).font(.subheadline).foregroundStyle(.tint)
                .frame(height: 206, alignment: .bottom)
        }
        .frame(maxWidth: 280, minHeight: 206, maxHeight: 206)
        .animation(self.still ? nil : .spring(response: 0.43, dampingFraction: 0.77), value: self.step)
        .sensoryFeedback(.selection, trigger: self.step)
    }

    private func cycle() {
        self.step = nextPractice(self.step, control: self.control)
    }
}
