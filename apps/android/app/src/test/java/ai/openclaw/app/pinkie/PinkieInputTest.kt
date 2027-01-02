package ai.openclaw.app.pinkie

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PinkieInputTest {
  // A 16:10 desktop in a tall phone window: bars above and below.
  private val mapper = ScreenMapper(viewWidth = 1000f, viewHeight = 2000f, pictureWidth = 1280, pictureHeight = 800)

  @Test
  fun tapsLandOnTheSameSpotAndBarsAreIgnored() {
    assertEquals(ScreenPoint(0.5, 0.5), mapper.toScreen(500f, 1000f))
    assertEquals(0.0, mapper.toScreen(0f, 687.5f)!!.y, 0.001)
    assertNull(mapper.toScreen(500f, 600f))
    assertNull(mapper.toScreen(500f, 1400f))
    assertNull(ScreenMapper(0f, 0f, 0, 0).toScreen(1f, 1f))
  }

  @Test
  fun zoomAndPanAreUndone() {
    val zoomed = mapper.copy(zoom = 2f, panX = 200f)
    assertEquals(0.4, zoomed.toScreen(500f, 1000f)!!.x, 0.001)
    assertEquals(500f, zoomed.copy(panX = 9000f).clamped().panX)
    assertEquals(0f, mapper.copy(panX = 50f).clamped().panX)
  }

  @Test
  fun cursorMapsBackToViewAndMovesWithinBounds() {
    val (vx, vy) = mapper.toView(ScreenPoint(0.5, 0.5))!!
    assertEquals(500f, vx, 0.01f)
    assertEquals(1000f, vy, 0.01f)
    val moved = mapper.moveCursor(ScreenPoint(0.5, 0.5), dx = 250f, dy = -125f, sensitivity = 1f)
    assertEquals(0.75, moved.x, 0.001)
    assertEquals(0.3, moved.y, 0.001)
    val clamped = mapper.moveCursor(ScreenPoint(0.9, 0.1), dx = 9999f, dy = -9999f)
    assertEquals(ScreenPoint(1.0, 0.0), clamped)
  }

  @Test
  fun inputQueueCoalescesMovesAndPrioritizesActions() =
    runTest {
      val queue = PinkieInputQueue()
      queue.enqueueMove(ScreenPoint(0.1, 0.2))
      queue.enqueueMove(ScreenPoint(0.6, 0.7))
      val click = PinkieInput.click(ScreenPoint(0.6, 0.7))
      queue.enqueue(click)
      assertEquals(click, queue.next())

      queue.enqueueMove(ScreenPoint(0.2, 0.3))
      queue.enqueueMove(ScreenPoint(0.8, 0.9))
      assertEquals(PinkieInput.move(ScreenPoint(0.8, 0.9)), queue.next())

      queue.close()
      assertNull(queue.next())
    }

  @Test
  fun draggingUpScrollsDown() {
    val at = ScreenPoint(0.5, 0.5)
    assertNull(PinkieInput.scroll(at, 0f, -10f))
    assertEquals("\"down\"", PinkieInput.scroll(at, 5f, -120f)!!.fields["direction"].toString())
    assertEquals("3", PinkieInput.scroll(at, 5f, -120f)!!.fields["amount"].toString())
    assertEquals("\"left\"", PinkieInput.scroll(at, 120f, 0f)!!.fields["direction"].toString())
    assertEquals("20", PinkieInput.scroll(at, 0f, 9000f)!!.fields["amount"].toString())
  }
}
