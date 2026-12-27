import SwiftUI

struct AirMail: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Image("pinkie_airmail")
            .resizable()
            .opacity(self.scheme == .dark ? 0.22 : 1)
            .background(Glass.both(0xFCF7EF, 0x201E2C))
            .ignoresSafeArea()
            .accessibilityHidden(true)
            .allowsHitTesting(false)
    }
}

func pageTurn(_ page: Int, distance: CGFloat) -> Int {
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
    @Environment(\.accessibilityReduceMotion) private var still
    private let headline = ["让自己的电脑，随身走。", "边聊，边看它在做什么。", "想自己来，随时接管。"]
    private let copy = [
        "在手机和电脑上登录同一账号。电脑在线时会自动连接，不用扫码。",
        "上滑电脑画面，把它变成小窗。向外甩到边缘收起，轻点拉手就能拉回来。",
        "点「接管」后，由你操作电脑。处理完再点「交还」，让 Pinkie 继续。",
    ]

    var body: some View {
        GeometryReader { box in
            ScrollView {
                VStack(spacing: 0) {
                    HStack {
                        if self.page > 0 {
                            RoundButton(icon: "chevron.left", label: "上一步") { self.page -= 1 }
                        }
                        Spacer()
                        Button(action: self.onEnd) { Text("跳过").font(.subheadline).frame(minWidth: 44, minHeight: 46) }
                            .buttonStyle(Jelly())
                    }
                    Spacer(minLength: 26)
                    VStack(spacing: 0) {
                        if self.page == 0 {
                            RibbonTitle(cue: "letter", points: min(92, box.size.height * 0.10, max(18, box.size.width - 48) / 3.55)).frame(height: 138)
                        } else {
                            Practice(control: self.page == 2)
                        }
                        Text(self.headline[self.page]).font(.custom("Songti SC", size: 26).weight(.semibold))
                            .padding(.top, 22).padding(.bottom, 12)
                        Text(self.copy[self.page]).font(.body).lineSpacing(5).foregroundStyle(Glass.inkSoft)
                            .frame(maxWidth: 292, minHeight: 90, alignment: .top)
                    }
                    .multilineTextAlignment(.center)
                    .contentShape(.rect)
                    .simultaneousGesture(DragGesture(minimumDistance: 12).onEnded { value in
                        guard self.page == 0 || value.startLocation.y > 206, abs(value.translation.width) > abs(value.translation.height) else { return }
                        self.page = pageTurn(self.page, distance: value.translation.width)
                    })
                    .id(self.page)
                    .transition(self.still ? .opacity : .opacity.combined(with: .offset(y: 16)))
                    Spacer(minLength: 22)
                    HStack(spacing: 7) {
                        ForEach(0..<3, id: \.self) { index in
                            Capsule().fill(Glass.primary.opacity(self.page == index ? 1 : 0.18))
                                .frame(width: self.page == index ? 24 : 6, height: 6)
                        }
                    }
                    .accessibilityElement().accessibilityLabel("第 \(self.page + 1) 页，共 3 页")
                    .padding(.bottom, 24)
                    Button {
                        if self.page < 2 { self.page += 1 } else { self.onEnd() }
                    } label: {
                        Text(self.page < 2 ? "下一步" : self.returning ? "回到首页" : "前往登录")
                            .font(.headline).frame(maxWidth: .infinity, minHeight: 56)
                    }.buttonStyle(MainPill(forward: true))
                }
                .frame(minHeight: max(0, box.size.height - 36))
                .padding(.vertical, 18).padding(.horizontal, 24)
                .frame(maxWidth: 480)
                .frame(maxWidth: .infinity)
            }.scrollBounceBehavior(.basedOnSize)
        }
        .background { AirMail() }
        .animation(self.still ? nil : .spring(response: 0.43, dampingFraction: 0.82), value: self.page)
        .sensoryFeedback(.selection, trigger: self.page)
    }
}

// Training controls are isolated from the actual computer.
private struct Practice: View {
    let control: Bool
    @State private var step = 0
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        let grip = !self.control && self.step == 2
        let small = !self.control && self.step == 1
        let size: CGFloat = grip ? 44 : small ? 124 : 238
        let notes = self.control ? ["练习模式 · 不操作电脑", "练习模式 · 你正在操作"] : ["试试轻点画面", "向外甩或轻点，收成拉手", "轻点拉手，回到大画面"]
        ZStack(alignment: .top) {
            Button(action: self.cycle) {
                ZStack {
                    if grip {
                        PocketGlyph("chevron.left", 19).foregroundStyle(.tint)
                    } else {
                        GeometryReader { box in
                            Image("pinkie_practice").resizable().scaledToFill()
                                .frame(width: box.size.width, height: box.size.height, alignment: .center)
                                .clipShape(.rect(cornerRadius: 16))
                        }
                        if self.control {
                            if self.step == 0 { Image("pinkie_curl").resizable().frame(width: 40, height: 40) }
                            Text(self.step == 0 ? "接管" : "交还")
                                .font(.subheadline.weight(.semibold)).foregroundStyle(.white)
                                .padding(.horizontal, 20).padding(.vertical, 9)
                                .background(self.step == 0 ? Color(red: 0.45, green: 0.15, blue: 0.26) : Color(red: 0.14, green: 0.38, blue: 0.35), in: .capsule)
                                .padding(9)
                                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                        }
                    }
                }
                .padding(6)
                .frame(width: size, height: max(62, size / 1.55))
                .glass(.rect(cornerRadius: 22), responsive: true)
            }
            .buttonStyle(Jelly())
            .accessibilityLabel(notes[self.step])
            .simultaneousGesture(DragGesture(minimumDistance: 18).onEnded { value in
                if !self.control, hypot(value.translation.width, value.translation.height) > 30 { self.cycle() }
            })
            .offset(x: (238 - size) / 2, y: (238 - size) / 4)
            Text(notes[self.step]).font(.subheadline).foregroundStyle(.tint)
                .frame(height: 206, alignment: .bottom)
        }
        .frame(width: 260, height: 206)
        .animation(self.still ? nil : .spring(response: 0.43, dampingFraction: 0.77), value: self.step)
        .sensoryFeedback(.selection, trigger: self.step)
    }

    private func cycle() {
        self.step = nextPractice(self.step, control: self.control)
    }
}
