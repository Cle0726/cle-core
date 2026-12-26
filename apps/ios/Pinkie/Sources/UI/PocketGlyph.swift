import SwiftUI

/// The original symbol keys are retained for compatibility with the action list.
/// These are template SVGs, so pressed, selected and dark-mode contrast follow the control.
struct PocketGlyph: View {
    let key: String
    let size: CGFloat

    init(_ key: String, _ size: CGFloat = 22) {
        self.key = key
        self.size = size
    }

    var body: some View {
        Image("Pocket-\(self.key)")
            .resizable()
            .scaledToFit()
            .frame(width: self.size, height: self.size)
    }
}
