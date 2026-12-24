import SwiftUI

/// The colour sets the user can pick from.
enum Skin: String, CaseIterable, Identifiable {
    case balloon, cream, pink, teal

    var id: String { self.rawValue }

    var title: String {
        switch self {
        case .balloon: "气球"
        case .cream: "奶油"
        case .pink: "粉色"
        case .teal: "青绿"
        }
    }

    /// How it is shown in the menu.
    var dot: UInt32 {
        switch self {
        case .balloon: 0x8FC1E6
        case .cream: 0xF0C878
        case .pink: 0xF08FB5
        case .teal: 0x4FA9A4
        }
    }

    var palette: Palette {
        switch self {
        case .balloon: .balloon
        case .cream: .cream
        case .pink: .pink
        case .teal: .teal
        }
    }
}

/// What differs between the sets, each colour as day and night.
struct Palette {
    typealias Pair = (UInt32, UInt32)
    let sky: [Pair]
    let cell: Pair, fill: Pair, pane: Pair
    let mine: Pair, onMine: Pair, primary: Pair, accent: Pair

    static let balloon = Palette(
        sky: [(0xDDE8F1, 0x16203A), (0xF4F0F1, 0x10111C), (0xFBEFE6, 0x1C1418)],
        cell: (0xFEFCFB, 0x1C1E2C), fill: (0xF1EAEC, 0x292C3D), pane: (0xFEFCFB, 0x242638),
        mine: (0xF6D3DF, 0x7A3354), onMine: (0x4A1F36, 0xFFF1F6), primary: (0x4A1F36, 0xF3F2F7), accent: (0xC72A68, 0xFF8FBA)
    )
    static let cream = Palette(
        sky: [(0xFBE9C6, 0x2A2114), (0xFAF3E7, 0x15110F), (0xE4EEF5, 0x111722)],
        cell: (0xFEFBF6, 0x221D1A), fill: (0xF2E9DB, 0x302924), pane: (0xFEFBF6, 0x2C2622),
        mine: (0xF6D3DF, 0x7A3354), onMine: (0x4A1F36, 0xFFF1F6), primary: (0x4A1F36, 0xF3F2F7), accent: (0xC72A68, 0xFF8FBA)
    )
    static let pink = Palette(
        sky: [(0xF8D3E0, 0x321A2A), (0xF8EBF2, 0x17111A), (0xDDD5F3, 0x1D1A33)],
        cell: (0xFDFAFC, 0x241B26), fill: (0xF1E3EB, 0x332634), pane: (0xFDFAFC, 0x2E2330),
        mine: (0xF6BCD2, 0x7A3354), onMine: (0x4A1F36, 0xFFF1F6), primary: (0x4A1F36, 0xF3F2F7), accent: (0xC21F60, 0xFF8FBA)
    )
    static let teal = Palette(
        sky: [(0xC4E4E0, 0x0F2A2C), (0xE9F3F1, 0x0E1416), (0xF8F0DF, 0x1A1712)],
        cell: (0xFAFDFC, 0x182123), fill: (0xDDEBE8, 0x243032), pane: (0xFAFDFC, 0x202C2E),
        mine: (0x1C5C5A, 0x1B5453), onMine: (0xF1FFFD, 0xF1FFFD), primary: (0x123C3C, 0xF3F2F7), accent: (0x0A635E, 0x5FD4C8)
    )
}

/// Which colours Pinkie wears. Views that read a colour redraw when it changes.
@Observable
final class Wardrobe: @unchecked Sendable {
    static let shared = Wardrobe()
    private static let key = "pinkie.skin"

    var skin = UserDefaults.standard.string(forKey: Wardrobe.key).flatMap { Skin(rawValue: $0) } ?? .balloon {
        didSet { UserDefaults.standard.set(self.skin.rawValue, forKey: Wardrobe.key) }
    }

    var palette: Palette { self.skin.palette }
}

/// One row of the menu: a dot for every set, the chosen one ringed.
struct SkinRow: View {
    var body: some View {
        HStack(spacing: 2) {
            Text("配色")
            Spacer()
            ForEach(Skin.allCases) { skin in
                let on = Wardrobe.shared.skin == skin
                Button { Wardrobe.shared.skin = skin } label: {
                    Circle().fill(Glass.both(skin.dot, skin.dot)).frame(width: 22, height: 22)
                        .padding(5)
                        .overlay(Circle().strokeBorder(Glass.ink.opacity(on ? 1 : 0), lineWidth: 2))
                        .frame(width: 44, height: 44)
                        .contentShape(.circle)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(skin.title)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(.leading, 16)
        .padding(.trailing, 8)
        .frame(height: 54)
        .sensoryFeedback(.selection, trigger: Wardrobe.shared.skin)
    }
}
