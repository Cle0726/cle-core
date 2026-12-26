package ai.openclaw.app.pinkie

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PhoneTaskProgressTest {
  private val here = PhoneScene(pending = false, replying = false, takenOver = false, foreground = true, connected = true)
  private val sent = here.copy(pending = true)

  private fun running(
    id: String = "a",
    stage: String = "",
    steps: Int = 0,
  ) = PhoneTask(id, "running", stage, steps)

  private fun done(
    id: String = "a",
    failed: Int = 0,
    hasWork: Boolean = false,
  ) = PhoneTask(id, "done", failed = failed, hasWork = hasWork)

  private fun PhoneTaskProgress.answered(task: PhoneTask?) = requested().received(generation, task)

  private fun PhoneTaskProgress.missed() = requested().failed(generation)

  private fun fresh() = PhoneTaskProgress("one")

  @Test
  fun holdsTheReplyPlaceUntilItsFirstText() {
    val waiting = fresh().status(sent)
    assertEquals("正在处理", waiting.text)
    assertTrue(waiting.inReply)
    val streaming = fresh().answered(null).status(sent.copy(replying = true))
    assertNull(streaming.text)
    assertFalse(streaming.inReply)
  }

  @Test
  fun aRealStageComesFirstAndNothingIsMadeUp() {
    assertEquals("在查资料", fresh().answered(running(stage = " 在查资料 ", steps = 3)).status(sent).text)
    assertEquals("在查资料", fresh().answered(running(stage = "在查资料")).status(sent.copy(replying = true)).text)
    assertEquals("正在处理", fresh().answered(running()).status(here).text)
    assertEquals("正在处理 · 已做 3 步", fresh().answered(running(steps = 3)).status(here).text)
  }

  @Test
  fun theLastTurnsEndDoesNotCoverANewMessage() {
    val status = fresh().answered(done(hasWork = true)).status(sent)
    assertEquals("正在处理", status.text)
    assertTrue(status.inReply)
    assertEquals(3_000L, status.refreshAfterMs)
  }

  @Test
  fun doneNeverSaysAFileIsReady() {
    assertEquals("已完成", fresh().answered(done()).status(here).text)
    assertEquals("已完成 · 2 步失败 · 有作品", fresh().answered(done(failed = 2, hasWork = true)).status(here).text)
    assertEquals("已停止", fresh().answered(PhoneTask("a", "stopped")).status(here).text)
    assertNull(fresh().answered(null).status(here).text)
  }

  @Test
  fun aTakenOverComputerIsNotShownAsTheAssistantAtWork() {
    val status = fresh().answered(running(stage = "在点网页")).status(sent.copy(takenOver = true))
    assertEquals("电脑接管中", status.text)
    assertFalse(status.inReply)
    assertEquals(3_000L, status.refreshAfterMs)
    assertEquals("已完成", fresh().answered(done()).status(here.copy(takenOver = true)).text)
  }

  @Test
  fun nothingIsAskedInTheBackgroundOrWithoutTheComputer() {
    val busy = fresh().answered(running(stage = "在查资料"))
    assertNull(busy.status(here.copy(foreground = false)).refreshAfterMs)
    val cut = busy.status(sent.copy(connected = false))
    assertNull(cut.refreshAfterMs)
    assertEquals("电脑未连接", cut.text)
    assertFalse(cut.inReply)
    assertEquals("已完成", fresh().answered(done()).status(here.copy(connected = false)).text)
  }

  @Test
  fun asksOnceThenOnlyWhileSomethingIsGoingOn() {
    assertEquals(0L, fresh().status(here).refreshAfterMs)
    assertNull(fresh().answered(null).status(here).refreshAfterMs)
    assertEquals(3_000L, fresh().answered(running()).status(here).refreshAfterMs)
    val over = fresh().answered(running()).answered(done())
    assertNull(over.status(here).refreshAfterMs)
  }

  @Test
  fun aSlowRequestIsNeverDoubled() {
    val asking = fresh().answered(running()).requested()
    assertNull(asking.status(sent).refreshAfterMs)
    // A message sent meanwhile is not forgotten: it is asked about as soon as the slow answer is in.
    val late = asking.poke()
    assertNull(late.status(sent).refreshAfterMs)
    assertEquals(0L, late.received(late.generation, done()).status(here).refreshAfterMs)
  }

  @Test
  fun failuresBackOffAndASuccessStartsOver() {
    var progress = fresh().answered(running(stage = "在查资料"))
    val waits =
      List(6) {
        progress = progress.missed()
        progress.status(here).refreshAfterMs
      }
    assertEquals(listOf(6_000L, 12_000L, 24_000L, 30_000L, 30_000L, 30_000L), waits)
    assertEquals("暂时读不到进度", progress.status(here).text)
    val back = progress.answered(running(stage = "在写"))
    assertEquals(3_000L, back.status(here).refreshAfterMs)
    assertEquals("在写", back.status(here).text)
  }

  @Test
  fun withNothingKnownToBeGoingOnItGivesUpUntilPoked() {
    val two = fresh().missed().missed()
    assertEquals(12_000L, two.status(here).refreshAfterMs)
    val three = two.missed()
    assertNull(three.status(here).refreshAfterMs)
    assertEquals("暂时读不到进度", three.status(here).text)
    assertEquals(0L, three.poke().status(here).refreshAfterMs)
  }

  @Test
  fun anotherConversationDropsTheOldAnswers() {
    val old = fresh().answered(running(stage = "旧的")).requested()
    val new = old.opened("two")
    assertNull(new.status(here).text)
    assertEquals(0L, new.status(here).refreshAfterMs)
    val asking = new.requested()
    assertEquals(asking, asking.received(old.generation, done()))
    assertEquals(asking, asking.failed(old.generation))
    assertEquals(asking, asking.cancelled(old.generation))
    // Coming back to the first conversation does not revive what was asked before.
    val again = asking.opened("one")
    assertEquals(again, again.received(old.generation, done()))
    assertEquals(old, old.opened("one"))
  }

  @Test
  fun aReconnectionDropsTheOldAnswers() {
    val old = fresh().answered(running(stage = "在查资料")).missed().requested()
    val new = old.reconnected()
    assertEquals(new, new.received(old.generation, done()))
    assertEquals(new, new.failed(old.generation))
    assertEquals(0L, new.status(here).refreshAfterMs)
    assertEquals("在查资料", new.status(here).text)
  }

  @Test
  fun anEndIsNotUndoneByALateRunning() {
    val ended = fresh().answered(running()).answered(done())
    assertEquals("已完成", ended.answered(running()).status(here).text)
    assertNull(ended.answered(running()).status(here).refreshAfterMs)
    val next = ended.answered(running("b", stage = "新的一轮"))
    assertEquals("新的一轮", next.status(here).text)
    assertEquals("新的一轮", next.answered(running("a", stage = "迟到的")).status(here).text)
  }

  @Test
  fun aDroppedRequestIsAskedAgain() {
    val dropped = fresh().requested()
    val free = dropped.cancelled(dropped.generation)
    assertEquals(0L, free.status(here).refreshAfterMs)
  }
}
