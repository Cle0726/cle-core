package ai.openclaw.app.pinkie

import ai.openclaw.app.chat.ChatSendOutcome
import ai.openclaw.app.gateway.GatewayRequestOutcomeUnknown
import ai.openclaw.app.gateway.GatewayRequestRejected
import ai.openclaw.app.gateway.GatewaySession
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
  fun documentDispatcherResumesOnlyTheReceiptAfterLostSubmitAckAndRestart() =
    runTest {
      val dir =
        java.nio.file.Files
          .createTempDirectory("phone-worker")
          .toFile()
      val file = java.io.File(dir, "chat.json")

      fun open() = PinkieDirectChat(file, { _, _ -> error("no phone model") }, this).also { it.bind("alice") }
      val host = "computer-one"
      val room = "agent:main:pinkie-phone"
      val chat = open()
      val send = requireNotNull(parseComputerTask("""<computer_task>{"title":"成品","prompt":"仅限本次815","engine":"draft"}</computer_task>"""))
      assertNull(parseComputerTask("""<computer_task>{"title":"成品","prompt":"不可冒充","engine":"document"}</computer_task>"""))
      val calls = mutableListOf<String>()
      var run = ""
      assertTrue(
        chat.dispatch.start(send, room, { true }, { method, raw, _ ->
          calls += method
          val p = Json.parseToJsonElement(raw).jsonObject
          run = p.getValue("runId").jsonPrimitive.content
          assertTrue(
            p
              .getValue("sessionKey")
              .jsonPrimitive.content
              .endsWith(":work-$run"),
          )
          assertEquals("draft", p.getValue("kind").jsonPrimitive.content)
          assertEquals(run, open().pendingDsh(host)?.id)
          error("ack lost")
        }, inbox = chat, host = host) { _, _ -> error("no fallback") },
      )
      val active = requireNotNull(chat.pendingDsh(host))
      // Coming to the foreground while still submitting must not start another status loop.
      assertTrue(
        !chat.dispatch.start(ComputerTaskRequest(active.title, ""), room, { true }, { _, _, _ -> error("already active") }, inbox = chat, host = host, resume = active) { _, _ -> error("no fallback") },
      )
      testScheduler.advanceUntilIdle()
      assertEquals(listOf("pinkie.dsh.submit"), calls)
      assertTrue(!file.readText().contains("仅限本次815"))
      val reopened = open()
      val ticket = requireNotNull(reopened.pendingDsh(host))
      assertNull(reopened.pendingDsh("computer-two"))
      assertEquals(run, ticket.id)
      assertTrue(
        reopened.dispatch.start(ComputerTaskRequest(ticket.title, ""), room, { true }, { method, raw, _ ->
          calls += method
          assertEquals("""{"runId":"$run"}""", raw)
          if (method == "pinkie.dsh.ack") assertNull(open().pendingDsh(host))
          """{"engine":"dsh","runId":"$run","status":"done","text":"文稿 · TXT\n\n新稿\n\n— 全文结束 —"}"""
        }, inbox = reopened, host = host, resume = ticket) { _, _ -> error("no fallback") },
      )
      testScheduler.advanceUntilIdle()
      assertEquals(listOf("pinkie.dsh.submit", "pinkie.dsh.status", "pinkie.dsh.ack"), calls)
      assertNull(open().pendingDsh(host))
      assertEquals("新稿\n", recentPapers(open().state.value.messages).single().paper.content)
      assertTrue(!reopened.receiveDsh(ticket, WorkReceipt("重复", ComputerResult.REPLIED)))
      assertTrue(reopened.reserveDsh(ticket))
      reopened.bind("bob")
      assertNull(reopened.pendingDsh(host))
      assertTrue(!reopened.receiveDsh(ticket, WorkReceipt("迟到", ComputerResult.REPLIED)))
      file.delete()
      dir.delete()
    }

  @Test
  fun aLostResponseOnAnOpenConnectionGetsOneReadOnlyRecovery() =
    runTest {
      for (outage in listOf(false, true)) {
        val calls = mutableListOf<String>()
        val worker = PhoneWorker("agent:main:pinkie-phone") { _, _, _ -> error("no chat.send") }
        val job = DshJob(DshTicket(worker.id, "host", "文稿"), false)
        val receipt =
          job.run(worker, ComputerTaskRequest("整理文稿", "写文稿", "draft"), { method, raw, _ ->
            calls += method
            if (calls.size == 1 || outage) throw GatewayRequestOutcomeUnknown("request timeout")
            assertEquals("""{"runId":"${worker.id}"}""", raw)
            """{"engine":"dsh","runId":"${worker.id}","status":"done","text":"新稿"}"""
          }) {}
        assertEquals(listOf("pinkie.dsh.submit", "pinkie.dsh.status"), calls)
        assertEquals(outage, receipt.pending)
        if (!outage) assertEquals(ComputerResult.REPLIED, receipt.result)
      }
    }

  @Test
  fun documentStopTargetsOnlyTheActiveDshId() =
    runTest {
      val calls = mutableListOf<String>()
      val worker = PhoneWorker("agent:main:pinkie-phone") { _, _, _ -> error("no chat.send") }
      val job = DshJob(DshTicket(worker.id, "host", "文稿"), false)
      val result =
        job.run(worker, ComputerTaskRequest("整理文稿", "写文稿", "draft"), { method, raw, _ ->
          calls += method
          assertTrue(raw.contains(worker.id))
          val state = if (calls.size == 1) "running" else "stopped"
          """{"engine":"dsh","runId":"${worker.id}","status":"$state"}"""
        }) { if (it == "正在准备") worker.stop() }
      assertEquals(ComputerResult.STOPPED, result.result)
      assertEquals(listOf("pinkie.dsh.submit", "pinkie.dsh.cancel"), calls)
    }

  @Test
  fun lostWaitResponseOnlyRetriesAnAcknowledgedRunAndArchivesItsOwnKey() =
    runTest {
      for (outage in listOf(false, true)) {
        val calls = mutableListOf<String>()
        lateinit var worker: PhoneWorker
        worker =
          PhoneWorker("agent:main:pinkie-phone") { method, raw, _ ->
            calls += method
            when (method) {
              "chat.send" -> """{"runId":"${worker.id}","status":"started"}"""
              "agent.wait" -> {
                assertTrue(raw.contains(worker.id))
                if (calls.size == 2 || outage) throw GatewayRequestOutcomeUnknown("request timeout")
                """{"runId":"${worker.id}","status":"ok"}"""
              }
              "chat.history" -> """{"messages":[{"role":"assistant","content":"收到"}]}"""
              "sessions.patch" -> {
                assertTrue(raw.contains(worker.key))
                """{"ok":true}"""
              }
              else -> error(method)
            }
          }
        val receipt = worker.run("测试") {}
        assertEquals(!outage, receipt.archived)
        val final = if (outage) emptyList() else listOf("chat.history", "sessions.patch")
        assertEquals(listOf("chat.send", "agent.wait", "agent.wait") + final, calls)
      }
    }

  @Test
  fun onlyTheTerminalWorkersArchiveCanRetryAnActiveRunRefusal() =
    runTest {
      for (busy in listOf(true, false)) {
        var sends = 0
        var patches = 0
        lateinit var worker: PhoneWorker
        worker =
          PhoneWorker("agent:main:pinkie-phone") { method, raw, _ ->
            when (method) {
              "chat.send" -> {
                sends++
                """{"runId":"${worker.id}","status":"started"}"""
              }
              "agent.wait" -> """{"runId":"${worker.id}","status":"ok"}"""
              "chat.history" -> """{"messages":[{"role":"assistant","content":"完成"}]}"""
              "sessions.patch" -> {
                assertEquals(
                  worker.key,
                  Json
                    .parseToJsonElement(raw)
                    .jsonObject
                    .getValue("key")
                    .jsonPrimitive.content,
                )
                patches++
                if (patches == 1) {
                  val reason = if (busy) "Cannot archive a session with an active run." else "Not authorized."
                  throw GatewayRequestRejected(GatewaySession.ErrorShape("INVALID_REQUEST", reason))
                }
                """{"ok":true}"""
              }
              else -> error(method)
            }
          }
        val receipt = worker.run("任务") {}
        assertEquals("完成", receipt.text)
        assertEquals(busy, receipt.archived)
        assertEquals(1, sends)
        assertEquals(if (busy) 2 else 1, patches)
      }
    }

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
