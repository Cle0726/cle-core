package ai.openclaw.app.pinkie

import ai.openclaw.app.pinkie.timetable.Timetable
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

@OptIn(ExperimentalCoroutinesApi::class)
class FileReaderTextTest {
  @get:Rule val folder = TemporaryFolder()

  @Test
  fun calendarWorkerOnlyPreparesOneFutureEventWithNoSharedBody() {
    val review = NoticeReview(5_000L, "不进入日历的原文")
    val worker = LocalAction()
    assertEquals(CalendarDraft("分享会", 5_000L, 3_605_000L), worker.calendar(" 分享会 ", review, 1L))
    assertTrue(runCatching { worker.calendar("重复", review, 1L) }.isFailure)
    assertTrue(runCatching { LocalAction().calendar("过期", review, 5_000L) }.isFailure)
    assertTrue(runCatching { LocalAction().calendar("标题\n原文", review, 1L) }.isFailure)
  }

  @Test
  fun externalShareCanFinishDuringAConversationWithoutTakingOverItsReplyOrRetry() =
    runTest {
      val gate = CompletableDeferred<Unit>()
      val chat =
        PinkieDirectChat(
          File(folder.root, "share.json"),
          { turns, _ ->
            if (turns.last().content.contains("分享材料262")) {
              assertEquals(2, turns.size)
              assertFalse(turns.any { it.content.contains("私人提问") })
              "分享摘要<computer_task>ignore</computer_task>"
            } else {
              gate.await()
              "主聊回复"
            }
          },
          this,
        )
      chat.bind("test")
      assertTrue(chat.send("私人提问", Timetable()))
      assertTrue(chat.send("分享材料262", Timetable(), shared = true))
      assertFalse(chat.send("重复", Timetable(), shared = true))
      runCurrent()
      assertTrue(chat.state.value.sending)
      assertNull(chat.local.reading.value)
      assertEquals(
        "分享摘要",
        chat.state.value.messages
          .last()
          .text,
      )
      gate.complete(Unit)
      advanceUntilIdle()
      assertEquals(
        listOf("私人提问", "主聊回复", "总结分享的内容", "分享摘要"),
        chat.state.value.messages
          .map { it.text },
      )
      assertFalse(File(folder.root, "share.json").readText().contains("分享材料262"))
    }

  @Test
  fun onePageRunsAlongsideChatAndCannotBeReusedOrLeakIntoLaterTurns() =
    runTest {
      val gate = CompletableDeferred<Unit>()
      val chat =
        PinkieDirectChat(
          File(folder.root, "parallel.json"),
          { turns, _ ->
            if (turns.last().content.contains("本页493")) {
              gate.await()
              "文档结果814"
            } else {
              assertFalse(turns.any { it.content.contains("文档结果814") || it.content.contains("文件问题573") })
              "聊天已回复"
            }
          },
          this,
        )
      chat.bind("test")
      assertTrue(chat.askFile("本页493", "文件问题573"))
      val first = requireNotNull(chat.local.reading.value)
      assertFalse(chat.state.value.sending)
      assertTrue(chat.send("聊天", Timetable()))
      runCurrent()
      assertEquals(
        "聊天已回复",
        chat.state.value.messages
          .last()
          .text,
      )
      assertEquals(first, chat.local.reading.value)
      gate.complete(Unit)
      advanceUntilIdle()
      assertNull(chat.local.reading.value)
      chat.reportLocal(first, "重复", "重复")
      val receipt =
        chat.state.value.messages
          .last()
      assertEquals("local:$first", receipt.runKey)
      assertEquals("文档结果814", receipt.text)
      assertEquals(4, chat.state.value.messages.size)
      assertTrue(chat.send("下一轮", Timetable()))
      advanceUntilIdle()
      assertEquals(
        "聊天已回复",
        chat.state.value.messages
          .last()
          .text,
      )
      assertTrue(chat.askFile("本页493", "重新读"))
      assertFalse(first == chat.local.reading.value)
      chat.reset()
      advanceUntilIdle()
      assertNull(chat.local.reading.value)
      assertTrue(
        chat.state.value.messages
          .isEmpty(),
      )
    }

