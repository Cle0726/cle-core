package ai.openclaw.app.pinkie

import ai.openclaw.app.chat.ChatCacheScope
import ai.openclaw.app.chat.ChatCommandOutbox
import ai.openclaw.app.chat.ChatController
import ai.openclaw.app.chat.ChatOutboxEnqueueResult
import ai.openclaw.app.chat.ChatOutboxItem
import ai.openclaw.app.chat.ChatOutboxStatus
import ai.openclaw.app.gateway.GatewayRequestNotEnqueued
import ai.openclaw.app.gateway.GatewayRequestOutcomeUnknown
import ai.openclaw.app.ui.chat.PendingAttachment
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A message the computer does not have yet stays in the composer, and reaches it once. */
@OptIn(ExperimentalCoroutinesApi::class)
class PinkieDraftTest {
  private val json = Json { ignoreUnknownKeys = true }
  private val picture = PendingAttachment(id = "p1", fileName = "photo.jpg", mimeType = "image/jpeg", base64 = "AAAA")

  private inner class FakeGateway {
    var online = true

    /** The next chat.send goes out, then the line drops before any answer. */
    var dropNextSend = false

    /** Runs while a chat.send waits for its answer. */
    var whileSending: () -> Unit = {}
    val keys = mutableListOf<String>()
    var history = "[]"

    suspend fun request(
      method: String,
      paramsJson: String?,
    ): String {
      if (!online) throw GatewayRequestNotEnqueued("not connected")
      return when (method) {
        "chat.send" -> {
          val key =
            json
              .parseToJsonElement(paramsJson.orEmpty())
              .jsonObject
              .getValue("idempotencyKey")
              .jsonPrimitive
              .content
          keys += key
          whileSending()
          if (dropNextSend) {
            dropNextSend = false
            online = false
            throw GatewayRequestOutcomeUnknown("Gateway disconnected before response")
          }
          """{"runId":"$key"}"""
        }
        "chat.history" -> """{"sessionId":"session-1","messages":$history}"""
        "chat.metadata" -> """{"commands":[],"models":[]}"""
        else -> "{}"
      }
    }
  }

  private class MemoryOutbox : ChatCommandOutbox {
    val rows = mutableListOf<ChatOutboxItem>()

    override suspend fun load(gatewayId: String) = rows.toList()

    override suspend fun enqueue(
      gatewayId: String,
      sessionKey: String,
      text: String,
      thinkingLevel: String,
      nowMs: Long,
    ): ChatOutboxEnqueueResult {
      val item = ChatOutboxItem("row-${rows.size}", sessionKey, text, thinkingLevel, nowMs, ChatOutboxStatus.Queued, 0, null)
      rows += item
      return ChatOutboxEnqueueResult.Queued(item)
    }

    override suspend fun updateStatus(
      id: String,
      status: ChatOutboxStatus,
      retryCount: Int,
      lastError: String?,
    ): Int = 0

    override suspend fun requeueForRetry(
      gatewayId: String,
      id: String,
      nowMs: Long,
    ) = Unit

    override suspend fun delete(id: String) = Unit

    override suspend fun deleteForSession(
      gatewayId: String,
      sessionKey: String,
    ) = Unit

    override suspend fun clearGateway(gatewayId: String) = Unit

    override suspend fun requeueSendingAfterRestart() = Unit

    override suspend fun expireStale(
      gatewayId: String,
      nowMs: Long,
    ) = Unit
  }

  private fun TestScope.connected(
    gateway: FakeGateway,
    outbox: ChatCommandOutbox = MemoryOutbox(),
  ): ChatController {
    val scope: CoroutineScope = this
    val chat =
      ChatController(
        scope = scope,
        json = json,
        requestGateway = gateway::request,
        cacheScope = { ChatCacheScope(gatewayId = "gateway-test", connectionGeneration = 1L) },
        commandOutbox = outbox,
      )
    chat.load("main")
    advanceUntilIdle()
    return chat
  }

  private fun TestScope.reconnect(
    chat: ChatController,
    gateway: FakeGateway,
  ) {
    gateway.online = true
    chat.onGatewayConnected()
    advanceUntilIdle()
  }

  /** Sends, then lets the app hear that the line dropped. */
  private suspend fun TestScope.sendIntoDrop(
    draft: PinkieDraft,
    chat: ChatController,
    gateway: FakeGateway,
  ) {
    gateway.dropNextSend = true
    draft.send("main", chat::sendKeeping)
    chat.onDisconnected("lost")
    advanceUntilIdle()
  }

