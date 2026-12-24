import SwiftUI

/// Which colours Pinkie wears: her own pink, or the teal of the desktop's project mode.
/// Views that read a colour redraw when it changes.
@Observable
final class Skin: @unchecked Sendable {
    static let shared = Skin()
    private static let key = "pinkie.teal"

    var teal = UserDefaults.standard.object(forKey: Skin.key) as? Bool ?? true {
        didSet { UserDefaults.standard.set(self.teal, forKey: Skin.key) }
    }

    /// A colour drawn by hand, day and night, in whichever skin is on.
    static func pick(_ pink: (UInt32, UInt32), _ teal: (UInt32, UInt32)) -> Color {
        let pair = Skin.shared.teal ? teal : pink
        return Glass.both(pair.0, pair.1)
    }
}

/// One row of the menu: two dots, the chosen one ringed.
struct SkinRow: View {
    var body: some View {
        HStack(spacing: 2) {
            Text("配色")
            Spacer()
            ForEach([false, true], id: \.self) { teal in
                let on = Skin.shared.teal == teal
                let colour = teal ? Glass.both(0x3F8F92, 0x3F8F92) : Glass.both(0xE75D9C, 0xE75D9C)
                Button { Skin.shared.teal = teal } label: {
                    Circle().fill(colour).frame(width: 22, height: 22)
                        .padding(5)
                        .overlay(Circle().strokeBorder(colour.opacity(on ? 1 : 0), lineWidth: 2))
                        .frame(width: 44, height: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(teal ? "青绿" : "粉色")
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(.leading, 16)
        .padding(.trailing, 8)
        .frame(minHeight: 56)
        .sensoryFeedback(.selection, trigger: Skin.shared.teal)
    }
}
