import SwiftUI

// What is tapped is where things come from, and where they go back to.

/// What a page or a letter grows out of: its place on the screen and the roundness of its corners.
struct GrowFrom: Equatable {
    var rect: CGRect
    var radius: CGFloat = Glass.Radius.paper
}

extension View {
    /// Remembers where on the screen this is, so that what it opens can grow out of it.
    func place(_ rect: Binding<CGRect>) -> some View {
        self.onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { rect.wrappedValue = $0 }
    }
}

/// A rounded rectangle travelling from one rectangle to another.
struct Grown: Shape {
    var from: CGRect
    var to: CGRect?
    var radius: CGFloat
    var corner: CGFloat
    var progress: CGFloat

    var animatableData: CGFloat {
        get { self.progress }
        set { self.progress = newValue }
    }

    func path(in rect: CGRect) -> Path {
        let end = self.to ?? rect
        let at = self.progress
        func mix(_ a: CGFloat, _ b: CGFloat) -> CGFloat { a + (b - a) * at }
        let cut = CGRect(
            x: mix(self.from.minX, end.minX), y: mix(self.from.minY, end.minY),
            width: max(0, mix(self.from.width, end.width)), height: max(0, mix(self.from.height, end.height)))
        let round = max(0, mix(self.radius, self.corner))
        return Path(roundedRect: cut, cornerRadius: round, style: .continuous)
    }
}

/// Out of the thing that was tapped, and back into it: a touch livelier going than coming home.
func growMotion(back: Bool) -> Animation {
    back ? .spring(response: 0.31, dampingFraction: 0.95) : .spring(response: 0.34, dampingFraction: 0.8)
}

/// How a page is pulled: its own bar drags it, a list at its top carries the pull on, and letting go
/// far enough sends it back where it came from.
@MainActor
@Observable
final class PagePull {
    fileprivate(set) var offset: CGFloat = 0
    /// Set once the finger is past the point of no return: one light tick each time it crosses.
    fileprivate(set) var armed = false
    @ObservationIgnored var height: CGFloat = 1
    @ObservationIgnored fileprivate var over: CGFloat = 0
    @ObservationIgnored fileprivate var close: @MainActor () -> Void = {}

    func drag(_ by: CGFloat) {
        self.offset = max(0, by)
        self.armed = self.offset > self.height * 0.28
    }

    func release(predicted: CGFloat) {
        if self.armed || predicted > self.height * 0.6 {
            self.close()
        } else {
            withAnimation(.spring(response: 0.3, dampingFraction: 0.82)) { self.offset = 0 }
            self.armed = false
        }
    }

    /// The list inside was pulled past its top by this much.
    func overscrolled(_ by: CGFloat) { self.over = by }

    /// The finger left the list.
    func letGo() {
        if self.over > 96 { self.close() }
        self.over = 0
    }

    /// The bar's drag.
    var handle: some Gesture {
        DragGesture(minimumDistance: 12, coordinateSpace: .global)
            .onChanged { self.drag($0.translation.height) }
            .onEnded { self.release(predicted: $0.predictedEndTranslation.height) }
    }
}

/// A page of its own, grown out of what was tapped. It can be pulled down or swiped back from the left
/// edge, and returns into what it came from. `covered` follows it for whatever lies underneath.
struct GrowingPage<Content: View>: View {
    let from: GrowFrom
    let onClosed: @MainActor () -> Void
    @ViewBuilder let content: (PagePull, @escaping @MainActor () -> Void) -> Content
    @State private var grown: CGFloat = 0
    @State private var leaving = false
    @State private var pull = PagePull()
    @State private var width: CGFloat = 1
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        self.content(self.pull, self.close)
            .opacity(self.still ? Double(self.grown) : 1)
            .mask { self.cut }
            .offset(y: self.pull.offset)
            .opacity(self.still ? 1 : Double(min(1, max(0, self.grown / 0.2))))
            .onGeometryChange(for: CGSize.self) { $0.size } action: {
                self.width = max(1, $0.width)
                self.pull.height = max(1, $0.height)
            }
            .overlay(alignment: .leading) {
                Color.clear
                    .frame(width: 24)
                    .contentShape(.rect)
                    .padding(.vertical, 64)
                    .gesture(self.edge)
                    .accessibilityHidden(true)
            }
            .allowsHitTesting(!self.leaving)
            .accessibilityAddTraits(.isModal)
            .accessibilityAction(.escape) { self.close() }
            .sensoryFeedback(.impact(weight: .light), trigger: self.pull.armed)
            .onAppear {
                self.pull.close = { self.close() }
                withAnimation(self.still ? .easeOut(duration: 0.2) : growMotion(back: false)) { self.grown = 1 }
            }
    }

    @ViewBuilder private var cut: some View {
        if self.still {
            Rectangle().ignoresSafeArea()
        } else {
            GeometryReader { box in
                let frame = box.frame(in: .global)
                // Square again once it fills the screen.
                Grown(
                    from: self.from.rect.offsetBy(dx: -frame.minX, dy: -frame.minY - self.pull.offset),
                    radius: self.from.radius, corner: self.grown >= 0.999 && self.pull.offset <= 0 ? 0 : 40, progress: self.grown)
            }
            .ignoresSafeArea()
        }
    }

    /// From the left edge it follows the finger a little, then goes back into what it came from.
    private var edge: some Gesture {
        DragGesture(minimumDistance: 16, coordinateSpace: .global)
            .onChanged { value in
                guard value.startLocation.x < 32, !self.leaving else { return }
                self.grown = 1 - min(1, max(0, value.translation.width) / self.width) * 0.2
            }
            .onEnded { value in
                guard value.startLocation.x < 32, !self.leaving else { return }
                if value.predictedEndTranslation.width > self.width * 0.5 {
                    self.close()
                } else {
                    withAnimation(growMotion(back: false)) { self.grown = 1 }
                }
            }
    }

    private func close() {
        guard !self.leaving else { return }
        self.leaving = true
        withAnimation(self.still ? .easeOut(duration: 0.2) : growMotion(back: true)) {
            self.grown = 0
        } completion: {
            self.onClosed()
        }
    }
}