  @Test
  fun withNoComputerTheWordsStayAndNothingIsQueued() =
    runTest {
      val gateway = FakeGateway().apply { online = false }
      val outbox = MemoryOutbox()
      val chat = connected(gateway, outbox)
      val draft = PinkieDraft().apply { text = "帮我查一下" }

      draft.send("main", chat::sendKeeping)
      advanceUntilIdle()

      assertEquals("帮我查一下", draft.text)
      assertNotNull(draft.notice)
      assertTrue(outbox.rows.isEmpty())
      assertTrue(gateway.keys.isEmpty())
    }

  @Test
  fun withNoComputerThePicturesStayToo() =
    runTest {
      val gateway = FakeGateway().apply { online = false }
      val chat = connected(gateway)
      val draft =
        PinkieDraft().apply {
          text = "看这张"
          files.add(picture)
        }

      draft.send("main", chat::sendKeeping)
      advanceUntilIdle()

      assertEquals("看这张", draft.text)
      assertEquals(listOf(picture), draft.files.toList())
      assertNotNull(draft.notice)
    }

  @Test
  fun aLineDroppedMidSendKeepsTheDraftAndShowsNothingAsSent() =
    runTest {
      val gateway = FakeGateway()
      val chat = connected(gateway)
      val draft =
        PinkieDraft().apply {
          text = "看这张"
          files.add(picture)
        }

      sendIntoDrop(draft, chat, gateway)

      assertEquals("看这张", draft.text)
      assertEquals(listOf(picture), draft.files.toList())
      assertNotNull(draft.notice)
      assertTrue(chat.messages.value.isEmpty())
    }

  @Test
  fun sendingItAgainCarriesTheSameKey() =
    runTest {
      val gateway = FakeGateway()
      val chat = connected(gateway)
      val draft = PinkieDraft().apply { text = "帮我查一下" }

      sendIntoDrop(draft, chat, gateway)
      // Pressed once more before the line is back: still there, and still the same message.
      draft.send("main", chat::sendKeeping)
      reconnect(chat, gateway)
      draft.send("main", chat::sendKeeping)
      advanceUntilIdle()

      assertEquals(2, gateway.keys.size)
      assertEquals(gateway.keys[0], gateway.keys[1])
      assertEquals("", draft.text)
      assertNull(draft.notice)
    }

  @Test
  fun aChangedDraftIsANewMessage() =
    runTest {
      val gateway = FakeGateway()
      val chat = connected(gateway)
      val draft = PinkieDraft().apply { text = "帮我查一下" }

      sendIntoDrop(draft, chat, gateway)
      reconnect(chat, gateway)
      draft.text = "帮我查一下天气"
      draft.send("main", chat::sendKeeping)
      advanceUntilIdle()

      assertEquals(2, gateway.keys.distinct().size)
    }

  @Test
  fun aMessageThatDidArriveLeavesTheComposer() =
    runTest {
      val gateway = FakeGateway()
      val chat = connected(gateway)
      val draft =
        PinkieDraft().apply {
          text = "帮我查一下"
          files.add(picture)
        }

      sendIntoDrop(draft, chat, gateway)
      assertEquals("帮我查一下", draft.text)
      gateway.history =
        """[{"role":"user","content":[{"type":"text","text":"帮我查一下"}],"timestamp":1,"idempotencyKey":"${gateway.keys.single()}:user"}]"""
      reconnect(chat, gateway)
      draft.confirm(chat.messages.value)

      assertEquals("", draft.text)
      assertTrue(draft.files.isEmpty())
      assertNull(draft.notice)
    }

  @Test
  fun wordsTypedWhileAFailingSendWaitedAreKeptWithIt() =
    runTest {
      val gateway = FakeGateway()
      val chat = connected(gateway)
      val draft = PinkieDraft().apply { text = "第一句" }
      gateway.whileSending = { draft.text = "第二句" }

      sendIntoDrop(draft, chat, gateway)

      assertEquals("第一句\n第二句", draft.text)
    }

  @Test
  fun aSendTheComputerTakesEmptiesTheComposer() =
    runTest {
      val gateway = FakeGateway()
      val chat = connected(gateway)
      val draft =
        PinkieDraft().apply {
          text = " 帮我查一下 "
          files.add(picture)
        }

      draft.send("main", chat::sendKeeping)
      advanceUntilIdle()

      assertEquals("", draft.text)
      assertTrue(draft.files.isEmpty())
      assertNull(draft.notice)
      assertEquals(1, gateway.keys.size)
    }
}
