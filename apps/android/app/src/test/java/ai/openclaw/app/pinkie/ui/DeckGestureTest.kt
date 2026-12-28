package ai.openclaw.app.pinkie.ui

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DeckGestureTest {
  @Test
  fun tabChangeDismissesInputBeforeSwitchingAndDragTicksOnlyOnce() =
    runTest {
      val events = mutableListOf<String>()
      val deck = Deck(HomeTab.CHAT, backgroundScope, { events.add(it.name) }) { events.add("tick") }
      deck.select(HomeTab.CHAT) { events.add("hide") }
      deck.catchPage()
      deck.drag(0.48f)
      assertTrue(events.isEmpty())
      deck.drag(0.51f)
      deck.drag(0.46f)
      deck.drag(0.52f)
      assertEquals(listOf("tick"), events)
      deck.select(HomeTab.WORK) { events.add("hide") }
      assertEquals(listOf("tick", "hide", "WORK"), events)
    }

  @Test
  fun foldedDockClearsTheComposerBeforeWideningDuringKeyboardDismissal() {
    for (width in listOf(320f, 412f, 840f)) {
      assertEquals(RibbonPlacement(0f, 0f, 0f), ribbonPlacement(1f, 0f, width))
      assertEquals(RibbonPlacement(1f, 1f, 0f), ribbonPlacement(1f, 1f, width))
      assertEquals(RibbonPlacement(1f, 1f, 0f), ribbonPlacement(0f, 0.5f, width))
      for (step in 0..100) {
        val position = step / 100f
        for (fold in listOf(1f, 0.9f, 0.7f, 0.5f, 0f)) {
          val placement = ribbonPlacement(fold, position, width)
          if (placement.rise < 1f) {
            assertEquals(0f, placement.spread, 0f)
            assertEquals(position * width, placement.carry, 0.01f)
          }
          if (placement.spread > 0f) assertEquals(1f, placement.rise, 0.001f)
        }
      }
    }
  }

  @Test
  fun directionLocksOnlyOutsideSlopAndOutsideTheDiagonal() {
    assertEquals(DeckAxis.Pending, deckAxis(-6f, 4f, 10f))
    assertEquals(DeckAxis.Child, deckAxis(11f, 10f, 10f))
    assertEquals(DeckAxis.Child, deckAxis(3f, -11f, 10f))
    assertEquals(DeckAxis.Page, deckAxis(-20f, 6f, 10f))
  }

  @Test
  fun releaseUsesPositionAndSignedVelocityWithoutSkipping() {
    assertEquals(0, deckTarget(0, 0.47f, 0f))
    assertEquals(1, deckTarget(0, 0.53f, 0f))
    assertEquals(1, deckTarget(0, 0.09f, 2f))
    assertEquals(0, deckTarget(1, 0.81f, -2f))
    assertEquals(1, deckTarget(0, 1f, 9f))
    assertEquals(1, deckTarget(1, 1.27f, -2f))
    assertEquals(2, deckTarget(2, 2.1f, 7f))
    assertEquals(0, deckTarget(0, -0.1f, -7f))
  }

  @Test
  fun catchingASpringCannotFlingBackPastTheFingerAtTheClamp() {
    val caught = deckStretch(deckSample(1.61f, 740f, 1000f), 2)
    assertEquals(1f, caught, 0f)
    assertEquals(1, deckTarget(2, caught, 2f))
    assertEquals(1, deckTarget(0, 1f, -2f))
    assertEquals(1, deckTarget(2, 1.32f, 0f))
  }

  @Test
  fun sparseFlingUsesTheLiftCoordinateEvenIfVelocityHasExpired() {
    val move = deckSample(0f, -410f, 1080f)
    val up = deckSample(0f, -692f, 1080f)
    assertEquals(0, deckTarget(0, move, 0f))
    assertEquals(1, deckTarget(0, up, 0f))
    assertEquals(0, deckTarget(1, deckSample(0.7f, 560f, 1080f), 0f))
  }

  @Test
  fun wideMarkdownKeepsTheGestureEvenAtItsScrollLimit() {
    assertTrue(ownsHorizontal("示例\n```kt\nval x = 1\n```"))
    assertTrue(ownsHorizontal("a | b\n--- | ---\na | b"))
    assertTrue(ownsHorizontal("![图](photo)"))
    assertEquals(false, ownsHorizontal("普通回答"))
  }

  @Test
  fun boundariesYieldWithoutStretchingTheMiddle() {
    assertEquals(0.45f, deckStretch(0.45f, 1), 0f)
    assertEquals(1f, deckStretch(1.5f, 0), 0f)
    assertTrue(deckStretch(-1f, 0) in -0.12f..-0.01f)
    assertTrue(deckStretch(3f, 2) in 2.01f..2.12f)
  }
}
