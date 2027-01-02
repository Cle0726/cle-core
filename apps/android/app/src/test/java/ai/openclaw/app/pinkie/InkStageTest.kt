package ai.openclaw.app.pinkie

import ai.openclaw.app.pinkie.ui.InkFrame
import ai.openclaw.app.pinkie.ui.InkStage
import ai.openclaw.app.pinkie.ui.InkTitle
import ai.openclaw.app.pinkie.ui.Signature
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class InkStageTest {
  private val name = InkTitle(Signature.Name)
  private val thinking = InkTitle(Signature.Thinking)
  private val done = InkTitle(Signature.Done)
  private val waiting = InkTitle(Signature.Waiting)
  private val failed = InkTitle(Signature.Failed)

  @Test
  fun titlePresentsFirstActivityImmediatelyAndKeepsOneBeatForFastReplies() {
    val stage = InkStage(name)
    stage.present(thinking, 0)
    assertEquals(InkFrame(thinking), stage.frame)
    stage.present(done, 45)
    assertEquals(thinking, stage.frame.title)
    assertEquals(480L, requireNotNull(stage.wakeAt))
    stage.advance(0f, 480)
    stage.advance(580f, 1060)
    assertEquals(InkFrame(done), stage.frame)
    stage.present(thinking, 1061)
    assertEquals(InkFrame(thinking), stage.frame)
    stage.present(waiting, 1070)
    assertTrue(stage.moving)
    assertNull(stage.wakeAt)
    stage.present(done, 1090, reduced = true)
    assertEquals(InkFrame(done), stage.frame)
    assertFalse(stage.moving)
  }

  @Test
  fun onlyTheKnotAndTheEmptyCaptionAreShared() {
    for ((old, new) in listOf(name to thinking, thinking to done, done to name, done to waiting)) {
      val stage = InkStage(old)
      stage.request(new, 0)
      for (ms in 1L..580L) {
        val before = stage.frame
        stage.advance(1f, ms)
        val after = stage.frame
        if (before.title != after.title) {
          assertTrue(before.progress < 0.005f && after.progress == 0f)
          assertTrue(before.captionAlpha < 0.001f && after.captionAlpha == 0f)
          assertEquals(0f, after.travel, 0f)
          assertEquals(0f, after.rest, 0f)
        }
        assertTrue(after.drawn > 0f || after.trail == 1f)
        assertTrue(after.progress in 0f..1f)
        assertTrue(after.captionAlpha in 0f..1f)
      }
      assertEquals(InkFrame(new), stage.frame)
      assertFalse(stage.moving)
      assertNull(stage.wakeAt)
    }
  }

  @Test
  fun stalledFramesCannotSkipTheInkBetweenTwoPictures() {
    for ((old, new) in listOf(name to thinking, waiting to name, done to waiting)) {
      val stage = InkStage(old)
      stage.request(new, 0)
      var now = 0L
      var withdrawn = false
      var knot = false
      var writing = false
      for (gap in listOf(450, 30, 220, 20, 340, 160, 170, 300, 100)) {
        now += gap
        stage.advanceFrame(gap.toFloat(), now)
        val frame = stage.frame
        if (frame.title == old && frame.drawn in 0.1f..0.9f) withdrawn = true
        if (frame.drawn == 0f && frame.trail == 1f) knot = true
        if (frame.title == new && frame.drawn > 0f) {
          assertTrue(withdrawn && knot)
          if (frame.drawn < 1f) writing = true
        }
      }
      assertTrue(writing)
      assertEquals(InkFrame(new), stage.frame)
      assertFalse(stage.moving)
    }
  }

  @Test
  fun ordinaryChangesFinishWritingThenHoldForSevenHundredMilliseconds() {
    val stage = InkStage(name)
    stage.request(thinking, 0)
    stage.advance(330f, 330)
    stage.request(InkTitle(Signature.Reply), 330)
    stage.advance(250f, 580)
    stage.request(InkTitle(Signature.Write), 640)
    stage.request(done, 710)
    assertEquals(InkFrame(thinking), stage.frame)
    assertEquals(1280L, requireNotNull(stage.wakeAt))
    stage.advance(699f, 1279)
    assertFalse(stage.moving)
    stage.advance(1f, 1280)
    assertTrue(stage.moving)
    stage.advance(580f, 1860)
    assertEquals(InkFrame(done), stage.frame)
  }

  @Test
  fun withdrawalCanSkipAnObsoleteDestination() {
    val stage = InkStage(thinking)
    stage.request(InkTitle(Signature.Reply), 0)
    stage.advance(120f, 120)
    stage.request(done, 120)
    stage.advance(120f, 240)
    assertEquals(InkFrame(done, 0f, 1f), stage.frame)
    stage.advance(340f, 580)
    assertEquals(InkFrame(done), stage.frame)
  }

  @Test
  fun urgentChangesKeepEveryInterruptedFrameAndBypassTheHold() {
    for (at in 0L..650L step 5) {
      val stage = InkStage(name)
      stage.request(thinking, 0)
      stage.advance(at.toFloat(), at)
      val shown = stage.frame
      stage.request(waiting, at)
      assertEquals(shown, stage.frame)
      stage.request(done, at + 1)
      stage.advance(580f, at + 580)
      assertEquals(InkFrame(waiting), stage.frame)
      stage.request(failed, at + 590)
      stage.advance(580f, at + 1170)
      assertEquals(InkFrame(failed), stage.frame)
      assertNull(stage.wakeAt)
    }
  }

  @Test
  fun returningToTheVisiblePictureReversesWithoutRestarting() {
    val stage = InkStage(waiting)
    stage.request(done, 0)
    stage.advance(120f, 120)
    val shown = stage.frame
    stage.request(waiting, 120)
    assertEquals(shown, stage.frame)
    stage.advance(20f, 140)
    assertTrue(stage.frame.progress > shown.progress)
    stage.request(waiting, 140)
    stage.advance(150f, 290)
    assertEquals(InkFrame(waiting), stage.frame)
  }

  @Test
  fun changingOnlyTheWordsDoesNotRetraceThePicture() {
    val read = InkTitle(Signature.Read, "正在读文件")
    val page = InkTitle(Signature.Read, "正在看网页")
    val stage = InkStage(read)
    stage.request(page, 0)
    stage.advance(120f, 120)
    assertEquals(InkFrame(page, 1f, 1f), stage.frame)
    stage.advance(160f, 280)
    assertEquals(InkFrame(page), stage.frame)
    stage.request(read, 290)
    stage.request(page, 310)
    assertNull(stage.wakeAt)
  }

  @Test
  fun reducedMotionClearsTheClockAndPendingWork() {
    val stage = InkStage(name)
    stage.request(thinking, 0)
    stage.advance(440f, 440)
    stage.request(done, 440)
    stage.request(waiting, 450, reduced = true)
    assertEquals(InkFrame(waiting), stage.frame)
    assertFalse(stage.moving)
    assertNull(stage.wakeAt)
  }

  @Test
  fun releasingTheSignatureContinuesFromTheFinger() {
    val stage = InkStage(name)
    stage.scrub(0.5f)
    stage.advance(85f, 85)
    assertEquals(0.75f, stage.frame.progress, 0.001f)
    stage.advance(85f, 170)
    assertEquals(InkFrame(name), stage.frame)
  }
}
