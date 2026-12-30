import SwiftUI

extension View {
    /// A page stepping back: as `amount` goes from 0 to 1 its corners round, it dims, moves `shift`
    /// points to the right and shrinks by `shrink`.
    @ViewBuilder
    func receded(_ amount: CGFloat, shift: CGFloat = 0, shrink: CGFloat = 0) -> some View {
        let gone = min(1, max(0, amount))
        if gone <= 0.001 {
            self
        } else {
            self
                .overlay { Color.black.opacity(0.22 * gone).ignoresSafeArea().allowsHitTesting(false) }
                .mask { RoundedRectangle(cornerRadius: 38 * gone, style: .continuous).ignoresSafeArea() }
                .scaleEffect(1 - shrink * gone)
                .offset(x: shift * gone)
        }
    }
}
