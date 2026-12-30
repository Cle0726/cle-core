import SwiftUI
import UIKit

/// The chosen paper travels with the screen's traits, so every colour follows it the moment it changes.
struct LensLightTrait: UITraitDefinition {
    static let defaultValue = LensLight.folio
    static let affectsColorAppearance = true
}

struct LensLightKey: UITraitBridgedEnvironmentKey {
    static let defaultValue = LensLight.folio
    static func read(from traitCollection: UITraitCollection) -> LensLight { traitCollection[LensLightTrait.self] }
    static func write(to mutableTraits: inout UIMutableTraits, value: LensLight) { mutableTraits[LensLightTrait.self] = value }
}

extension EnvironmentValues {
    var lensLight: LensLight {
        get { self[LensLightKey.self] }
        set { self[LensLightKey.self] = newValue }
    }
}

enum LensLight: String, CaseIterable, Identifiable {
    case folio, mist, pine, iris

    var id: String { self.rawValue }
    var title: String { self.values.title }
    var artwork: String {
        switch self {
        case .folio: "pinkie_folio"
        case .mist: "pinkie_haze"
        case .pine: "pinkie_pine"
        case .iris: "pinkie_iris"
        }
    }
    /// A bundled file, not an asset: the same picture Android ships.
    var nightArtwork: String { self.artwork + "_night.webp" }
    // Normalized to the artwork bounds, not the conversation viewport.
    var charm: (asset: String, rect: CGRect)? {
        switch self {
        case .folio: nil
        case .mist: ("charm_haze", CGRect(x: 0.014, y: 0.584, width: 0.12, height: 0.071))
        case .pine: ("charm_pine", CGRect(x: 0.164, y: 0.038, width: 0.09, height: 0.06))
        case .iris: ("charm_iris", CGRect(x: 0.23, y: 0.022, width: 0.1, height: 0.06))
        }
    }

    var ink: Color { Glass.both(self.values.ink, self.values.ink) }
    var accent: Color { Glass.both(self.values.accent, self.values.glint) }
    var sky: [Color] { [Glass.both(self.values.sky, self.veil), Glass.both(self.middle, Glass.mix(self.veil, self.floor, 0.5)), Glass.both(self.values.ground, self.floor)] }

    /// The page after dark, head and foot; cards and panels keep their tint from the dusk.
    private var veil: UInt32 { self == .folio ? 0x3E3841 : self.values.dusk }
    private var floor: UInt32 { self == .folio ? 0x342C34 : self.values.night }

    private var middle: UInt32 {
        switch self {
        case .folio: 0xFBF8F1
        case .mist: 0xEDF1FA
        case .pine: 0xEBF4ED
        case .iris: 0xF2F0FB
        }
    }

    var values: (title: String, sky: UInt32, ground: UInt32, ink: UInt32, accent: UInt32, glint: UInt32, dusk: UInt32, night: UInt32) {
        switch self {
        case .folio: ("花笺", 0xCADCEA, 0xF6D2B7, 0x742741, 0x822744, 0xFFBACB, 0x2D2632, 0x362229)
        case .mist: ("海风", 0xBDD8EF, 0xF9E6D6, 0x233552, 0x345E92, 0xA3CEFF, 0x16283F, 0x262334)
        case .pine: ("松雨", 0xA9D9D0, 0xF6E8CE, 0x183E3B, 0x14665D, 0x77DECB, 0x102F30, 0x242920)
        case .iris: ("鸢尾", 0xCBBFE8, 0xF8DFDA, 0x3F325A, 0x69518E, 0xCFC1FF, 0x29213E, 0x2C212F)
        }
    }
}

/// The four writing papers, as envelopes; the one in use is sealed.
struct SkinRow: View {
    @AppStorage("pinkie.light") private var light = LensLight.folio

    var body: some View {
        HStack(spacing: 2) {
            Text(self.light.title).font(.song(16))
            Spacer(minLength: 0)
            ForEach(LensLight.allCases) { choice in
                let selected = self.light == choice
                Button { self.light = choice } label: {
                    Envelope(choice: choice, sealed: selected)
                        .frame(width: 50, height: 48)
                        .contentShape(.rect)
                }
                .buttonStyle(Jelly())
                .accessibilityLabel("配色 · \(choice.title)")
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
        .sensoryFeedback(.selection, trigger: self.light)
        .padding(.leading, 16)
        .padding(.trailing, 8)
        .frame(minHeight: 66)
    }
}

private struct Envelope: View {
    let choice: LensLight
    let sealed: Bool

    var body: some View {
        let values = self.choice.values
        // Paper stays paper after dark.
        let paper = [Glass.both(values.sky, values.sky), Glass.both(values.ground, values.ground)]
        let shape = RoundedRectangle(cornerRadius: Glass.Radius.paper, style: .continuous)
        Canvas { context, size in
            context.fill(Path(CGRect(origin: .zero, size: size)), with: .linearGradient(Gradient(colors: paper), startPoint: .zero, endPoint: CGPoint(x: 0, y: size.height)))
            let middle = CGPoint(x: size.width / 2, y: size.height * 0.62)
            var fold = Path()
            fold.move(to: .zero)
            fold.addLine(to: middle)
            fold.addLine(to: CGPoint(x: size.width, y: 0))
            context.stroke(fold, with: .color(.white.opacity(0.8)), lineWidth: 1)
            if self.sealed {
                context.fill(Path(ellipseIn: CGRect(x: middle.x - 6, y: middle.y - 6, width: 12, height: 12)), with: .color(Color(uiColor: UIColor(red: 1, green: 0.953, blue: 0.918, alpha: 1))))
                context.fill(Path(ellipseIn: CGRect(x: middle.x - 4.5, y: middle.y - 4.5, width: 9, height: 9)), with: .color(self.choice.accent))
            }
        }
        .clipShape(shape)
        .padding(3)
        .frame(width: 46, height: 36)
        .overlay(shape.strokeBorder(self.choice.accent.opacity(self.sealed ? 1 : 0), lineWidth: 1.5))
        .accessibilityHidden(true)
    }
}
