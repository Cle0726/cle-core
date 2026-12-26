package ai.openclaw.app.pinkie

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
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
  fun takingOverUpdatesTheStateAtOnce() =
    runTest {
      val live = PinkieLiveScreen { method, params, _ -> """{"rev":2,"available":true,"control":{"mine":${method.endsWith("control") && params.contains("take")},"name":"Pixel","since":1}}""" }
      live.takeOver()
      val control = live.state.value.control
      assertEquals(true, control?.mine)
    }
}
