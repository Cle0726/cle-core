package ai.openclaw.app.pinkie

import ai.openclaw.app.chat.ChatCacheScope
import ai.openclaw.app.chat.ChatController
import ai.openclaw.app.chat.ChatMessage
import ai.openclaw.app.chat.ChatMessageContent
import ai.openclaw.app.chat.gatewayRequestTimeoutMs
import ai.openclaw.app.chat.parseChatMessageContents
import ai.openclaw.app.gateway.GatewayRequestRejected
import ai.openclaw.app.gateway.GatewaySession
import ai.openclaw.app.pinkie.ui.showsSomething
import ai.openclaw.app.ui.chat.PendingAttachment
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

/** Files other than pictures: what the computer takes goes out, what it would not take is said on the phone. */
@OptIn(ExperimentalCoroutinesApi::class)
class PinkieFilesTest {
  private val json = Json { ignoreUnknownKeys = true }
  private val pdf = PendingAttachment(id = "f1", fileName = "报告.pdf", mimeType = "application/pdf", base64 = "YWJj")
  private val picture = PendingAttachment(id = "p1", fileName = "photo.jpg", mimeType = "image/jpeg", base64 = "AAAA")

  private fun megabytes(
    count: Int,
    name: String,
  ) = PendingAttachment(id = name, fileName = name, mimeType = "application/zip", base64 = "A".repeat(count * 1024 * 1024 / 3 * 4))

  private fun TestScope.connected(
    sends: MutableList<JsonObject>,
    refuse: Boolean = false,
  ): ChatController {
    val scope: CoroutineScope = this
    val chat =
      ChatController(
        scope = scope,
        json = json,
        requestGateway = { method, params ->
          when (method) {
            "chat.send" -> {
              val sent = json.parseToJsonElement(params.orEmpty()).jsonObject
              sends += sent
              if (refuse) throw GatewayRequestRejected(GatewaySession.ErrorShape("INVALID_REQUEST", "exceeds size limit"))
              """{"runId":"${sent.getValue("idempotencyKey").jsonPrimitive.content}"}"""
            }
            "chat.history" -> """{"sessionId":"session-1","messages":[]}"""
            "chat.metadata" -> """{"commands":[],"models":[]}"""
            else -> "{}"
          }
        },
        cacheScope = { ChatCacheScope(gatewayId = "gateway-test", connectionGeneration = 1L) },
      )
    chat.load("main")
    advanceUntilIdle()
    return chat
  }

  @Test
  fun aFileIsReadAsItIs() {
    val read = readPickedFile("报告.pdf", "application/pdf", 3L) { "abc".byteInputStream() }

    val file = (read as? PickedFile.Ready)?.file
    assertEquals("报告.pdf", file?.fileName)
    assertEquals("application/pdf", file?.mimeType)
    assertEquals("YWJj", file?.base64)
  }

  @Test
  fun anEmptyFileIsRefusedBecauseTheComputerWouldDropItWithoutAWord() {
    assertEquals(PickedFile.Refused("空.txt", FileProblem.Empty), readPickedFile("空.txt", "text/plain", 0L) { "".byteInputStream() })
  }

  @Test
  fun aFileThatIsTooBigIsRefusedWithOrWithoutAKnownSize() {
    val tooBig = PickedFile.Refused("片子.mp4", FileProblem.TooBig)
    val size = MAX_MESSAGE_FILE_BYTES + 1
    assertEquals(tooBig, readPickedFile("片子.mp4", "video/mp4", size.toLong()) { null })
    assertEquals(tooBig, readPickedFile("片子.mp4", "video/mp4", null) { ByteArray(size).inputStream() })
  }

  @Test
  fun unreadableAttachmentsDoNotExposeMediaRowIdsOrSplitEmoji() {
    assertEquals("文件没加上：打不开。", refusalLine(listOf(PickedFile.Refused("1000000020", FileProblem.Unreadable))))
    val longName = "123456🎈会议当天的报告文档0000.pdf"
    assertEquals("「123456🎈…0000.pdf」没加上：文件是空的。", refusalLine(listOf(PickedFile.Refused(longName, FileProblem.Empty))))
  }

  @Test
  fun aFileThatCannotBeOpenedIsRefused() {
    val unreadable = PickedFile.Refused("a.pdf", FileProblem.Unreadable)
    assertEquals(unreadable, readPickedFile("a.pdf", "application/pdf", null) { null })
    assertEquals(unreadable, readPickedFile("a.pdf", "application/pdf", null) { throw IOException("gone") })
    assertEquals(unreadable, readPickedFile("a.pdf", "application/pdf", null) { throw SecurityException("no") })
  }

  @Test
  fun theKindComesFromTheOtherAppElseFromTheName() {
    assertEquals("application/pdf", fileMimeType("application/PDF; x=1", "a.txt"))
    assertEquals("image/png", fileMimeType("application/octet-stream", "a.png"))
    assertEquals("application/pdf", fileMimeType(null, "a.pdf"))
    assertEquals("application/octet-stream", fileMimeType("*/*", "没有后缀"))
  }

