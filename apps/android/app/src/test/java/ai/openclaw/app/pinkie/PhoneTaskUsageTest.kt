package ai.openclaw.app.pinkie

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
    assertEquals("32500 tokens", usage.taskUsage?.caption())
    assertEquals("电脑执行 · 24000 tokens", usage.taskUsage?.parts?.get(1)?.caption())
    assertEquals("重试 · 3200 tokens", usage.taskUsage?.parts?.get(2)?.caption())
    assertEquals("已记录 32500 tokens（部分统计）", usage.today?.caption())
    assertEquals("用量待补齐", usage.last7Days?.caption())
  }

  @Test
  fun oldProfilesAndUnreportedUsageAreNotZero() {
    assertNull(json.decodeFromString(PhoneUsage.serializer(), """{"calls":1}""").taskUsage)
    assertEquals("暂无记录", TaskUsage(missing = 0).caption())
    assertEquals("0 tokens", TaskUsage(complete = true, totalTokens = 0).caption())
    assertEquals("用量待补齐", TaskUsage(complete = false, totalTokens = 42).caption())
  }
}
