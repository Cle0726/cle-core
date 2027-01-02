package ai.openclaw.app.pinkie

import ai.openclaw.app.chat.ChatSendOutcome
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ComputerHandoffTest {
  @Test
  fun neverSendAfterSwitchingRoomsOrLosingHealth() =
    runBlocking {
      var sends = 0
      val submit: suspend () -> ChatSendOutcome = {
        sends++
        ChatSendOutcome.Sent
      }
      assertNotNull(submitComputerTask("a", "b", true, submit))
      assertNotNull(submitComputerTask("a", "a", false, submit))
      assertEquals(0, sends)
      assertNull(submitComputerTask("a", "a", true, submit))
      assertEquals(1, sends)
    }

  @Test
  fun neverReplayAnUnconfirmedRequest() =
    runBlocking {
      for (outcome in listOf(ChatSendOutcome.Refused, ChatSendOutcome.Unconfirmed, ChatSendOutcome.Offline)) {
        var sends = 0
        val problem =
          submitComputerTask("a", "a", true) {
            sends++
            outcome
          }
        assertEquals(1, sends)
        assertNotNull(problem)
      }
      val failed = submitComputerTask("a", "a", true) { error("private") }
      assertTrue(failed?.contains("没有自动重发") == true)
    }
}
