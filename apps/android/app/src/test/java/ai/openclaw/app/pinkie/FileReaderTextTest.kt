package ai.openclaw.app.pinkie

import ai.openclaw.app.pinkie.timetable.Timetable
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceUntilIdle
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
  fun boundedPagesPreserveChineseAndEmoji() {
    val text = "文".repeat(899) + "📖\n" + "课表,星期三,第一节\n".repeat(280)
    val pages = FileReaderText.pages(text)
    assertEquals(text, pages.joinToString(""))
    assertTrue(pages.all { it.length <= 900 && !it.last().isHighSurrogate() })
    assertNull(FileReaderText.input(text, "总结"))
    assertNull(FileReaderText.input("本页", "问".repeat(201)))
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
