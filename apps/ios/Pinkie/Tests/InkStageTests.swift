import Testing
@testable import Pinkie

struct InkStageTests {
    private let start = [InkStage.Layer(id: 0, state: .name, born: -5000)]

    @Test func theOldPictureStaysUntilTheNewOneIsDrawing() {
        let layers = InkStage.arrive(self.start, .thinking, at: 0)

        #expect(InkStage.opacity(layers, 0, at: InkStage.holdMs) == 1)
        #expect(InkStage.opacity(layers, 1, at: 0) == 1)
        #expect(InkStage.opacity(layers, 0, at: InkStage.holdMs + InkStage.fadeMs) == 0)
    }

    @Test func aShortReplyEndsOnTheNameAlone() {
        var layers = self.start
        var now: CGFloat = 0
        for state in [InkState.thinking, .reply, .done, .name] {
            layers = InkStage.arrive(layers, state, at: now)
            now += 80
        }

        #expect(InkStage.prune(layers, at: 2000).map(\.state) == [.name])
    }

    @Test func aChangeDuringAChangeGoesOnFromWhatIsShown() {
        var layers = InkStage.arrive(self.start, .thinking, at: 0)
        let before = InkStage.opacity(layers, 0, at: 300)
        layers = InkStage.arrive(layers, .search, at: 300)

        #expect(InkStage.opacity(layers, 0, at: 300) == before)
    }

    @Test func theSameStateAgainDoesNotRestartThePen() {
        let layers = InkStage.arrive(self.start, .thinking, at: 0)

        #expect(InkStage.arrive(layers, .thinking, at: 500) == layers)
    }
}