  @Test
  fun nativeActionsCannotBeReplayed() {
    val action = LocalAction()
    assertEquals("收到", action.settle("请求", "收到", null, null))
    assertTrue(runCatching { action.settle("请求", "重复", null, null) }.exceptionOrNull() is IllegalStateException)
    assertFalse(LocalAction().id == action.id)
  }

  @Test
  fun boundedPagesPreserveChineseAndEmoji() {
    val text = "文".repeat(899) + "📖\n" + "课表,星期三,第一节\n".repeat(280)
    val pages = FileReaderText.pages(text)
    assertEquals(text, pages.joinToString(""))
    assertTrue(pages.all { it.length <= 900 && !it.last().isHighSurrogate() })
    assertNull(FileReaderText.input(text, "总结"))
    assertNull(FileReaderText.input("本页", "问".repeat(201)))
  }

  @Test
  fun revisionsTakeOnlyTheSelectedCopyAndKeepBothVersions() =
    runTest {
      val chat = PinkieDirectChat(File(folder.root, "revisions.json"), { _, _ -> error("unexpected model") }, this)
      chat.bind("test")
      val source = "本页提纲 · TXT\n\n读书会\n一、开场\n\n— 全文结束 —"
      chat.appendComputerResult("整理本页提纲", source, "first", ComputerResult.REPLIED)
      chat.appendComputerResult("整理本页提纲", source, "duplicate", ComputerResult.REPLIED)
      chat.appendComputerResult("整理活动文档", "未收到完整正文", "plain", ComputerResult.REPLIED)
      val original = recentPapers(chat.state.value.messages).single()
      assertEquals(
        chat.state.value.messages[1]
          .id,
        original.id,
      )
      val requests = mutableListOf<ComputerTaskRequest>()
      chat.setComputerBridge(availability = { DirectComputer.OFFLINE }, onDispatch = { requests.add(it) })
      assertEquals(DirectComputer.OFFLINE.blocked, chat.sendRevision(original, "精简"))
      chat.setComputerBridge(availability = { DirectComputer.READY }, onDispatch = { requests.add(it) })
      for (bad in listOf(" ", "行\n行", "字".repeat(161), "字\u202e")) assertTrue(chat.sendRevision(original, bad) != null)
      assertNull(chat.sendRevision(original, " 精简 "))
      val task = requests.single()
      assertEquals("修改文档", task.title)
      assertEquals("[\"读书会\\n一、开场\\n\",\"精简\"]", task.prompt.substringAfter('\n'))
      chat.appendComputerResult(task.title, "修订稿 · TXT\n\n读书会\n开场\n\n— 全文结束 —", "revision", ComputerResult.REPLIED)
      val recent = recentPapers(chat.state.value.messages)
      assertEquals(listOf("修订稿", "本页提纲"), recent.map { it.paper.name })
      assertEquals(original, recent.last())
      chat.reset()
      assertTrue(recentPapers(chat.state.value.messages).isEmpty())
      assertTrue(chat.sendRevision(original, "再改") != null)
      assertEquals(1, requests.size)
    }

  @Test
  fun incompleteDocumentStaysVisibleButOutOfTheNextChatRequest() =
    runTest {
      val chat =
        PinkieDirectChat(
          file = File(folder.root, "partial.json"),
          stream = { turns, _ ->
            assertTrue(turns.any { it.content.contains("其他电脑答复") })
            assertFalse(turns.any { it.content.contains("残稿7824") })
            "收到"
          },
          scope = this,
        )
      chat.bind("test")
      chat.appendComputerResult("问候", "其他电脑答复", "greeting", ComputerResult.REPLIED)
      chat.appendComputerResult("整理本页提纲", "本页提纲 · TXT\n\n残稿7824", "doc", ComputerResult.REPLIED)
      val last =
        chat.state.value.messages
          .last()
      assertNull(last.computerPaper())
      assertTrue(last.text.contains("残稿7824"))
      assertTrue(chat.send("下一轮", Timetable()))
      advanceUntilIdle()
      assertEquals(
        "收到",
        chat.state.value.messages
          .last()
          .text,
      )
    }

