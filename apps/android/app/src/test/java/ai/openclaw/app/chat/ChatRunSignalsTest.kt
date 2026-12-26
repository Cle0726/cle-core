package ai.openclaw.app.chat

import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ChatRunSignalsTest {
  @Test
  fun onlyOwnedFinalsAreReportedAndNavigationDoesNotReplayThem() =
    runBlocking {
      val pending = mutableSetOf("a", "b")
      val key = MutableStateFlow("one")
      val signals = ChatRunSignals(pending, key)
      val seen = mutableListOf<ChatRunSignals.Ending>()
      val reader = launch(start = CoroutineStart.UNDISPATCHED) { signals.endings.toList(seen) }
      signals.finish("a", "final")
      pending.remove("a")
      signals.finish("other", "error")
      signals.finish(null, "final")
      signals.finish("b", "final", "aborted")
      pending.clear()
      signals.finish("b", "final")
      key.value = "two"
      pending.add("c")
      signals.finish("c", "final", "error")
      pending.clear()
      pending.add("d")
      signals.finish("d", "final")
      yield()
      reader.cancelAndJoin()
      assertEquals(listOf("one:aborted", "two:error", "two:final"), seen.map { "${it.session}:${it.state}" })
      assertEquals(emptyList<ChatRunSignals.Ending>(), signals.endings.replayCache)
    }

  @Test
  fun streamingSkipsEmptyAndNonAssistantBlocks() {
    val message = """{"message":{"role":"assistant","content":[null,{"type":"text","text":""},{"type":"text","text":"ok"}]}}"""
    assertEquals("ok", parseAssistantDeltaText(Json.parseToJsonElement(message).jsonObject))
    assertNull(parseAssistantDeltaText(Json.parseToJsonElement(message.replace("assistant", "user")).jsonObject))
  }
}
