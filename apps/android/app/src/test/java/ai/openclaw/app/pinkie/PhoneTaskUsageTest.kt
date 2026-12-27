package ai.openclaw.app.pinkie

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PhoneTaskUsageTest {
  private val json = Json { ignoreUnknownKeys = true }

  @Test
  fun taskIncludesDelegatedWorkButDoesNotAddTheLastTurnTwice() {
    val usage =
      json.decodeFromString(
        PhoneUsage.serializer(),
        """{"calls":1,"totalTokens":1100,"taskUsage":{"id":"job","complete":true,"totalTokens":32500,"parts":[{"phase":"phone","totalTokens":4200},{"phase":"project","totalTokens":24000},{"phase":"retry","totalTokens":3200},{"phase":"summary","totalTokens":1100}]},"today":{"complete":false,"missing":1,"knownTokens":32500},"last7Days":{"missing":1}}""",
      )
    assertEquals(1100L, usage.totalTokens)
    val task = requireNotNull(usage.taskUsage)
    assertEquals("32500 tokens", task.caption())
    assertEquals("电脑执行 · 24000 tokens", task.parts[1].caption())
    assertEquals("重试 · 3200 tokens", task.parts[2].caption())
    assertEquals("已记录 32500 tokens（部分统计）", usage.today?.caption())
    assertEquals("用量待补齐", usage.last7Days?.caption())
  }

  @Test
  fun onlyAnExplicitLivePhoneRouteMaySelectLiteChats() =
    runTest {
      val old = "agent:main:pinkie-phone"
      val lite = "agent:phone:pinkie-phone"
      val valid = """{"routing":"pinkie-phone","liteSession":"$lite"}"""
      var reply = """{"routing":"pinkie-phone"}"""
      val memory = PinkieMemory { _, _, _ -> reply }
      memory.checkRouting()
      assertEquals(MemoryLoadState.READY, memory.routing.value)
      assertEquals(old, memory.newPhoneMain(old))
      reply = valid.replace(lite, "agent:project:main")
      memory.checkRouting()
      assertEquals(old, memory.newPhoneMain(old))
      reply = valid
      memory.checkRouting()
      assertEquals(lite, memory.newPhoneMain(old))
      memory.invalidate()
      assertEquals(old, memory.newPhoneMain(old))
      val started = CompletableDeferred<Unit>()
      val late = CompletableDeferred<String>()
      val other =
        PinkieMemory { _, _, _ ->
          started.complete(Unit)
          late.await()
        }
      val check = launch { other.checkRouting() }
      started.await()
      other.invalidate()
      late.complete(valid)
      check.join()
      assertEquals(old, other.newPhoneMain(old))
    }

  @Test
  fun oldProfilesAndUnreportedUsageAreNotZero() {
    assertNull(json.decodeFromString(PhoneUsage.serializer(), """{"calls":1}""").taskUsage)
    assertEquals("暂无记录", TaskUsage(missing = 0).caption())
    assertEquals("0 tokens", TaskUsage(complete = true, totalTokens = 0).caption())
    assertEquals("用量待补齐", TaskUsage(complete = false, totalTokens = 42).caption())
  }
}
