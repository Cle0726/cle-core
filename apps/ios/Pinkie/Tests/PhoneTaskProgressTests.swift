import Testing
@testable import Pinkie

/// The same cases as Android's PhoneTaskProgressTest.
struct PhoneTaskProgressTests {
    private let here = PhoneScene()
    private let sent = PhoneScene(pending: true)
    private let streaming = PhoneScene(pending: true, replying: true)

    private func running(_ id: String = "a", stage: String = "", steps: Int = 0) -> PhoneTask {
        PhoneTask(id: id, state: "running", stage: stage, steps: steps)
    }

    private func done(_ id: String = "a", failed: Int = 0, hasWork: Bool = false) -> PhoneTask {
        PhoneTask(id: id, state: "done", failed: failed, hasWork: hasWork)
    }

    private func answered(_ progress: PhoneTaskProgress, _ task: PhoneTask?) -> PhoneTaskProgress {
        var next = progress
        next.requested()
        next.received(next.generation, task)
        return next
    }

    private func missed(_ progress: PhoneTaskProgress) -> PhoneTaskProgress {
        var next = progress
        next.requested()
        next.failed(next.generation)
        return next
    }

    private let fresh = PhoneTaskProgress(session: "one")

    @Test func holdsTheReplyPlaceUntilItsFirstText() {
        let waiting = self.fresh.status(self.sent)
        #expect(waiting.text == "正在处理")
        #expect(waiting.inReply)
        let flowing = self.answered(self.fresh, nil).status(self.streaming)
        #expect(flowing.text == nil)
        #expect(!flowing.inReply)
    }

    @Test func aRealStageComesFirstAndNothingIsMadeUp() {
        #expect(self.answered(self.fresh, self.running(stage: " 在查资料 ", steps: 3)).status(self.sent).text == "在查资料")
        #expect(self.answered(self.fresh, self.running(stage: "在查资料")).status(self.streaming).text == "在查资料")
        #expect(self.answered(self.fresh, self.running()).status(self.here).text == "正在处理")
        #expect(self.answered(self.fresh, self.running(steps: 3)).status(self.here).text == "正在处理 · 已做 3 步")
    }

    @Test func theLastTurnsEndDoesNotCoverANewMessage() {
        let status = self.answered(self.fresh, self.done(hasWork: true)).status(self.sent)
        #expect(status.text == "正在处理")
        #expect(status.inReply)
        #expect(status.refreshAfter == .seconds(3))
    }

    @Test func doneNeverSaysAFileIsReady() {
        #expect(self.answered(self.fresh, self.done()).status(self.here).text == "已完成")
        #expect(self.answered(self.fresh, self.done(failed: 2, hasWork: true)).status(self.here).text == "已完成 · 2 步失败 · 有作品")
        #expect(self.answered(self.fresh, PhoneTask(id: "a", state: "stopped")).status(self.here).text == "已停止")
        #expect(self.answered(self.fresh, nil).status(self.here).text == nil)
    }

    @Test func aTakenOverComputerIsNotShownAsTheAssistantAtWork() {
        let status = self.answered(self.fresh, self.running(stage: "在点网页")).status(PhoneScene(pending: true, takenOver: true))
        #expect(status.text == "电脑接管中")
        #expect(!status.inReply)
        #expect(status.refreshAfter == .seconds(3))
        #expect(self.answered(self.fresh, self.done()).status(PhoneScene(takenOver: true)).text == "已完成")
    }

    @Test func nothingIsAskedInTheBackgroundOrWithoutTheComputer() {
        let busy = self.answered(self.fresh, self.running(stage: "在查资料"))
        #expect(busy.status(PhoneScene(foreground: false)).refreshAfter == nil)
        let cut = busy.status(PhoneScene(pending: true, connected: false))
        #expect(cut.refreshAfter == nil)
        #expect(cut.text == "电脑未连接")
        #expect(!cut.inReply)
        #expect(self.answered(self.fresh, self.done()).status(PhoneScene(connected: false)).text == "已完成")
    }

