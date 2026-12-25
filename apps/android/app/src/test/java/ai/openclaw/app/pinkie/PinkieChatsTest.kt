package ai.openclaw.app.pinkie

import ai.openclaw.app.gateway.GatewayRequestOutcomeUnknown
import ai.openclaw.app.gateway.GatewayRequestRejected
import ai.openclaw.app.gateway.GatewaySession
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PinkieChatsTest {
  private val key = "agent:main:dashboard:x"
  private val archive = """sessions.patch {"key":"$key","archived":true}"""
  private val delete = """sessions.delete {"key":"$key","deleteTranscript":true,"archivedOnly":true}"""
  private val putBack = """sessions.patch {"key":"$key","archived":false}"""
  private val asked = mutableListOf<String>()

  /** [fail] says what goes wrong with a request, by its line; null lets it through. */
  private fun chats(fail: (String) -> Exception? = { null }) =
    PinkieChats { method, params, _ ->
      val line = "$method $params"
      asked += line
      val problem = fail(line)
      if (problem != null) throw problem
      "{}"
    }

  private fun refusal(message: String) = GatewayRequestRejected(GatewaySession.ErrorShape("INVALID_REQUEST", message))

  private suspend fun problem(block: suspend () -> Unit): String? = runCatching { block() }.exceptionOrNull()?.let { (it as? PinkieException)?.message ?: it::class.simpleName }

  @Test
  fun renamingSendsOnlyTheNameSoAPhoneMayDoIt() =
    runTest {
      chats().rename(key, "  找比赛 ")
      assertEquals(listOf("""sessions.patch {"key":"$key","label":"找比赛"}"""), asked)
    }

  @Test
  fun aRefusedNameIsExplainedInChinese() =
    runTest {
      assertEquals("已经有同名的对话了。", problem { chats { refusal("label already in use: 找比赛") }.rename(key, "找比赛") })
      assertEquals("没有改成，请再试一次。", problem { chats { refusal("invalid label") }.rename(key, "找比赛") })
    }

  @Test
  fun deletingArchivesFirstBecauseAPhoneMayOnlyDeleteArchivedChats() =
    runTest {
      var gone = false
      chats().delete(key) { gone = true }
      assertEquals(listOf(archive, delete), asked)
      assertTrue(gone)
    }

  @Test
  fun aChatThatIsWorkingIsNotDeleted() =
    runTest {
      var gone = false
      val computer = chats { refusal("Cannot archive a session with an active run.") }
      assertEquals("它正在干活，停下来再删。", problem { computer.delete(key) { gone = true } })
      assertEquals(listOf(archive), asked)
      assertFalse(gone)
    }

  @Test
  fun aRefusedDeletePutsTheChatBack() =
    runTest {
      var gone = false
      val computer = chats { line -> refusal("Session changed before deletion. Retry.").takeIf { line == delete } }
      assertEquals("没有删掉，请再试一次。", problem { computer.delete(key) { gone = true } })
      assertEquals(listOf(archive, delete, putBack), asked)
      assertFalse(gone)
    }

  @Test
  fun aDeleteWithNoAnswerDoesNotBringAnEmptyChatBack() =
    runTest {
      val computer = chats { line -> GatewayRequestOutcomeUnknown("request timeout").takeIf { line == delete } }
      assertEquals("GatewayRequestOutcomeUnknown", problem { computer.delete(key) })
      assertEquals(listOf(archive, delete), asked)
    }

  @Test
  fun anArchiveWithNoAnswerIsUndone() =
    runTest {
      val computer = chats { line -> GatewayRequestOutcomeUnknown("request timeout").takeIf { line == archive } }
      assertEquals("GatewayRequestOutcomeUnknown", problem { computer.delete(key) })
      assertEquals(listOf(archive, putBack), asked)
    }

  @Test
  fun closingTheListHalfwayStillFinishesTheDelete() =
    runTest {
      val answer = CompletableDeferred<Unit>()
      var gone = false
      val computer =
        PinkieChats { method, params, _ ->
          asked += "$method $params"
          answer.await()
          "{}"
        }
      val job = launch { computer.delete(key) { gone = true } }
      yield()
      job.cancel()
      answer.complete(Unit)
      job.join()
      assertEquals(listOf(archive, delete), asked)
      assertTrue(gone)
    }
}
