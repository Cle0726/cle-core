package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.chat.ChatMessage
import ai.openclaw.app.chat.ChatMessageContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class ReplyContinuityTest {
  private val first = ChatMessage("a", "user", listOf(ChatMessageContent(text = "one")), 1, "1:user")
  private val second = ChatMessage("b", "user", listOf(ChatMessageContent(text = "two")), 2, "2:user")

  @Test
  fun waitingSpansTheTerminalGapOnlyForTheSameUnansweredPrompt() {
    val active = waitingOwner(first, sending = true, failed = false, previous = null)
    assertEquals("1:user", active)
    assertEquals(active, waitingOwner(first.copy(id = "remote"), false, false, active))
    assertNull(waitingOwner(first.copy(role = "assistant"), false, false, active))
    assertNull(waitingOwner(second, false, false, active))
    assertNull(waitingOwner(first, false, true, active))
    assertNull(waitingOwner(first, false, false, null))
  }

  @Test
  fun burstKeepsTheFirstStreamAboveTheSecondPromptUntilHistoryArrives() {
    val firstChunk = replyRows(listOf(first), "first", null)
    val rows = listOf(first.copy(id = "server"), second)
    val gap = replyRows(rows, null, firstChunk.retained)
    assertEquals(listOf("one", "first", "two"), gap.messages.map { it.content.single().text })
    assertNull(gap.stream)
    val next = replyRows(rows, "first answer", gap.retained)
    assertEquals(listOf(ChatMessageContent(text = "first answer")), next.messages[1].content)
    assertNull(next.stream)
    val history = listOf(first, next.messages[1].copy(id = "confirmed"), second)
    val final = replyRows(history, "second answer", next.retained)
    assertSame(history, final.messages)
    assertEquals("second answer", final.stream)
    assertEquals(second.idempotencyKey, final.retained?.prompt)
  }

  @Test
  fun aTerminalEventBeforeRefreshDoesNotBlankTheRowOrLeakToAnotherChat() {
    val cached = VisibleReply("1:user", "already visible")
    assertEquals(cached.text, replyRows(listOf(first), null, cached).stream)
    val other = replyRows(listOf(second), null, cached)
    assertNull(other.stream)
    assertNull(other.retained)
    assertEquals(listOf(second), other.messages)
  }
}