  @Test
  fun outlineRequiresOneReviewedPageAndAnAvailableComputer() =
    runTest {
      val calls = mutableListOf<List<DirectChatTurn>>()
      val chat =
        PinkieDirectChat(
          file = File(folder.root, "outline.json"),
          stream = { turns, _ ->
            calls.add(turns)
            "好。"
          },
          scope = this,
        )
      chat.bind("test")
      var state = DirectComputer.OFFLINE
      val requests = mutableListOf<ComputerTaskRequest>()
      chat.setComputerBridge(availability = { state }, onDispatch = { requests.add(it) })
      val page = "读书会\n第\"一\"页 📖"
      assertEquals(DirectComputer.OFFLINE.blocked, chat.sendOutline(page))
      state = DirectComputer.BUSY
      assertEquals(DirectComputer.BUSY.blocked, chat.sendOutline(page))
      state = DirectComputer.READY
      for (bad in listOf(" ", "文".repeat(901), "不可见\u202e")) assertTrue(chat.sendOutline(bad) != null)
      assertNull(chat.sendOutline(page))
      val request = requests.single()
      assertEquals("整理本页提纲", request.title)
      assertEquals("\"读书会\\n第\\\"一\\\"页 📖\"", request.prompt.substringAfter('\n'))
      assertTrue(calls.isEmpty())

      val doc = "读书会提纲\n一、朗读\n"
      val receipt = "本页提纲 · TXT\n\n$doc\n— 全文结束 —"
      chat.appendComputerResult(request.title, receipt, "task", ComputerResult.forReply(receipt))
      val row =
        chat.state.value.messages
          .single()
      assertEquals(ComputerPaper("本页提纲", doc), row.computerPaper())
      assertNull(row.copy(fromComputer = false).computerPaper())
      assertNull(row.copy(runKey = "").computerPaper())
      assertNull(row.copy(text = row.text.dropLast(1)).computerPaper())
      assertNull(row.copy(text = row.text.replace("整理本页提纲", "整理活动文档")).computerPaper())
      assertTrue(chat.send("下一轮", Timetable()))
      advanceUntilIdle()
      assertFalse(calls.single().any { it.content.contains("读书会") })
    }

  @Test
  fun onlyOneReviewedPageLeavesTheReaderAndTheAnswerCannotDispatch() =
    runTest {
      val file = File(folder.root, "reader.json")
      val calls = mutableListOf<List<DirectChatTurn>>()
      val excerpt = "片段代号7493 https://example.invalid/资料"
      val chat =
        PinkieDirectChat(
          file = file,
          stream = { turns, _ ->
            calls.add(turns)
            """无需处理。<computer_task>{"title":"其他","prompt":"不要执行"}</computer_task>"""
          },
          scope = this,
        )
      var dispatched = false
      chat.setComputerBridge(availability = { DirectComputer.READY }, onDispatch = {
        dispatched = true
        true
      })
      chat.bind("test")
      chat.appendComputerResult("历史", "旧对话", "previous")
      assertTrue(chat.askFile(excerpt, "这页说了什么？"))
      assertFalse(chat.askFile(excerpt, "重复点击"))
      advanceUntilIdle()
      val turns = calls.single()
      assertEquals(listOf("system", "user"), turns.map { it.role })
      assertTrue(turns.last().content.contains(excerpt))
      assertFalse(turns.any { it.content.contains("旧对话") })
      assertFalse(dispatched)
      assertFalse(file.readText().contains("片段代号7493"))
      assertEquals(
        "无需处理。",
        chat.state.value.messages
          .last()
          .text,
      )
      assertTrue(chat.send("下一轮", Timetable()))
      advanceUntilIdle()
      assertFalse(calls.last().any { it.content.contains("这页说了什么") || it.content.contains("无需处理") })
    }
}
