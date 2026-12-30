import SwiftUI

/// The user's computers: the first one on writing paper under a little screen, the rest as parcel
/// tags. With just one online there is nothing to choose, so it connects by itself. As on Android.
struct ComputersView: View {
    let model: PinkieModel
    let letter: LetterFlight
    let onClose: (() -> Void)?
    @State private var doing = Doing()
    @State private var asked = false
    @State private var selected: String?
    @State private var failed = false
    @State private var reload = 0

    private var linked: String? { self.model.connection == .on ? self.model.computerId : nil }

    private var ordered: [PinkieDevice] {
        let rank: (PinkieDevice) -> Int = { $0.id == self.linked ? 0 : $0.id == self.selected ? 1 : $0.online == true ? 2 : 3 }
        return (self.model.computers ?? []).enumerated()
            .sorted { (rank($0.element), $0.offset) < (rank($1.element), $1.offset) }
            .map(\.element)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Glass.Space.m) {
                self.header
                let ordered = self.ordered
                self.sheet(ordered.first)
                ForEach(ordered.dropFirst(), id: \.id) { self.tag($0) }
            }
            .padding(.horizontal, Glass.Space.l)
            .padding(.bottom, Glass.Space.m)
        }
        .foregroundStyle(Glass.ink)
        // At the bottom of the screen, where computers arriving in the list cannot push it.
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if let onClose, self.model.connection != .on {
                Button("先在手机上用", action: onClose).buttonStyle(QuietPill()).padding(.bottom, Glass.Space.s)
            } else if self.onClose == nil {
                Button("退出登录") { self.doing.run { await self.model.signOut() } }.foregroundStyle(Glass.inkSoft).frame(maxWidth: .infinity, minHeight: 44)
            }
        }
        .task(id: self.reload) {
            while !Task.isCancelled {
                // A computer that signs in while this page is open shows up by itself.
                do {
                    try await self.model.refreshComputers()
                    self.failed = false
                } catch is CancellationError {
                } catch {
                    self.failed = true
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

    @ViewBuilder private var header: some View {
        if let onClose {
            HStack(spacing: Glass.Space.m) {
                RoundButton(icon: "chevron.left", label: "返回", action: onClose)
                PageTitle(title: "我的电脑", english: "Desk")
            }
            .padding(.vertical, Glass.Space.s)
        } else {
            RibbonTitle(cue: "connecting", working: true)
                .modifier(Landing(letter: self.letter))
                .frame(maxWidth: .infinity, minHeight: 64)
                .zIndex(1)
            PageTitle(title: "我的电脑", english: "Desk")
        }
    }

    private func sheet(_ first: PinkieDevice?) -> some View {
        VStack(alignment: .leading, spacing: Glass.Space.m) {
            Monitor()
            if let first {
                self.chosen(first)
            } else if self.model.computers != nil {
                Text("在电脑上做两步").font(.song(20, .bold, relativeTo: .title3))
                Text("①   打开 Super Pinkie").font(.song(16))
                StitchLine()
                Text("②   登录同一个账号").font(.song(16))
            } else if !self.failed {
                HStack(spacing: Glass.Space.m) {
                    Text("正在找电脑…").font(.song(16))
                    ProgressView()
                }
            }
            if self.failed {
                Problem(text: "没读到电脑列表")
                Button { self.reload += 1 } label: { Text("重新查找").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
            }
        }
        .padding(Glass.Space.l)
        .frame(maxWidth: .infinity, alignment: .leading)
        .letterPaper()
    }

    @ViewBuilder private func chosen(_ computer: PinkieDevice) -> some View {
        let current = computer.id == self.linked
        let online = computer.online == true
        HStack(spacing: Glass.Space.s) {
            Text(computer.name).songLine(computer.name, 21, .bold, relativeTo: .title3)
                .frame(maxWidth: .infinity, alignment: .leading)
            Text(current ? "已连接" : online ? "在线" : "离线").font(.caption).foregroundStyle(Glass.primary)
                .padding(Glass.Space.xs)
                .overlay(RoundedRectangle(cornerRadius: Glass.Radius.paper).strokeBorder(Glass.primary, lineWidth: 1))
                .rotationEffect(.degrees(-7))
        }
        if current, self.model.live.state.working != nil || self.model.live.state.control != nil {
            Text(self.model.live.state.label).foregroundStyle(Glass.inkSoft)
        }
        if self.selected == computer.id || self.selected == nil { Problem(text: self.doing.problem) }
        StitchLine()
        if current {
            if let onClose {
                Button(action: onClose) { Text("返回聊天").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
            }
        } else if online {
            let busy = self.doing.busy
            if self.selected == computer.id, self.doing.code == PinkieProblem.hostIdentityChanged.code {
                Button { self.retrustAndConnect(computer) } label: {
                    PillFace(text: "重新信任并连接", busy: busy).frame(maxWidth: .infinity)
                }
                .buttonStyle(MainPill(working: busy))
                .disabled(busy)
            }
            Button { self.connect(computer) } label: {
                PillFace(text: self.doing.problem == nil ? "连接" : "重试", busy: busy).frame(maxWidth: .infinity)
            }
            .buttonStyle(QuietPill(working: busy))
            .disabled(busy)
        } else {
            Text("请确认电脑端 Super Pinkie 已打开并登录同一账号。").font(.footnote).foregroundStyle(Glass.inkSoft)
            Button { self.reload += 1 } label: { Text("刷新状态").frame(maxWidth: .infinity) }.buttonStyle(QuietPill())
        }
    }

    private func tag(_ computer: PinkieDevice) -> some View {
        let online = computer.online == true
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: Glass.Space.s) {
                Text(computer.name).songLine(computer.name, 16, .bold)
                    .foregroundStyle(online ? Glass.ink : Glass.inkSoft)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if online {
                    Button("在线 · 连接 ›") { self.connect(computer) }
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Glass.accent)
                        .disabled(self.doing.busy)
                } else {
                    Text("离线").foregroundStyle(Glass.inkSoft)
                }
            }
            .frame(minHeight: 52)
            if self.selected == computer.id {
                Problem(text: self.doing.problem)
                if online, self.doing.code == PinkieProblem.hostIdentityChanged.code {
                    Button("重新信任并连接") { self.retrustAndConnect(computer) }
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Glass.accent)
                        .padding(.bottom, Glass.Space.s)
                        .disabled(self.doing.busy)
                }
            }
        }
        .padding(.leading, 36)
        .padding(.trailing, Glass.Space.m)
        .parcelTag()
    }

    private func connect(_ computer: PinkieDevice) {
        self.selected = computer.id
        self.doing.run {
            try await self.model.connect(computer)
            self.onClose?()
        }
    }

    private func retrustAndConnect(_ computer: PinkieDevice) {
        self.selected = computer.id
        self.doing.run {
            self.model.resetHostTrust(computer.id)
            try await self.model.connect(computer)
            self.onClose?()
        }
    }
}

/// A desk screen waiting for its picture.
private struct Monitor: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let dark = self.scheme == .dark
        let frame = dark ? Color(red: 0x33 / 255, green: 0x27 / 255, blue: 0x38 / 255) : Color(red: 0x61 / 255, green: 0x4E / 255, blue: 0x4C / 255)
        let stand = frame.mix(with: .white, by: 0.24)
        VStack(spacing: 0) {
            RoundedRectangle(cornerRadius: Glass.Radius.paper)
                .fill(LinearGradient(
                    colors: [Color(red: 0xF9 / 255, green: 0xE6 / 255, blue: 0xDD / 255), Color(red: 0xD6 / 255, green: 0xE3 / 255, blue: 0xF0 / 255)],
                    startPoint: .topLeading, endPoint: .bottomTrailing))
                .padding(6)
                .background(frame, in: .rect(cornerRadius: Glass.Radius.tag))
                .aspectRatio(16.0 / 9.0, contentMode: .fit)
            Rectangle().fill(stand).frame(width: 64, height: 14)
            Capsule().fill(stand).frame(width: 130, height: 5)
        }
        .frame(maxWidth: .infinity)
        .accessibilityHidden(true)
    }
}