    @Test func asksOnceThenOnlyWhileSomethingIsGoingOn() {
        #expect(self.fresh.status(self.here).refreshAfter == .zero)
        #expect(self.answered(self.fresh, nil).status(self.here).refreshAfter == nil)
        #expect(self.answered(self.fresh, self.running()).status(self.here).refreshAfter == .seconds(3))
        #expect(self.answered(self.answered(self.fresh, self.running()), self.done()).status(self.here).refreshAfter == nil)
    }

    @Test func aSlowRequestIsNeverDoubled() {
        var asking = self.answered(self.fresh, self.running())
        asking.requested()
        #expect(asking.status(self.sent).refreshAfter == nil)
        // A message sent meanwhile is not forgotten: it is asked about as soon as the slow answer is in.
        var late = asking
        late.poke()
        #expect(late.status(self.sent).refreshAfter == nil)
        late.received(late.generation, self.done())
        #expect(late.status(self.here).refreshAfter == .zero)
    }

    @Test func failuresBackOffAndASuccessStartsOver() {
        var progress = self.answered(self.fresh, self.running(stage: "在查资料"))
        var waits: [Duration?] = []
        for _ in 0..<6 {
            progress = self.missed(progress)
            waits.append(progress.status(self.here).refreshAfter)
        }
        #expect(waits == [.seconds(6), .seconds(12), .seconds(24), .seconds(30), .seconds(30), .seconds(30)])
        #expect(progress.status(self.here).text == "暂时读不到进度")
        let back = self.answered(progress, self.running(stage: "在写"))
        #expect(back.status(self.here).refreshAfter == .seconds(3))
        #expect(back.status(self.here).text == "在写")
    }

    @Test func withNothingKnownToBeGoingOnItGivesUpUntilPoked() {
        let two = self.missed(self.missed(self.fresh))
        #expect(two.status(self.here).refreshAfter == .seconds(12))
        var three = self.missed(two)
        #expect(three.status(self.here).refreshAfter == nil)
        #expect(three.status(self.here).text == "暂时读不到进度")
        three.poke()
        #expect(three.status(self.here).refreshAfter == .zero)
    }

    @Test func anotherConversationDropsTheOldAnswers() {
        var old = self.answered(self.fresh, self.running(stage: "旧的"))
        old.requested()
        var new = old
        new.open("two")
        #expect(new.status(self.here).text == nil)
        #expect(new.status(self.here).refreshAfter == .zero)
        var asking = new
        asking.requested()
        var late = asking
        late.received(old.generation, self.done())
        late.failed(old.generation)
        late.cancelled(old.generation)
        #expect(late == asking)
        // Coming back to the first conversation does not revive what was asked before.
        var again = asking
        again.open("one")
        var revived = again
        revived.received(old.generation, self.done())
        #expect(revived == again)
        var same = old
        same.open("one")
        #expect(same == old)
    }

    @Test func aReconnectionDropsTheOldAnswers() {
        var old = self.missed(self.answered(self.fresh, self.running(stage: "在查资料")))
        old.requested()
        var new = old
        new.reconnected()
        var late = new
        late.received(old.generation, self.done())
        late.failed(old.generation)
        #expect(late == new)
        #expect(new.status(self.here).refreshAfter == .zero)
        #expect(new.status(self.here).text == "在查资料")
    }

    @Test func anEndIsNotUndoneByALateRunning() {
        let ended = self.answered(self.answered(self.fresh, self.running()), self.done())
        #expect(self.answered(ended, self.running()).status(self.here).text == "已完成")
        #expect(self.answered(ended, self.running()).status(self.here).refreshAfter == nil)
        let next = self.answered(ended, self.running("b", stage: "新的一轮"))
        #expect(next.status(self.here).text == "新的一轮")
        #expect(self.answered(next, self.running("a", stage: "迟到的")).status(self.here).text == "新的一轮")
    }

    @Test func aDroppedRequestIsAskedAgain() {
        var dropped = self.fresh
        dropped.requested()
        dropped.cancelled(dropped.generation)
        #expect(dropped.status(self.here).refreshAfter == .zero)
    }
}
