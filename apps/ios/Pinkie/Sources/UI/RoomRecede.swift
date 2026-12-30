import SwiftUI

extension View {
    /// A page stepping back: as `amount` goes from 0 to 1 its corners round, it dims, moves `shift`
    /// points to the right and shrinks by `shrink`. Keep a single structural view tree across
    /// `amount == 0` and `amount > 0` so toggling the drawer never resets child `@State`.
    func receded(_ amount: CGFloat, shift: CGFloat = 0, shrink: CGFloat = 0) -> some View {
        let gone = min(1, max(0, amount))
        return self
            .overlay {
                if gone > 0.001 {
                    Color.black.opacity(0.22 * gone).ignoresSafeArea().allowsHitTesting(false)
                }
            }
            .mask { RoundedRectangle(cornerRadius: 38 * gone, style: .continuous).ignoresSafeArea() }
            .scaleEffect(1 - shrink * gone)
            .offset(x: shift * gone)
    }
}
