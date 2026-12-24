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
        // Laid out from the top: a card arriving above the composer covers the bottom, and moves nothing.
        // The wide gap also keeps the middle of the screen free of anything tappable.
        ScrollView {
            VStack(spacing: 40) {
                ComputerCard(live: self.live, connected: self.connected, watching: self.watching, onOpen: self.onOpen, onTakeOver: self.onTakeOver)
                Suggestions(onPick: self.onPick)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
        }
        .scrollBounceBehavior(.basedOnSize)
        .scrollDismissesKeyboard(.interactively)
    }
}

private struct ComputerCard: View {
    let live: PinkieLive
    let connected: Bool
    let watching: Bool
    let onOpen: () -> Void
    let onTakeOver: () -> Void

    private var open: Bool { self.connected && self.live.state.available }

    var body: some View {
        VStack(spacing: 0) {
            Color.clear
                // A fixed shape: the first picture must not move the button under it.
                .aspectRatio(1.6, contentMode: .fit)
                .overlay { self.picture }
                // While she works on the computer the pointer is in its picture.
                .overlay(alignment: .bottomTrailing) { if self.open, self.live.state.working != nil { Mascot(mood: .pointer, size: 40).padding(12) } }
                .background(Color(red: 0.09, green: 0.08, blue: 0.10))
                .clipShape(.rect(cornerRadius: 24, style: .continuous))
                .padding([.horizontal, .top], 6)
                .contentShape(.rect)
                .onTapGesture { if self.open { self.onOpen() } }
                .accessibilityElement()
                .accessibilityLabel("电脑画面")
                .accessibilityAddTraits(.isButton)
            HStack(spacing: 7) {
                Circle().fill(self.connected ? Glass.good : Glass.inkSoft.opacity(0.5)).frame(width: 8, height: 8)
                Text(self.status).font(.footnote.weight(.medium))
                Spacer()
                Button(action: self.onTakeOver) {
                    Text("接管")
                        .font(.subheadline.weight(.bold))
                        .foregroundStyle(Glass.onPrimary)
                        .padding(.horizontal, 20)
                        .frame(minHeight: 38)
                        .background(Glass.primary, in: .capsule)
                }
                .buttonStyle(Jelly(down: 0.9))
                .poke()
                .opacity(self.open ? 1 : 0.35)
                .disabled(!self.open)
            }
            .padding(.leading, 18)
            .padding(.trailing, 12)
            .padding(.vertical, 11)
        }
        .foregroundStyle(Glass.ink)
        .background(Glass.cell)
        .clipShape(.rect(cornerRadius: 30, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 30, style: .continuous).strokeBorder(Glass.edge, lineWidth: 1))
        .shadow(color: Glass.shadow, radius: 18, y: 10)
        .task(id: self.open && self.watching) {
            guard self.open, self.watching else { return }
            await self.live.followScreen(.small, gap: .milliseconds(2500))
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
                    Text(text).font(.body.weight(.medium)).frame(maxWidth: .infinity, alignment: .leading)
                }
                .buttonStyle(Suggestion())
            }
        }
        .background(Glass.cell)
        .clipShape(.rect(cornerRadius: Glass.Radius.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Glass.Radius.card, style: .continuous).strokeBorder(Glass.edge, lineWidth: 1))
    }
}

/// The row lights up and the arrow leans the way the words are about to go.
private struct Suggestion: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack {
            configuration.label
            Image(systemName: "arrow.right")
                .font(.subheadline.weight(.bold))
                .foregroundStyle(Glass.inkSoft)
                .offset(x: configuration.isPressed ? 5 : 0)
                .animation(.spring(response: 0.3, dampingFraction: 0.45), value: configuration.isPressed)
                .accessibilityHidden(true)
        }
        .padding(.horizontal, 20)
        .frame(minHeight: 56)
        .background(configuration.isPressed ? Glass.line : .clear)
        .contentShape(.rect)
    }
}
