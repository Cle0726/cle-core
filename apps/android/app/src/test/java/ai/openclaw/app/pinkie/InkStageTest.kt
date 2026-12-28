package ai.openclaw.app.pinkie

import ai.openclaw.app.pinkie.ui.INK_FADE_MS
import ai.openclaw.app.pinkie.ui.INK_HOLD_MS
import ai.openclaw.app.pinkie.ui.InkLayer
import ai.openclaw.app.pinkie.ui.Signature
import ai.openclaw.app.pinkie.ui.inkArrive
import ai.openclaw.app.pinkie.ui.inkOpacity
import ai.openclaw.app.pinkie.ui.inkPrune
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class InkStageTest {
  private val start = listOf(InkLayer(0, Signature.Name, -5_000f))

  /** Plays the changes frame by frame and returns the layers left at the end. */
  private fun play(changes: Map<Int, Signature>): List<InkLayer> {
    var layers = start
    for (now in 0..2_000 step 8) {
      changes[now]?.let { layers = inkArrive(layers, it, now.toFloat()) }
      layers = inkPrune(layers, now.toFloat())
      // Some picture that has had time to be drawn is always fully there.
      val whole =
        layers.indices.any {
          inkOpacity(layers, it, now.toFloat()) >= 0.99f && (layers[it].retired ?: now.toFloat()) - layers[it].born >= INK_HOLD_MS
        }
      val justChanged = layers.indices.any { inkOpacity(layers, it, now.toFloat()) >= 0.6f && layers[it].born < now - INK_HOLD_MS }
      assertTrue("blank at $now", whole || justChanged)
      assertTrue("pile at $now", layers.size <= 6)
    }
    return layers
  }

  @Test
  fun aChangeKeepsTheOldPictureUntilTheNewOneIsDrawing() {
    val layers = inkArrive(start, Signature.Thinking, 0f)

    assertEquals(1f, inkOpacity(layers, 0, INK_HOLD_MS), 0.001f)
    assertEquals(1f, inkOpacity(layers, 1, 0f), 0.001f)
    assertEquals(0f, inkOpacity(layers, 0, INK_HOLD_MS + INK_FADE_MS), 0.001f)
  }

  @Test
  fun aShortReplyNeverLeavesThePaperEmpty() {
    val left = play(mapOf(0 to Signature.Thinking, 80 to Signature.Reply, 160 to Signature.Done, 240 to Signature.Name))

    assertEquals(listOf(Signature.Name), left.map { it.frame })
  }

  @Test
  fun aChangeDuringAChangeGoesOnFromWhatIsShown() {
    var layers = inkArrive(start, Signature.Thinking, 0f)
    val before = inkOpacity(layers, 0, 300f)
    layers = inkArrive(layers, Signature.Search, 300f)

    assertEquals(before, inkOpacity(layers, 0, 300f), 0.001f)
    play(mapOf(0 to Signature.Thinking, 304 to Signature.Search, 400 to Signature.Read, 1_200 to Signature.Name))
  }

  @Test
  fun theSameStateAgainDoesNotRestartThePen() {
    val layers = inkArrive(start, Signature.Thinking, 0f)

    assertEquals(layers, inkArrive(layers, Signature.Thinking, 500f))
  }
}