/// A letter in the middle of the screen over a shade, grown out of what was tapped: the paper itself
/// travels from there, and goes back.
struct GrowingLetter<Content: View>: View {
    let from: GrowFrom
    let onClosed: @MainActor () -> Void
    @ViewBuilder let content: (@escaping @MainActor () -> Void) -> Content
    @State private var grown: CGFloat = 0
    @State private var leaving = false
    @State private var rest = CGRect.zero
    @State private var pulled: CGFloat = 0
    @State private var tall: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        let shade = self.rest.height > 0 ? max(0, 1 - self.pulled / self.rest.height) : 1
        let shift = self.still || self.rest == .zero
            ? CGSize.zero
            : CGSize(width: self.from.rect.midX - self.rest.midX, height: self.from.rect.midY - self.rest.midY)
        ZStack {
            Glass.scrim
                .opacity(Double(min(1, max(0, self.grown)) * shade))
                .ignoresSafeArea()
                .onTapGesture { self.close() }
                .accessibilityLabel("关闭")
                .accessibilityAddTraits(.isButton)
            // Kept short enough to fit: what does not fit scrolls.
            ScrollView {
                self.content(self.close)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { self.tall = $0 }
                    .opacity(self.still ? 1 : Double(min(1, max(0, (self.grown - 0.3) / 0.55))))
            }
            .scrollBounceBehavior(.basedOnSize)
            .frame(maxHeight: self.tall > 0 ? self.tall : nil)
            .overlay(alignment: .top) { AirmailEdge() }
            .background(Glass.paper)
            .mask {
                GeometryReader { box in
                    let start = CGRect(
                        x: (box.size.width - self.from.rect.width) / 2, y: (box.size.height - self.from.rect.height) / 2,
                        width: self.from.rect.width, height: self.from.rect.height)
                    Grown(from: start, radius: self.from.radius, corner: Glass.Radius.paper, progress: self.still ? 1 : self.grown)
                }
            }
            .shadow(color: .black.opacity(0.18 * Double(min(1, max(0, self.grown)))), radius: 24, y: 12)
            .padding(10)
            .opacity(Double(min(1, max(0, self.grown / 0.16))))
            .offset(x: shift.width * (1 - self.grown), y: shift.height * (1 - self.grown) + self.pulled)
            // Measured outside everything that moves it: where the letter rests.
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { if self.pulled == 0, self.rest.size != $0.size { self.rest = $0 } }
            .simultaneousGesture(self.drag)
            .accessibilityAddTraits(.isModal)
            .accessibilityAction(.escape) { self.close() }
        }
        .allowsHitTesting(!self.leaving)
        .onAppear {
            // The first pass measures where the letter rests.
            Task { @MainActor in
                withAnimation(self.still ? .easeOut(duration: 0.2) : growMotion(back: false)) { self.grown = 1 }
            }
        }
    }

    /// Pulled down, the letter goes back to what it came from.
    private var drag: some Gesture {
        DragGesture(minimumDistance: 24, coordinateSpace: .global)
            .onChanged { value in
                guard value.translation.height > abs(value.translation.width) else { return }
                self.pulled = max(0, value.translation.height)
            }
            .onEnded { value in
                if self.pulled > self.rest.height * 0.3 || (self.pulled > 0 && value.predictedEndTranslation.height > self.rest.height * 0.6) {
                    self.close()
                } else {
                    withAnimation(.spring(response: 0.3, dampingFraction: 0.82)) { self.pulled = 0 }
                }
            }
    }

    private func close() {
        guard !self.leaving else { return }
        self.leaving = true
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        withAnimation(self.still ? .easeOut(duration: 0.2) : growMotion(back: true)) {
            self.grown = 0
        } completion: {
            self.onClosed()
        }
    }
}
