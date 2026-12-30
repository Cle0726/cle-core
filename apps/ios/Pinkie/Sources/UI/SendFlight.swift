import SwiftUI

/// Words on their way from the composer to their place in the conversation: one piece of paper all the
/// way, rising a little as it goes. The same flight as on Android.
@MainActor
@Observable
final class SendFlights {
    struct Flight {
        let id = UUID()
        let words: String
        let shell: CGRect
        let field: CGRect
        /// The message that will lie there, once the conversation has it.
        var row: String?
        var target: CGRect?
        var started = false
    }

    private(set) var flight: Flight?
    fileprivate var travel = 0.0
    /// Where the composer and its text field stand, in global coordinates.
    @ObservationIgnored var shell = CGRect.zero
    @ObservationIgnored var field = CGRect.zero

    var flying: Bool { self.flight != nil }

    func launch(_ words: String) {
        let clean = words.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty, !self.shell.isEmpty, !self.field.isEmpty else { return }
        self.travel = 0
        self.flight = Flight(words: clean, shell: self.shell, field: self.field)
    }

    func cancel() { self.flight = nil }

    /// The newest message of the user's is the one in the air.
    func claim(_ row: String?) {
        guard let row, self.flight != nil, self.flight?.row == nil else { return }
        self.flight?.row = row
    }

    fileprivate func land(at target: CGRect, row: String) {
        guard self.flight?.row == row, !target.isEmpty, self.flight?.started == false, let id = self.flight?.id else { return }
        self.flight?.target = target
        self.flight?.started = true
        Task { @MainActor in
            // The list scrolls to its end first.
            try? await Task.sleep(for: .milliseconds(30))
            guard self.flight?.id == id else { return }
            withAnimation(.timingCurve(0.21, 0.72, 0.24, 1, duration: 0.34)) {
                self.travel = 1
            } completion: {
                if self.flight?.id == id { self.flight = nil }
            }
        }
    }

    fileprivate func holds(_ row: String) -> Bool { self.flight?.row == row }
}

extension View {
    /// The row a flying message comes down on: unseen until it has arrived.
    func flightTarget(_ flights: SendFlights, row: String) -> some View {
        self.modifier(FlightTarget(flights: flights, row: row))
    }

    /// Draws whatever is in the air above everything on this page, the composer too.
    func flightOverlay(_ flights: SendFlights) -> some View {
        self.overlay { FlightOverlay(flights: flights) }
    }
}

private struct FlightTarget: ViewModifier {
    let flights: SendFlights
    let row: String

    func body(content: Content) -> some View {
        let held = self.flights.holds(self.row)
        content
            .opacity(held ? 0 : 1)
            .background {
                // Only attach global geometry observation during an active send flight so scrolling
                // and keyboard motion never trigger per-bubble layout feedback loops.
                if self.flights.flying {
                    FlightMeasure(flights: self.flights, row: self.row, held: held)
                }
            }
    }
}

private struct FlightMeasure: View {
    let flights: SendFlights
    let row: String
    let held: Bool
    @State private var place = CGRect.zero

    var body: some View {
        Color.clear
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frame in
                self.place = frame
                if self.held { self.flights.land(at: frame, row: self.row) }
            }
            // The row may have been measured before it was claimed.
            .onChange(of: self.held, initial: true) { _, mine in
                if mine, !self.place.isEmpty { self.flights.land(at: self.place, row: self.row) }
            }
    }
}

private struct FlightOverlay: View {
    let flights: SendFlights

    var body: some View {
        GeometryReader { space in
            let origin = space.frame(in: .global).origin
            if let flight = self.flights.flight {
                FlyingPaper(
                    travel: self.flights.travel,
                    words: flight.words,
                    shell: flight.shell.offsetBy(dx: -origin.x, dy: -origin.y),
                    field: flight.field.offsetBy(dx: -origin.x, dy: -origin.y),
                    target: flight.target?.offsetBy(dx: -origin.x, dy: -origin.y))
                    .id(flight.id)
                    // A message that never comes must not leave its words hanging.
                    .task {
                        try? await Task.sleep(for: .milliseconds(1500))
                        if self.flights.flight?.id == flight.id, self.flights.flight?.started == false { self.flights.cancel() }
                    }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

private struct FlyingPaper: View, Animatable {
    var travel: Double
    let words: String
    let shell: CGRect
    let field: CGRect
    let target: CGRect?
    @Environment(\.colorScheme) private var scheme

    nonisolated var animatableData: Double {
        get { MainActor.assumeIsolated { self.travel } }
        set { MainActor.assumeIsolated { self.travel = newValue } }
    }

    var body: some View {
        let t = self.target == nil ? 0 : self.travel
        let to = self.target ?? self.shell
        let arc = CGFloat(4 * t * (1 - t))
        let lift = min(1, max(0, t / 0.25))
        let frame = CGRect(
            x: mix(self.shell.minX, to.minX, t) + 9 * arc,
            y: mix(self.shell.minY, to.minY, t) - 18 * arc,
            width: mix(self.shell.width, to.width, t),
            height: mix(self.shell.height, to.height, t))
        // The composer's round corners turn into the bubble's.
        let shape = UnevenRoundedRectangle(
            topLeadingRadius: mix(Glass.Radius.card, 18, t), bottomLeadingRadius: mix(Glass.Radius.card, 18, t),
            bottomTrailingRadius: mix(Glass.Radius.card, 5, t), topTrailingRadius: mix(Glass.Radius.card, 18, t),
            style: .continuous)
        let at = CGPoint(
            x: mix(self.field.minX - MyBubble.pad.width, to.minX, t) + 9 * arc,
            y: mix(self.field.minY, to.minY, t) - 18 * arc)
        ZStack(alignment: .topLeading) {
            ZStack {
                shape.fill(Glass.paper)
                shape.fill(MyBubble.fill(self.scheme)).opacity(lift)
            }
            .lift(.resting)
            .opacity(lift)
            .frame(width: frame.width, height: frame.height)
            .offset(x: frame.minX, y: frame.minY)
            // The typed words are lifted out of the field and give way to the bubble's own.
            Text(self.words)
                .foregroundStyle(Glass.ink)
                .frame(width: self.field.width, alignment: .leading)
                .offset(x: at.x + MyBubble.pad.width, y: at.y + MyBubble.pad.height)
                .opacity(1 - lift)
            Text(self.words)
                .foregroundStyle(MyBubble.words(self.scheme))
                .padding(.horizontal, MyBubble.pad.width)
                .padding(.vertical, MyBubble.pad.height)
                .frame(width: to.width, alignment: .leading)
                .offset(x: at.x, y: at.y)
                .opacity(self.target == nil ? 0 : lift)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

private func mix(_ from: CGFloat, _ to: CGFloat, _ amount: Double) -> CGFloat { from + (to - from) * CGFloat(amount) }
