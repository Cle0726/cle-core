import SwiftUI

/// The pages the dock switches between. `dock` is the word under the finger, `title` the one at the top.
enum HomeTab: Int, CaseIterable {
    case chat, work, memory

    var title: String {
        switch self {
        case .chat: "聊天"
        case .work: "工作台"
        case .memory: "手机记忆"
        }
    }

    var dock: String { self == .memory ? "记忆" : self.title }

    var glyph: String {
        switch self {
        case .chat: "bubble.left.and.bubble.right"
        case .work: "checklist"
        case .memory: "book"
        }
    }
}

/// Pages side by side under a top bar and a dock that stay where they are.
@Observable
@MainActor
final class Deck {
    private(set) var tab = HomeTab.chat
    /// The pages laid out: the current one, and for a moment the one just left.
    private(set) var there: Set<HomeTab> = [.chat]
    /// How far apart two pages stand.
    var width: CGFloat = 400

    func select(_ next: HomeTab) {
        guard next != self.tab else { return }
        self.there.insert(next)
        // The new page is put beside the old one first, so that it slides in instead of appearing.
        Task { @MainActor in
            withAnimation(Motion.travel) { self.tab = next }
        }
    }

    /// Pages that have slid away stop working.
    func settle() {
        self.there = [self.tab]
    }

    func offset(of page: HomeTab) -> CGFloat { CGFloat(page.rawValue - self.tab.rawValue) * self.width }
}

extension EnvironmentValues {
    /// How much of the top of the conversation lies under the top bar and whatever floats below it.
    @Entry var underBar: CGFloat = 0

    /// The title the top bar already shows, so a page does not say it twice.
    @Entry var pageTitle: String? = nil
}

extension View {
    /// Slides with a page of the deck, and is out of reach while another page is shown.
    func onPage(_ page: HomeTab) -> some View { self.modifier(OnPage(page: page)) }
}

private struct OnPage: ViewModifier {
    let page: HomeTab
    @Environment(Deck.self) private var deck
    @Environment(\.accessibilityReduceMotion) private var still

    func body(content: Content) -> some View {
        content
            // With less motion asked for, the pages change places without travelling.
            .offset(x: self.still && self.deck.tab == self.page ? 0 : self.deck.offset(of: self.page))
            .opacity(self.still && self.deck.tab != self.page ? 0 : 1)
            .allowsHitTesting(self.deck.tab == self.page)
            .accessibilityHidden(self.deck.tab != self.page)
    }
}

extension View {
    /// Lines scrolled past the top bar vanish cleanly below `clear` instead of bleeding behind header controls.
    /// At the bottom, the mask stays aligned to the safe area above the composer and keyboard (never eating into
    /// visible replies when the keyboard rises) with a gentle 14pt feather at the composer lip.
    func fadeEdges(clear: CGFloat = 0, covering _: CGFloat = 0) -> some View {
        let curve: [Double] = [0, 0.156, 0.5, 0.844, 1]
        let coming = curve.enumerated().map { Gradient.Stop(color: .black.opacity($0.element), location: Double($0.offset) / 4) }
        let going = curve.reversed().enumerated().map { Gradient.Stop(color: .black.opacity($0.element), location: Double($0.offset) / 4) }
        let topClear = max(0, clear)
        return self.mask {
            VStack(spacing: 0) {
                if topClear > 0 {
                    Color.clear.frame(height: topClear)
                    LinearGradient(stops: coming, startPoint: .top, endPoint: .bottom).frame(height: 22)
                }
                Color.black
                LinearGradient(stops: going, startPoint: .top, endPoint: .bottom).frame(height: 14)
            }
        }
    }
}

/// Grey bars where the rows will be.
struct PageSkeleton: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var dim = false

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            ForEach([180.0, 140, 160, 120], id: \.self) { width in
                HStack(spacing: 12) {
                    Circle().fill(Glass.picked).frame(width: 28, height: 28)
                    VStack(alignment: .leading, spacing: 8) {
                        Capsule().fill(Glass.picked).frame(width: width, height: 10)
                        Capsule().fill(Glass.picked).frame(width: width * 0.6, height: 8)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .opacity(self.dim ? 0.45 : 1)
        .onAppear {
            if !self.still { withAnimation(.easeInOut(duration: 0.9).repeatForever()) { self.dim = true } }
        }
        .accessibilityLabel("正在读取")
    }
}
