package ai.openclaw.app.pinkie.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class InkStateTest {
  @Test
  fun toolsTakePrecedenceOverTheDesktopTailAndStream() {
    val cases =
      mapOf(
        "web_search" to Signature.Search,
        "read" to Signature.Read,
        "exec" to Signature.Write,
        "edit" to Signature.Write,
        "app_browser" to Signature.Pointer,
        "computer_flow" to Signature.Pointer,
        "image_generate" to Signature.Paint,
        "phone_card" to Signature.Write,
        "unclassified" to Signature.Thinking,
      )
    for ((tool, expected) in cases) {
      assertEquals(expected, signature(true, true, false, tool = tool, replying = true))
      assertEquals(Signature.Name, signature(false, true, false, tool = tool, replying = true))
    }
  }

  @Test
  fun lookingUpMemoryIsNotWebSearchOrMemoryMaintenance() {
    for (tool in listOf("memory_search", "memory_get")) {
      assertEquals(Signature.Memory, signature(true, false, false, tool = tool))
    }
    for (action in listOf("list", "search")) {
      assertEquals(Signature.Memory, signature(true, false, false, tool = "clekk_memory", action = action))
    }
    for (action in listOf("remember", "forget", null)) {
      assertEquals(Signature.Write, signature(true, false, false, tool = "clekk_memory", action = action))
    }
  }

  @Test
  fun actualHandoffsAndDisconnectsOverrideWork() {
    for (pending in listOf(false, true)) {
      for (operating in listOf(false, true)) {
        assertEquals(Signature.Offline, signature(pending, operating, true, connected = false, waiting = true))
        assertEquals(Signature.Control, signature(pending, operating, true, waiting = true))
        assertEquals(Signature.Waiting, signature(pending, operating, false, waiting = true))
      }
    }
    assertEquals(Signature.Reply, signature(true, true, false, replying = true))
    assertEquals(Signature.Thinking, signature(true, false, false))
    assertEquals(Signature.Pointer, signature(true, true, false))
    assertEquals(Signature.Name, signature(false, true, false))
  }

  @Test
  fun oneLineExplainsTheActionAndOnlyMemoryLookupNeedsTheScope() {
    for (scope in listOf("手机记忆", "电脑记忆")) {
      assertEquals("", Signature.Name.caption(scope, "read"))
      assertEquals("正在查$scope", Signature.Memory.caption(scope, "memory_get"))
      assertEquals("正在读文件", Signature.Read.caption(scope, "read"))
      assertEquals("正在看网页", Signature.Read.caption(scope, "web_fetch"))
      assertEquals("正在搜索网页", Signature.Search.caption(scope, "web_search"))
      assertEquals("正在搜代码", Signature.Search.caption(scope, "code_search"))
      assertEquals("正在运行命令", Signature.Write.caption(scope, "exec"))
      assertEquals("正在写文件", Signature.Write.caption(scope, "edit"))
      assertEquals("等你确认", Signature.Waiting.caption(scope, "exec"))
      assertTrue(Signature.entries.filterNot { it == Signature.Name }.all { it.caption(scope, "unclassified").length in 1..7 })
    }
  }

  @Test
  fun shortToolGapsAreAbsorbedButHandoffsAreImmediate() {
    assertEquals(0L, Signature.Read.delayFrom(Signature.Read))
    assertTrue(Signature.Search.delayFrom(Signature.Read) > 400L)
    assertTrue(Signature.Thinking.delayFrom(Signature.Pointer) > 650L)
    assertTrue(Signature.Offline.delayFrom(Signature.Write) > 300L)
    assertEquals(0L, Signature.Waiting.delayFrom(Signature.Write))
    assertEquals(0L, Signature.Control.delayFrom(Signature.Pointer))
    assertEquals(0L, Signature.Reply.delayFrom(Signature.Thinking))
    assertTrue(Signature.Done.delayFrom(Signature.Write) == 0L)
  }

  @Test
  fun idleIsNotProofOfSuccess() {
    assertNull(signatureEnding("idle"))
    assertNull(signatureEnding("disconnect"))
    assertNull(signatureEnding("delta"))
    assertEquals(Signature.Done, signatureEnding("final"))
    assertEquals(Signature.Failed, signatureEnding("error"))
    assertEquals(Signature.Stopped, signatureEnding("aborted"))
    assertEquals(setOf(Signature.Done, Signature.Failed, Signature.Stopped), Signature.entries.filter { it.endingMs > 0L }.toSet())
  }
}
