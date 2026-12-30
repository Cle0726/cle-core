import SwiftUI

// The chat's papers, as on Android: the user's words on coloured paper with the corner pinched at the
// bottom right, Pinkie's on writing paper pinched at the bottom left.

/// The user's own bubble: one colour in the list and on the way there.
enum MyBubble {
    static func fill(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(red: 0x7D / 255, green: 0x44 / 255, blue: 0x56 / 255) : Glass.primary
    }

    static func words(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(red: 0xFB / 255, green: 0xE9 / 255, blue: 0xEE / 255) : Glass.onPrimary
    }

    static let pad = CGSize(width: 15, height: 12)
}

func paperShape(mine: Bool) -> UnevenRoundedRectangle {
    UnevenRoundedRectangle(
        topLeadingRadius: 18, bottomLeadingRadius: mine ? 18 : 5, bottomTrailingRadius: mine ? 5 : 18, topTrailingRadius: 18,
        style: .continuous)
}

struct MyWords: View {
    let text: String
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Text(self.text)
            .textSelection(.enabled)
            .foregroundStyle(MyBubble.words(self.scheme))
            .padding(.horizontal, MyBubble.pad.width)
            .padding(.vertical, MyBubble.pad.height)
            .background { paperShape(mine: true).fill(MyBubble.fill(self.scheme)).lift(.resting) }
    }
}

/// The paper a reply lies on. The waiting line and the words share it.
struct ReplyPaper<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        self.content
            .padding(.horizontal, 15)
            .padding(.vertical, 12)
            .background { paperShape(mine: false).fill(Glass.paper).lift(.resting) }
    }
}

extension View {
    /// Keeps a piece of the conversation within 82% of the window, 520 at most, on its own side.
    func bubbleRow(mine: Bool) -> some View {
        self.containerRelativeFrame(.horizontal, alignment: mine ? .trailing : .leading) { width, _ in min(width * 0.82, 520) }
            .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
    }
}

extension View {
    /// The paper of a parcel's tag: a pointed end with an eyelet, behind content that keeps clear of both.
    func parcelTag() -> some View {
        self.background {
            ZStack {
                TagOutline().fill(Color.black.opacity(0.09)).offset(y: 3)
                TagOutline().fill(Glass.paper)
                Eyelet().stroke(Glass.gold, lineWidth: 1)
            }
        }
    }
}

/// A sent file, on its tag.
struct ParcelTag: View {
    let name: String

    var body: some View {
        Text(self.name)
            .songLine(self.name, 16)
            .foregroundStyle(Glass.ink)
            .lineLimit(2)
            .padding(.leading, 34)
            .padding(.trailing, Glass.Space.l)
            .padding(.vertical, Glass.Space.m)
            .frame(minWidth: 126, alignment: .leading)
            .parcelTag()
    }
}

private struct TagOutline: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.minX, y: rect.midY))
        path.addLine(to: CGPoint(x: rect.minX + 20, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
        path.addLine(to: CGPoint(x: rect.minX + 20, y: rect.maxY))
        path.closeSubpath()
        return path
    }
}

private struct Eyelet: Shape {
    func path(in rect: CGRect) -> Path {
        Path(ellipseIn: CGRect(x: rect.minX + 16, y: rect.midY - 4, width: 8, height: 8))
    }
}
