package ai.openclaw.app.pinkie

import ai.openclaw.app.chat.ChatSendOutcome
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ComputerHandoffTest {
  @Test
  fun twoTasksBelowOneUserRoomHaveSeparateWorkerKeysAndOnlyWorkersArchive() =
    runTest {
      val room = "agent:main:pinkie-phone-00000000-0000-4000-8000-000000000000"
      val keys = mutableListOf<String>()
      val archives = mutableListOf<String>()
      val progress = mutableListOf<String>()
      repeat(2) { index ->
        var run = ""
        val worker =
          PhoneWorker(room) { method, raw, _ ->
            val params = Json.parseToJsonElement(raw).jsonObject

            fun field(name: String) = params.getValue(name).jsonPrimitive.content
            when (method) {
              "chat.send" -> {
                run = field("idempotencyKey")
                val key = field("sessionKey")
                assertEquals(room.replace(":pinkie-phone", ":subagent:pinkie-phone") + ":work-" + run, key)
                keys.add(key)
                assertEquals("只送任务$index", field("message"))
                """{"runId":"$run","status":"started"}"""
              }
              "agent.wait" -> {
                assertEquals(run, field("runId"))
                """{"runId":"$run","status":"ok"}"""
              }
              "chat.history" -> {
                assertEquals(keys.last(), field("sessionKey"))
                """{"messages":[{"role":"assistant","content":[{"type":"thinking","text":"隐去"},{"type":"text","text":"结果$index"}]}]}"""
              }
              "sessions.patch" -> {
                assertEquals("true", field("archived"))
                archives.add(field("key"))
                """{"ok":true}"""
              }
              else -> error(method)
            }
          }
        val receipt = worker.run("只送任务$index") { progress.add(it) }
        assertTrue(receipt.archived)
        assertEquals("结果$index", receipt.text)
        assertEquals(ComputerResult.REPLIED, receipt.result)
        assertTrue(runCatching { worker.run("不可复用") {} }.isFailure)
      }
      assertEquals(2, keys.toSet().size)
      assertEquals(keys, archives)
      assertTrue(room !in archives)
      assertEquals(listOf("正在派发", "电脑处理中", "正在收取结果", "正在归档"), progress.take(4))
    }

  @Test
  fun lostAcksNeverReplayOrArchiveAndStopTargetsOnlyTheWorker() =
    runTest {
      val methods = mutableListOf<String>()
      val lost =
        PhoneWorker("agent:main:pinkie-phone") { method, _, _ ->
          methods.add(method)
          error("lost")
        }
      assertEquals(ComputerResult.FAILED, lost.run("测试") {}.result)
      assertEquals(listOf("chat.send"), methods)
      methods.clear()
      lateinit var worker: PhoneWorker
      worker =
        PhoneWorker("agent:main:pinkie-phone") { method, raw, _ ->
          methods.add(method)
          when (method) {
            "chat.send" -> {
              worker.stop()
              """{"runId":"${worker.id}","status":"started"}"""
            }
            "chat.abort" -> {
              assertTrue(raw.contains(worker.key))
              """{"ok":true}"""
            }
            "agent.wait" -> """{"runId":"${worker.id}","status":"timeout","stopReason":"rpc"}"""
            "sessions.patch" -> """{"ok":true}"""
            else -> error(method)
          }
        }
      assertEquals(ComputerResult.STOPPED, worker.run("测试") {}.result)
      assertEquals(listOf("chat.send", "chat.abort", "agent.wait", "sessions.patch"), methods)
    }

  @Test
  fun neverSendAfterSwitchingRoomsOrLosingHealth() =
    runBlocking {
      var sends = 0
      val submit: suspend () -> ChatSendOutcome = {
        sends++
        ChatSendOutcome.Sent
      }
      assertNotNull(submitComputerTask("a", "b", true, submit))
      assertNotNull(submitComputerTask("a", "a", false, submit))
      assertEquals(0, sends)
      assertNull(submitComputerTask("a", "a", true, submit))
      assertEquals(1, sends)
    }

  @Test
  fun neverReplayAnUnconfirmedRequest() =
    runBlocking {
      for (outcome in listOf(ChatSendOutcome.Refused, ChatSendOutcome.Unconfirmed, ChatSendOutcome.Offline)) {
        var sends = 0
        val problem =
          submitComputerTask("a", "a", true) {
            sends++
            outcome
          }
        assertEquals(1, sends)
        assertNotNull(problem)
      }
      val failed = submitComputerTask("a", "a", true) { error("private") }
      assertTrue(failed?.contains("没有自动重发") == true)
    }
}
