import SwiftUI
import UIKit

/// A side chat nobody has written in, as a fresh sheet: its name, what the main chat opened it for,
/// and one first line that follows from that. As on Android.
struct RoomEmpty: View {
    let room: PinkieRoom
    /// Nil while something is already being written.
    let onOpener: ((String) -> Void)?
    @ScaledMetric(relativeTo: .body) private var size: CGFloat = 16

    var body: some View {
        let reason = self.room.about.trimmingCharacters(in: .whitespacesAndNewlines)
        let label = reason.isEmpty ? "帮我理一下下一步" : "先把这件事拆成几步"
        VStack(alignment: .leading, spacing: 0) {
            Text(self.room.title)
                .songLine(self.room.title, 29, .bold, relativeTo: .title)
                .foregroundStyle(Glass.ink)
                .padding(.trailing, 84)
                .frame(maxWidth: .infinity, alignment: .leading)
                // Stuck in the corner: it takes no height, so the words start right under the name.
                .overlay(alignment: .topTrailing) { self.mark }
            self.ruled
                .padding(.top, 14)
            if let onOpener {
                Button { onOpener(reason.isEmpty ? label : "\(label)：\(reason)") } label: { Text(label).frame(maxWidth: .infinity) }
                    .buttonStyle(QuietPill())
                    .padding(.top, 22)
            }
        }
        .padding(.horizontal, 22)
        .padding(.top, 26)
        .padding(.bottom, 22)
        .letterPaper(airmail: true)
        .padding(.horizontal, 28)
        .padding(.top, 34)
        .padding(.bottom, Glass.Space.xl)
    }

    @ViewBuilder private var mark: some View {
        if self.room.createdAt > 0 {
            let day = Calendar.current.dateComponents([.month, .day], from: Date(timeIntervalSince1970: Double(self.room.createdAt) / 1000))
            Postmark(date: "\(day.month ?? 0)·\(day.day ?? 0)", note: "开启")
                .offset(x: 16, y: -4)
                .opacity(0.8)
        }
    }

    /// Ruled like writing paper: what it was opened for is written on the lines, or they wait empty.
    private var ruled: some View {
        let line = UIFont(name: Song.name(.regular), size: self.size)?.lineHeight ?? self.size * 1.4
        let step = max(self.size * 30 / 16, line)
        let space = step - line
        return Text(self.room.about)
            .songLine(self.room.about, 16)
            .lineSpacing(space)
            .foregroundStyle(Glass.ink)
            .padding(.bottom, space)
            .frame(maxWidth: .infinity, minHeight: step * 3, alignment: .topLeading)
            .background {
                Canvas { context, area in
                    var y = step - space / 2
                    while y <= area.height + 1 {
                        context.fill(Path(CGRect(x: 0, y: y - 1, width: area.width, height: 1)), with: .color(Glass.gold.opacity(0.4)))
                        y += step
                    }
                }
            }
    }
}
