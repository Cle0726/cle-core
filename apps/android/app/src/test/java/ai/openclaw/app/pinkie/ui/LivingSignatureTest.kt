package ai.openclaw.app.pinkie.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LivingSignatureTest {
  @Test
  fun lightTravelsLeftToRightWithoutFlashingAcrossTheLoop() {
    assertEquals("Super Pinkie", CHAT_SIGNATURE)
    val thinking = InkFrame(InkTitle(Signature.Thinking))
    var previous = -1
    for (i in 0..20) {
      val x = i / 20f
      assertEquals(0f, thinking.lightAt(x, 0f), 0f)
      assertEquals(0f, thinking.lightAt(x, 1f), 0f)
      val peak = (0..100).maxBy { thinking.lightAt(x, it / 100f) }
      assertTrue(peak > previous)
      assertTrue(thinking.lightAt(x, peak / 100f) > 0.99f)
      previous = peak
    }
  }

  @Test
  fun everyStateMeetsAtTheSameBaselineWithoutATintJump() {
    for (state in Signature.entries) {
      val atSwitch = InkFrame(InkTitle(state), progress = 0f, captionY = 1f)
      assertEquals(0f, atSwitch.rest, 0f)
      assertEquals(0f, atSwitch.captionAlpha, 0f)
      assertEquals(0f, atSwitch.lightAt(0.5f, 0.5f), 0f)
      val reduced = InkFrame(InkTitle(state))
      for (i in 0..10) assertEquals(0f, reduced.lightAt(i / 10f, 0f), 0f)
    }
  }
}
