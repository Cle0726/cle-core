import SwiftUI

/// The empty home: the user's computer itself, and things to ask with one tap.
struct DeskView: View {
    let live: PinkieLive
    let connected: Bool
    /// False while something covers this page, so no pictures are fetched for nothing.
    let watching: Bool
    let onOpen: () -> Void
    let onTakeOver: () -> Void
    let onPick: (String) -> Void

    var body: some View {
        GeometryReader { space in
            ScrollView {
                VStack(spacing: 16) {
                    ComputerCard(live: self.live, connected: self.connected, watching: self.watching, onOpen: self.onOpen, onTakeOver: self.onTakeOver)
                    Spacer(minLength: 0)
                    Suggestions(onPick: self.onPick)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .frame(minHeight: space.size.height)
            }
            .defaultScrollAnchor(.bottom)
            .scrollBounceBehavior(.basedOnSize)
            .scrollDismissesKeyboard(.interactively)
        }
    }
}

private struct ComputerCard: View {
    let live: PinkieLive
    let connected: Bool
    let watching: Bool
    let onOpen: () -> Void
    let onTakeOver: () -> Void

    private var open: Bool { self.connected && self.live.state.available }
    private var shape: CGFloat {
        guard let frame = self.live.frame, frame.width > 0, frame.height > 0 else { return 1.6 }
        return CGFloat(frame.width) / CGFloat(frame.height)
    }

    var body: some View {
        VStack(spacing: 0) {
            Color.clear
                .aspectRatio(max(self.shape, 1.3), contentMode: .fit)
                .overlay { self.picture }
                .contentShape(.rect)
                .onTapGesture { if self.open { self.onOpen() } }
                .accessibilityElement()
                .accessibilityLabel("电脑画面")
                .accessibilityAddTraits(.isButton)
            HStack(spacing: 7) {
                Circle().fill(self.connected ? Glass.good : Color.white.opacity(0.4)).frame(width: 8, height: 8)
                Text(self.status).font(.footnote.weight(.medium))
                Spacer()
                Button("接管", action: self.onTakeOver)
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(Color(red: 0.11, green: 0.09, blue: 0.11))
                    .padding(.horizontal, 20)
                    .frame(minHeight: 38)
                    .background(.white, in: .capsule)
                    .buttonStyle(.plain)
                    .opacity(self.open ? 1 : 0.35)
                    .disabled(!self.open)
            }
            .padding(.leading, 18)
            .padding(.trailing, 12)
            .padding(.vertical, 11)
        }
        .foregroundStyle(.white)
        .background(Glass.both(0x241523, 0x2E1C2C))
        .clipShape(.rect(cornerRadius: 30, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 30, style: .continuous).strokeBorder(Color.white.opacity(0.12), lineWidth: 1))
        .shadow(color: Color(red: 0.47, green: 0.12, blue: 0.31).opacity(0.24), radius: 24, y: 14)
        .task(id: self.open && self.watching) {
            guard self.open, self.watching else { return }
            await self.live.followScreen(.small)
        }
    }

    @ViewBuilder private var picture: some View {
        if self.open, let frame = self.live.frame, let image = UIImage(data: frame.jpeg) {
            Image(uiImage: image).resizable().scaledToFit()
        } else if self.connected, self.live.state.rev > 0, !self.live.state.available {
            Text("这台电脑没有开放画面。").font(.subheadline).foregroundStyle(.white.opacity(0.7))
        } else {
            // Nothing to show yet: Pinkie's pointer waits.
            PointerMark().frame(width: 40, height: 58)
        }
    }

    private var status: String {
        if !self.connected { return "正在连接电脑" }
        return self.live.state.since > 0 ? self.live.state.label : "电脑在线"
    }
}

/// Things to ask with one tap; they only fill the composer.
private struct Suggestions: View {
    let onPick: (String) -> Void
    private static let all = ["看看电脑上开着什么", "帮我盯着新消息", "整理一下下载文件夹"]

    var body: some View {
        VStack(spacing: 0) {
            ForEach(Self.all, id: \.self) { text in
                if text != Self.all.first { RowDivider() }
                Button { self.onPick(text) } label: {
                    HStack {
                        Text(text).font(.body.weight(.medium))
                        Spacer()
                        Image(systemName: "arrow.right").font(.subheadline.weight(.bold)).foregroundStyle(Glass.accent).accessibilityHidden(true)
                    }
                    .padding(.horizontal, 20)
                    .frame(minHeight: 56)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
            }
        }
        .background(Glass.cell, in: .rect(cornerRadius: Glass.Radius.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Glass.Radius.card, style: .continuous).strokeBorder(Glass.edge, lineWidth: 1))
    }
}