  @Test
  fun aRefusedFileIsNamedUntilTheComposerChanges() {
    val draft = PinkieDraft()

    draft.add(listOf(PickedFile.Ready(pdf), PickedFile.Refused("空.txt", FileProblem.Empty)))

    assertEquals(listOf(pdf), draft.files.toList())
    assertEquals("「空.txt」没加上：文件是空的。", draft.refusal)
    draft.type("看看")
    assertNull(draft.refusal)
  }

  @Test
  fun oneMessageCarriesNoMoreThanItsLimitInAll() {
    val draft = PinkieDraft()
    val first = megabytes(6, "a.zip")

    draft.add(listOf(PickedFile.Ready(first)))
    draft.add(listOf(PickedFile.Ready(megabytes(6, "b.zip")), PickedFile.Ready(megabytes(6, "c.zip"))))

    assertEquals(listOf("a.zip"), draft.files.map { it.fileName })
    assertEquals("「b.zip」等 2 个没加上：一次最多发 10 MB。", draft.refusal)
  }

  @Test
  fun aDraftOverTheLimitIsNotSent() =
    runTest {
      val sends = mutableListOf<JsonObject>()
      val chat = connected(sends)
      // Files picked while a failing send waited end up next to those it gave back.
      val draft = PinkieDraft().apply { files.addAll(listOf(megabytes(6, "a.zip"), megabytes(6, "b.zip"))) }

      draft.send("main", chat::sendKeeping)
      advanceUntilIdle()

      assertTrue(sends.isEmpty())
      assertEquals(2, draft.files.size)
      assertNotNull(draft.refusal)
    }

  @Test
  fun aFileGoesOutAsAFile() =
    runTest {
      val sends = mutableListOf<JsonObject>()
      val chat = connected(sends)
      val draft = PinkieDraft()
      draft.add(listOf(readPickedFile("报告.pdf", "application/pdf", 3L) { "abc".byteInputStream() }))

      draft.send("main", chat::sendKeeping)
      val mine = chat.messages.value.filter { it.role == "user" }
      advanceUntilIdle()

      val sent =
        sends
          .flatMap { it["attachments"]?.jsonArray.orEmpty() }
          .map { file -> file.jsonObject.mapValues { it.value.jsonPrimitive.content } }
      assertEquals(listOf(mapOf("type" to "file", "mimeType" to "application/pdf", "fileName" to "报告.pdf", "content" to "YWJj")), sent)
      assertTrue(draft.files.isEmpty())
      assertEquals(listOf(listOf("报告.pdf")), mine.map(::sentFiles))
    }

  @Test
  fun aFileTheComputerRefusesComesBackWithWhatToDo() =
    runTest {
      val chat = connected(mutableListOf(), refuse = true)
      val draft = PinkieDraft().apply { files.add(pdf) }

      draft.send("main", chat::sendKeeping)
      advanceUntilIdle()

      assertEquals(listOf(pdf), draft.files.toList())
      assertEquals("没发出去，去掉文件再试。", draft.notice)
      assertTrue(chat.messages.value.isEmpty())

      val pictures = PinkieDraft().apply { files.add(picture) }
      pictures.send("main", chat::sendKeeping)
      advanceUntilIdle()
      assertEquals("没发出去，请重试。", pictures.notice)
    }

  @Test
  fun aSentFileKeepsItsPlaceInTheConversation() {
    // The way the computer keeps it: under a name of its own, on Windows with backslashes.
    val stored = """C:\\Users\\me\\media\\inbound\\报告---0f8fad5b-d9cb-469f-a165-70867728950e.pdf"""
    val row =
      json
        .parseToJsonElement(
          """{"role":"user","content":[{"type":"text","text":"See attached."}],"MediaPaths":["$stored","/media/inbound/p.jpg"],"MediaTypes":["application/pdf","image/jpeg"]}""",
        ).jsonObject
    val message = ChatMessage(id = "1", role = "user", content = parseChatMessageContents(row), timestampMs = 1)

    assertEquals(listOf("报告.pdf"), sentFiles(message))
    assertEquals("", captionOf("See attached.", sentFiles(message)))
    assertEquals("看看", captionOf("看看", sentFiles(message)))
    assertEquals("See attached.", captionOf("See attached.", emptyList()))
  }

  @Test
  fun aMessageWithOnlyAFileIsShown() {
    fun shown(
      role: String,
      type: String,
    ) = showsSomething(ChatMessage(id = "1", role = role, content = listOf(ChatMessageContent(type = type, mimeType = "text/csv", fileName = "a.csv")), timestampMs = null))
    assertTrue(shown("user", "file"))
    assertTrue(shown("user", "audio"))
    assertFalse(shown("assistant", "audio"))
  }

  @Test
  fun aBigMessageGetsTheTimeItNeeds() {
    assertEquals(15_000L, gatewayRequestTimeoutMs(100))
    // 10 MB, as text, over a one-megabit line.
    assertTrue(gatewayRequestTimeoutMs(14_000_000) >= 120_000L)
  }
}
