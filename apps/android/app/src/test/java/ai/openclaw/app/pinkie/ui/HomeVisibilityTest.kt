package ai.openclaw.app.pinkie.ui

import androidx.lifecycle.Lifecycle
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test

class HomeVisibilityTest {
  @Test
  fun stopsHiddenReadsWithoutRestartingOnEveryFocusChange() =
    runTest {
      val states = MutableStateFlow(Lifecycle.State.CREATED)
      var starts = 0
      var active = 0
      val job =
        launch {
          states.whileHomeVisible {
            starts++
            active++
            try {
              awaitCancellation()
            } finally {
              active--
            }
          }
        }

      fun check(
        state: Lifecycle.State,
        expectedStarts: Int,
        expectedActive: Int,
      ) {
        states.value = state
        testScheduler.runCurrent()
        assertEquals(expectedStarts, starts)
        assertEquals(expectedActive, active)
      }
      check(Lifecycle.State.CREATED, 0, 0)
      check(Lifecycle.State.STARTED, 1, 1)
      check(Lifecycle.State.RESUMED, 1, 1)
      check(Lifecycle.State.STARTED, 1, 1)
      check(Lifecycle.State.CREATED, 1, 0)
      check(Lifecycle.State.RESUMED, 2, 1)
      check(Lifecycle.State.DESTROYED, 2, 0)
      job.cancel()
    }
}
