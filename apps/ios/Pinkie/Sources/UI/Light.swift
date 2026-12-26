import SwiftUI

enum LensLight: String, CaseIterable, Identifiable {
    case folio, mist, pine, iris

    var id: String { self.rawValue }
    var title: String { self.values.title }
    var ink: Color { Glass.both(self.values.ink, self.values.ink) }
    var accent: Color { Glass.both(self.values.accent, self.values.glint) }
    var sky: [Color] { [Glass.both(self.values.sky, self.values.dusk), Glass.both(self.middle, 0x121923), Glass.both(self.values.ground, self.values.night)] }

    private var middle: UInt32 {
        switch self {
        case .folio: 0xFBF8F1
        case .mist: 0xEDF1FA
        case .pine: 0xEBF4ED
        case .iris: 0xF2F0FB
        }
    }

    private var values: (title: String, sky: UInt32, ground: UInt32, ink: UInt32, accent: UInt32, glint: UInt32, dusk: UInt32, night: UInt32) {
        switch self {
        case .folio: ("花笺", 0xCADCEA, 0xF6D2B7, 0x742741, 0x822744, 0xFFBACB, 0x2D2632, 0x362229)
        case .mist: ("晴岚", 0xBDD8EF, 0xF9E6D6, 0x233552, 0x345E92, 0xA3CEFF, 0x16283F, 0x262334)
        case .pine: ("松雨", 0xA9D9D0, 0xF6E8CE, 0x183E3B, 0x14665D, 0x77DECB, 0x102F30, 0x242920)
        case .iris: ("鸢尾", 0xCBBFE8, 0xF8DFDA, 0x3F325A, 0x69518E, 0xCFC1FF, 0x29213E, 0x2C212F)
        }
    }
}

struct SkinRow: View {
    @AppStorage("pinkie.light") private var light = LensLight.folio

    var body: some View {
        HStack(spacing: 2) {
            Text(self.light.title).font(.body)
            Spacer(minLength: 0)
            ForEach(LensLight.allCases) { choice in
                Button { self.light = choice } label: {
                    Circle()
                        .fill(LinearGradient(colors: [choice.sky[0], choice.sky[2], choice.ink], startPoint: .topLeading, endPoint: .bottomTrailing))
                        .frame(width: 30, height: 30)
                        .frame(width: 38, height: 38)
                        .overlay(Circle().stroke(Glass.ink.opacity(self.light == choice ? 1 : 0), lineWidth: 2))
                        .frame(width: 44, height: 44)
                        .contentShape(.circle)
                }
                .buttonStyle(Jelly())
                .accessibilityLabel("配色 · \(choice.title)")
                .accessibilityAddTraits(self.light == choice ? .isSelected : [])
            }
        }
        .sensoryFeedback(.selection, trigger: self.light)
        .padding(.leading, 16)
        .padding(.trailing, 8)
        .frame(minHeight: 66)
    }
}
