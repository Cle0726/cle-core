package ai.openclaw.app.pinkie

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
class PinkieLiveScreenTest {
  @Test
  fun framesArriveAndTheNextRequestNamesTheLastOne() =
    runTest {
      val asked = mutableListOf<String>()
      val live =
        PinkieLiveScreen { method, params, _ ->
          assertEquals("pinkie.live.frame", method)
          asked += params
          when (asked.size) {
            1 -> """{"id":"a","mime":"image/jpeg","width":640,"height":400,"data":"AQID"}"""
            2 -> """{"id":"a","unchanged":true}"""
            else -> awaitCancellation()
          }
        }
      val job = launch { live.followScreen(PinkieViewSize.SMALL) }
      val frame = live.frame.filterNotNull().first()
      testScheduler.advanceUntilIdle()
      assertArrayEquals(byteArrayOf(1, 2, 3), frame.jpeg)
      assertEquals(3, asked.size)
      assertTrue(asked.all { it.contains("\"source\":\"desktop\"") })
      assertTrue(asked[1].contains("\"after\":\"a\""))
      job.cancel()
    }

  @Test
  fun clearingLeavesNothingOfTheLastComputersScreen() =
    runTest {
      var calls = 0
      val live = PinkieLiveScreen { _, _, _ -> if (++calls == 1) """{"id":"a","width":640,"height":400,"data":"AQID"}""" else awaitCancellation() }
      val job = launch { live.followScreen(PinkieViewSize.SMALL) }
      assertNotNull(live.frame.filterNotNull().first())
      job.cancel()

      live.clear()

      assertNull(live.frame.value)
      assertNull(live.problem.value)
    }

  @Test
  fun aDroppedConnectionIsShownThenRecovers() =
    runTest {
      var calls = 0
      val live =
        PinkieLiveScreen { _, _, _ ->
          when (++calls) {
            1 -> throw IOException("gone")
            2 -> """{"rev":4,"available":true,"working":{"tool":"computer_flow","session":"s","since":1},"control":null}"""
            else -> awaitCancellation()
          }
        }
      val job = launch { live.followState() }
      assertNotNull(live.problem.filterNotNull().first())
      val state = live.state.first { it.rev == 4L }
      testScheduler.advanceUntilIdle()
      assertEquals("computer_flow", state.working?.tool)
      assertNull(live.problem.value)
      job.cancel()
    }

  @Test
  fun zoomingInAsksForASharperPictureAndSlowPicturesStepDown() =
    runTest {
      val asked = mutableListOf<String>()
      var takes = 0L
      var limit = 0
      val live =
        PinkieLiveScreen { _, params, _ ->
          if (asked.size == limit) awaitCancellation()
          asked += params.substringAfter("\"maxEdge\":").substringBefore(",\"waitMs\"")
          delay(takes)
          """{"id":"f${asked.size}","width":1280,"height":720,"data":"AQID"}"""
        }
      live.clock = { testScheduler.currentTime }

      suspend fun watch(
        frames: Int,
        ms: Long,
        zoomed: Boolean = false,
      ): List<String> {
        asked.clear()
        takes = ms
        limit = frames
        val job = launch { live.followScreen(PinkieViewSize.FULL, zoomed = zoomed) }
        testScheduler.advanceUntilIdle()
        job.cancel()
        return asked.toList()
      }

      val normal = "1280,\"quality\":60"
      val small = "960,\"quality\":50"
      val sharp = "1920,\"quality\":60"
      assertEquals(listOf(sharp, sharp), watch(2, 100, zoomed = true))
      // Two slow pictures in a row, then the next one is smaller.
      assertEquals(listOf(normal, normal, small), watch(3, 2_000))
      // Zooming in on a slow line stops at the ordinary size.
      assertEquals(listOf(normal), watch(1, 100, zoomed = true))
      // Four quick ones bring the ordinary size back.
      assertEquals(listOf(small, small, small, small, normal), watch(5, 100))
    }

  @Test
  fun waitingForTheScreenToChangeIsNotASlowLine() =
    runTest {
      val asked = mutableListOf<String>()
      val live =
        PinkieLiveScreen { _, params, _ ->
          if (asked.size == 8) awaitCancellation()
          asked += params
          // Nothing to send until the computer has been asked to wait.
          if (params.contains("\"waitMs\":0")) {
            """{"id":"a","unchanged":true}"""
          } else {
            delay(8_000)
            """{"id":"b","width":1280,"height":720,"data":"AQID"}"""
          }
        }
      live.clock = { testScheduler.currentTime }
      val job = launch { live.followScreen(PinkieViewSize.FULL) }
      testScheduler.advanceUntilIdle()
      job.cancel()
      assertEquals(listOf(0, 8_000, 0, 8_000, 0, 8_000, 0, 8_000), asked.map { it.substringAfter("\"waitMs\":").substringBefore('}').toInt() })
      assertTrue(asked.all { it.contains("\"maxEdge\":1280") })
    }

  @Test
  fun takingOverUpdatesTheStateAtOnce() =
    runTest {
      val live = PinkieLiveScreen { method, params, _ -> """{"rev":2,"available":true,"control":{"mine":${method.endsWith("control") && params.contains("take")},"name":"Pixel","since":1}}""" }
      live.takeOver()
      val control = live.state.value.control
      assertEquals(true, control?.mine)
    }
}
