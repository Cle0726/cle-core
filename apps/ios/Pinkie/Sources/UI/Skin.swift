import SwiftUI

/// Which colours Pinkie wears: her own pink, or the teal of the desktop's project mode.
/// Views that read a colour redraw when it changes.
@Observable
final class Skin: @unchecked Sendable {
    static let shared = Skin()
    private static let key = "pinkie.teal"

    var teal = UserDefaults.standard.bool(forKey: Skin.key) {
        didSet { UserDefaults.standard.set(self.teal, forKey: Skin.key) }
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
                let colour = teal ? Glass.both(0x0A635E, 0x5FD4C8) : Glass.both(0xB01F5B, 0xFF8FBA)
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
