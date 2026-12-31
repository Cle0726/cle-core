package ai.openclaw.app.pinkie

import ai.openclaw.app.pinkie.timetable.Timetable
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class LocalMemoryTest {
  @get:Rule val folder = TemporaryFolder()

  private fun open(name: String = "memory") = LocalMemory(File(folder.root, name)) { 100 }

  @Test
  fun newConversationRecallsExplicitMemoryInSystemTurnNotOldHistory() =
    runTest {
      val requests = mutableListOf<List<DirectChatTurn>>()
      val chat =
        PinkieDirectChat(
          File(folder.root, "chat.json"),
          stream = { turns, _ ->
            requests.add(turns)
            "好\n<remember>喜欢蓝色</remember>"
          },
          scope = this,
          memories = open(),
        )
      chat.bind("a")
      chat.send("记住我喜欢蓝色", Timetable())
      testScheduler.advanceUntilIdle()
      chat.reset()
      chat.send("喜欢什么颜色", Timetable())
      testScheduler.advanceUntilIdle()
      val second = requests[1]
      assertEquals(listOf("system", "user"), second.map { it.role })
      assertTrue("喜欢蓝色" in second.first().content)
    }

  @Test
  fun onlyExplicitCurrentTurnWritesAndPinnedOrRelevantRecordsAreRetrieved() {
    val memory = open()
    val mark = "好\n<remember>喜欢蓝色</remember>"
    assertEquals("没记上。", memory.finish("说个故事", mark) { it })
    assertEquals("没记上。", memory.finish("记住", "记下了\n<remember>半句") { it })
    assertEquals("明天放假。", memory.finish("记住", "明天放假。\n<remember>半截") { it })
    assertEquals("明天放假。\n没记上。", memory.finish("记住", "明天放假。记住了。\n<remember>半截") { it })
    assertTrue(memory.records.value.isEmpty())
    assertEquals("好", memory.finish("记住我喜欢蓝色", mark) { it })
    memory.save("简短回答", pinned = true)
    memory.save("苹果")
    val context = open().prompt("喜欢什么颜色")
    assertTrue("蓝色" in context && "简短回答" in context)
    assertFalse("苹果" in context)
    assertTrue(open("other").records.value.isEmpty())
  }

  @Test
  fun clearOnlyForgetsSeenIdsAndTruncationIsNotDeletion() =
    runBlocking {
      val memory = open()
      memory.save("一")
      var page = """{"count":1,"records":[{"id":"1","text":"一","updatedAt":1}]}"""
      val calls = mutableListOf<String>()

      suspend fun request(
        method: String,
        args: String,
        timeout: Long,
      ): String {
        require(timeout > 0)
        if (method.endsWith(".list")) return page
        calls += method + ":" +
          Json
            .parseToJsonElement(args)
            .jsonObject["id"]
            ?.jsonPrimitive
            ?.content
        return "{}"
      }
      memory.sync(::request)
      page = """{"count":501,"records":[]}"""
      memory.sync(::request)
      assertEquals(1, memory.records.value.size)
      memory.clearAll()
      page = """{"count":2,"records":[{"id":"1","text":"一"},{"id":"2","text":"二"}]}"""
      open().sync(::request)
      assertEquals(listOf("pinkie.phone.memory.forget:1"), calls)
      assertEquals(
        "二",
        open()
          .records.value
          .single()
          .text,
      )
    }

  @Test
  fun lostReplyRetriesByTextAndNewerEditWins() =
    runBlocking {
      val memory = open()
      memory.save("旧")
      memory.sync { method, _, _ -> if (method.endsWith("list")) """{"count":0,"records":[]}""" else throw java.io.IOException() }
      memory.sync { _, _, _ -> """{"count":1,"records":[{"id":"a","text":"旧","updatedAt":1}]}""" }
      memory.save(
        "本地",
        id =
          memory.records.value
            .single()
            .id,
      )
      memory.sync { _, _, _ -> """{"count":1,"records":[{"id":"a","text":"远端","updatedAt":101}]}""" }
      assertEquals(
        "远端",
        open()
          .records.value
          .single()
          .text,
      )
    }

  @Test
  fun identicalClocksKeepBothEdits() =
    runBlocking {
      val memory = open()
      memory.sync { _, _, _ -> """{"count":1,"records":[{"id":"a","text":"旧","updatedAt":1}]}""" }
      memory.save(
        "甲",
        id =
          memory.records.value
            .single()
            .id,
      )
      memory.sync { _, _, _ -> """{"count":1,"records":[{"id":"a","text":"乙","updatedAt":100}]}""" }
      assertEquals(
        setOf("甲", "乙"),
        open()
          .records.value
          .map { it.text }
          .toSet(),
      )
    }
}
