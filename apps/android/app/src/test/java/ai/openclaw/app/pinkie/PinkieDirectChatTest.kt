package ai.openclaw.app.pinkie

import ai.openclaw.app.pinkie.timetable.Course
import ai.openclaw.app.pinkie.timetable.TimeSlot
import ai.openclaw.app.pinkie.timetable.Timetable
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.time.LocalDateTime
import java.util.concurrent.TimeUnit

@OptIn(ExperimentalCoroutinesApi::class)
class PinkieDirectChatTest {
  @get:Rule
  val folder = TemporaryFolder()

  private val session = PinkieSession(username = "studio01", deviceId = "00112233445566aa", linkToken = "link", modelKey = "sk-phone")

  @Test
  fun chatStreamSendsMultiTurnPayloadAndDeliversDeltas() =
    runTest {
      val server = MockWebServer()
      server.enqueue(
        MockResponse()
          .setResponseCode(200)
          .setHeader("Content-Type", "text/event-stream")
          .setBody(
            """
            data: {"choices":[{"delta":{"content":"你好，"}}]}

            data: {"choices":[{"delta":{"content":"碧琪在手机上陪你！"}}]}

            data: [DONE]

            """.trimIndent(),
          ),
      )
      server.start()
      try {
        val api = PinkieAccountApi(server.url("/").toString())
        val deltas = mutableListOf<String>()
        val full =
          api.chatStream(
            session = session,
            messages =
              listOf(
                DirectChatTurn("system", "sys"),
                DirectChatTurn("user", "hi"),
                DirectChatTurn("assistant", "hello"),
                DirectChatTurn("user", "今天有什么课"),
              ),
          ) { deltas += it }
        assertEquals("你好，碧琪在手机上陪你！", full)
        assertEquals(listOf("你好，", "碧琪在手机上陪你！"), deltas)

        val recorded = server.takeRequest()
        assertEquals("/v1/chat/completions", recorded.requestUrl?.encodedPath)
        assertEquals("Bearer sk-phone", recorded.getHeader("Authorization"))
        val payload = Json.parseToJsonElement(recorded.body.readUtf8()) as JsonObject
        val msgs = payload["messages"] as JsonArray
        assertEquals(4, msgs.size)
        assertEquals("今天有什么课", ((msgs[3] as JsonObject)["content"] as JsonPrimitive).contentOrNull)
      } finally {
        server.shutdown()
      }
    }

  @Test
  fun actionWithoutStreamTerminatorIsNotACompleteReply() =
    runTest {
      val server = MockWebServer()
      val piece = """data: {"choices":[{"delta":{"content":"<remember>测试</remember>"}}]}"""
      server.enqueue(MockResponse().setBody("$piece\n\n"))
      server.start()
      try {
        val api = PinkieAccountApi(server.url("/").toString())
        val result = runCatching { api.chatStream(session, listOf(DirectChatTurn("user", "记住测试"))) {} }
        assertEquals("回复中断，没记上。", result.exceptionOrNull()?.message)
      } finally {
        server.shutdown()
      }
    }

  @Test
  fun stopInterruptsAStalledStreamBeforeTheReadTimeout() =
    runBlocking {
      val server = MockWebServer()
      server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE))
      server.start()
      try {
        val api = PinkieAccountApi(server.url("/").toString())
        val request = launch(Dispatchers.IO) { api.chatStream(session, listOf(DirectChatTurn("user", "hi"))) {} }
        try {
          assertTrue(server.takeRequest(5, TimeUnit.SECONDS) != null)
          request.cancel()
          withTimeout(3000) { request.join() }
        } finally {
          request.cancel()
        }
      } finally {
        server.shutdown()
      }
    }

  @Test
  fun oversizedRequestDoesNotCycleThroughModels() =
    runTest {
      val server = MockWebServer()
      server.enqueue(MockResponse().setResponseCode(413))
      server.enqueue(MockResponse().setResponseCode(401))
      server.start()
      try {
        val api = PinkieAccountApi(server.url("/").toString())
        val result = runCatching { api.chatStream(session, listOf(DirectChatTurn("user", "hi"))) {} }
        assertEquals(1, server.requestCount)
        assertTrue(result.exceptionOrNull()?.message?.contains("过长") == true)
      } finally {
        server.shutdown()
      }
    }

  @Test
  fun interruptedActiveAndQueuedMessagesCanBeRetriedAfterRestart() =
    runTest {
      val file = File(folder.root, "interrupted.json")
      val chat = PinkieDirectChat(file, { _, _ -> "ok" }, scope = this)
      chat.bind("a")
      chat.send("one", Timetable(), id = "1")
      chat.send("two", Timetable(), id = "2")
      val queued = chat.state.value.messages
      assertFalse(queued.any { it.failed })
      val saved = File(folder.root, "recovered.json")
      file.copyTo(saved)
      advanceUntilIdle()
      val recovered = PinkieDirectChat(saved, { _, _ -> "done" }, scope = this)
      recovered.bind("a")
      val interrupted = recovered.state.value.messages
      assertEquals(listOf("1", "2"), interrupted.filter { it.failed }.map { it.id })
      assertFalse(recovered.state.value.sending)
      assertTrue(recovered.retry("2", Timetable()))
      advanceUntilIdle()
      val reopened = PinkieDirectChat(saved, { _, _ -> "unused" }, scope = this)
      reopened.bind("a")
      val restored = reopened.state.value.messages
      assertEquals(listOf("1"), restored.filter { it.failed }.map { it.id })
      assertEquals("done", restored.last().text)
    }

  @Test
  fun promptFailureDoesNotWedgeTheQueueOrThrowOnTheSender() =
    runTest {
      var first = true
      val chat =
        PinkieDirectChat(
          File(folder.root, "clock.json"),
          { _, _ -> "ok" },
          scope = this,
          clock = {
            check(!first)
            LocalDateTime.now()
          },
        )
      chat.bind("a")
      assertTrue(chat.send("one", Timetable()))
      advanceUntilIdle()
      val failed = chat.state.value.messages
      assertTrue(failed.single().failed)
      first = false
      assertTrue(chat.send("two", Timetable()))
      advanceUntilIdle()
      assertFalse(chat.state.value.sending)
      val answered = chat.state.value.messages
      assertEquals("ok", answered.last().text)
    }

  @Test
  fun chatStreamMarksUnauthorizedAsSignedOut() =
    runTest {
      val server = MockWebServer()
      server.enqueue(
        MockResponse()
          .setResponseCode(401)
          .setBody("""{"error":{"code":"UNAUTHORIZED","message":"登录已失效"}}"""),
      )
      server.start()
      try {
        val api = PinkieAccountApi(server.url("/").toString())
        var caught: PinkieException? = null
        try {
          api.chatStream(session, listOf(DirectChatTurn("user", "hi"))) {}
        } catch (err: PinkieException) {
          caught = err
        }
        assertTrue(caught != null && caught.signedOut)
        assertEquals("登录已失效", caught?.message)
      } finally {
        server.shutdown()
      }
    }

  @Test
  fun directChatPersistsPerAccountStreamsAndResetsCleanly() =
    runTest {
      val file = File(folder.root, "direct-chat.json")
      val dispatcher = StandardTestDispatcher(testScheduler)
      val seenTurns = mutableListOf<List<DirectChatTurn>>()
      val chat =
        PinkieDirectChat(
          file = file,
          stream = { turns, onDelta ->
            seenTurns += turns
            onDelta("碧琪")
            onDelta("收到啦")
            "碧琪收到啦"
          },
          scope = CoroutineScope(SupervisorJob() + dispatcher),
          clock = { LocalDateTime.of(2026, 9, 7, 8, 30) },
        )
      chat.bind("alice")
      assertTrue(chat.send("早上好", Timetable()))
      advanceUntilIdle()

      val state = chat.state.value
      assertFalse(state.sending)
      assertNull(state.streamingText)
      assertEquals(2, state.messages.size)
      assertEquals("早上好", state.messages[0].text)
      assertEquals("碧琪收到啦", state.messages[1].text)
      assertEquals("final", state.lastEnding?.state)
      assertEquals("system", seenTurns.single().first().role)

      // Re-opening under the same account restores history; switching accounts isolates it.
      val reopened =
        PinkieDirectChat(
          file = file,
          stream = { _, _ -> "" },
          scope = CoroutineScope(SupervisorJob() + dispatcher),
        )
      reopened.bind("alice")
      assertEquals(2, reopened.state.value.messages.size)
      reopened.bind("bob")
      val bobMessages = reopened.state.value.messages
      assertTrue(bobMessages.isEmpty())

      chat.reset()
      val afterReset = chat.state.value.messages
      assertTrue(afterReset.isEmpty())
    }

  @Test
  fun stopPreservesPartialReplyWithoutError() =
    runTest {
      val file = File(folder.root, "stop-chat.json")
      val gate = CompletableDeferred<Unit>()
      val chat =
        PinkieDirectChat(
          file = file,
          stream = { _, onDelta ->
            onDelta("正在写一半")
            gate.await()
            "不会到这里"
          },
          scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined),
        )
      chat.bind("alice")
      assertTrue(chat.send("讲个故事", Timetable()))
      assertEquals("正在写一半", chat.state.value.streamingText)
      chat.stop()
      advanceUntilIdle()
      val state = chat.state.value
      assertFalse(state.sending)
      assertNull(state.error)
      assertEquals("aborted", state.lastEnding?.state)
      assertEquals(listOf("讲个故事", "正在写一半"), state.messages.map { it.text })
    }

  @Test
  fun systemPromptIncludesTodayAndTomorrowTimetable() {
    val timetable =
      Timetable(
        semesterStart = "2026-09-07",
        slots =
          listOf(
            TimeSlot(1, "08:00", "08:45"),
            TimeSlot(2, "08:55", "09:40"),
            TimeSlot(3, "10:00", "10:45"),
          ),
        courses =
          listOf(
            Course(id = "c1", name = "高等数学", teacher = "王老师", room = "一教101", day = 1, from = 1, to = 2, weeks = listOf(1)),
            Course(id = "c2", name = "大学英语", teacher = "李老师", room = "外语楼203", day = 2, from = 3, to = 3, weeks = listOf(1)),
            Course(id = "c3", name = "概率论", teacher = "周老师", room = "教二-305", day = 3, from = 1, to = 2, weeks = listOf(2)),
          ),
        remindBefore = 15,
      )
    val prompt = buildDirectSystemPrompt(timetable, LocalDateTime.of(2026, 9, 7, 7, 40))
    assertTrue(prompt.contains("第1周"))
    assertTrue(prompt.contains("课前 15 分钟本地提醒"))
    assertTrue(prompt.contains("08:00-09:40 高等数学 · 一教101（王老师）"))
    assertTrue(prompt.contains("10:00-10:45 大学英语 · 外语楼203（李老师）"))
    assertTrue(prompt.contains("本周课表（第1周，9月7日-9月13日）："))
    assertTrue(prompt.contains("下周课表（第2周，9月14日-9月20日）："))
    assertTrue(prompt.contains("9月16日 周三：08:00-09:40 概率论 · 教二-305（周老师）"))
    assertTrue(prompt.contains("全部排课"))
    assertTrue(prompt.contains("不要让用户截图课表"))
    // When next week has no scheduled classes (e.g. Week 2 -> Week 3), explicitly say 无课 instead of leaving Pinkie blind.
    val emptyNextPrompt = buildDirectSystemPrompt(timetable, LocalDateTime.of(2026, 9, 19, 10, 0))
    assertTrue(emptyNextPrompt.contains("下周课表（第3周，9月21日-9月27日）：无课（当前课表未排课）"))
    assertTrue(buildDirectSystemPrompt(timetable, LocalDateTime.of(2026, 9, 7, 7, 40), computer = DirectComputer.READY).contains("<computer_task>"))
    assertTrue(buildDirectSystemPrompt(timetable, LocalDateTime.of(2026, 9, 7, 7, 40), computer = DirectComputer.OFFLINE).contains("当前未连接"))
  }

  @Test
  fun computerTaskDispatchHonorsOnlineStateDeduplicatesResultsAndMigratesLegacyOwner() =
    runTest {
      val file = File(folder.root, "dispatch-chat.json")
      val rawReply =
        "好的，马上派给电脑上的碧琪去查学习通。\n" +
          """<computer_task>{"title":"查学习通","prompt":"打开学习通查看未完成任务点"}</computer_task>"""
      val parsed = parseComputerTask(rawReply)
      assertEquals(ComputerTaskRequest("查学习通", "打开学习通查看未完成任务点"), parsed)

      val dispatched = mutableListOf<ComputerTaskRequest>()
      var online = true
      val chat = PinkieDirectChat(file = file, stream = { _, _ -> rawReply }, scope = this)
      chat.setComputerBridge(
        availability = { if (online) DirectComputer.READY else DirectComputer.OFFLINE },
        onDispatch = { req ->
          dispatched += req
          online
        },
      )
      chat.bind("alice")
      assertTrue(chat.send("帮我查电脑上的学习通", Timetable()))
      advanceUntilIdle()
      assertEquals(listOf(parsed), dispatched)
      val firstMsgs = chat.state.value.messages
      assertEquals("好的，马上派给电脑上的碧琪去查学习通。", firstMsgs.last().text)

      chat.appendComputerResult("查学习通", "还有 2 个任务点未完成。", "run-1")
      chat.appendComputerResult("查学习通", "还有 2 个任务点未完成。", "run-1")
      val afterResult = chat.state.value.messages
      assertEquals(1, afterResult.count { it.fromComputer })

      online = false
      assertTrue(chat.send("再查一次电脑文件", Timetable()))
      advanceUntilIdle()
      val offlineMsgs = chat.state.value.messages
      assertTrue(offlineMsgs.last().text.contains("电脑现在还没连上"))

      file.writeText("""{"username":"alice|deadbeef","messages":[{"id":"m1","role":"user","text":"保留历史","timestampMs":1}]}""")
      val migrated = PinkieDirectChat(file = file, stream = { _, _ -> "" }, scope = this)
      migrated.bind("alice")
      val restored = migrated.state.value.messages
      assertEquals(listOf("保留历史"), restored.map { it.text })
    }

  @Test
  fun onlyCompletedComputerTasksAreReportedAsDone() =
    runTest {
      val chat = PinkieDirectChat(File(folder.root, "ends.json"), { _, _ -> "" }, scope = this)
      val cases =
        listOf(
          Triple(ComputerResult.STOPPED, "请求停止", "aborted"),
          Triple(ComputerResult.OFFLINE, "电脑断开", "error"),
          Triple(ComputerResult.FAILED, "电脑未完成", "error"),
          Triple(ComputerResult.DONE, "电脑完成", "final"),
        )
      for ((result, label, ending) in cases) {
        chat.appendComputerResult("写报告", "回执", result.name, result)
        val state = chat.state.value
        assertEquals("【$label · 写报告】\n回执", state.messages.last().text)
        assertEquals(ending, state.lastEnding?.state)
      }
    }

  @Test
  fun phoneAnswersWhileComputerIsBusyAndDoesNotReplaceTheRunningTask() =
    runTest {
      val dispatched = mutableListOf<String>()
      var computer = DirectComputer.READY
      val turnsSeen = mutableListOf<List<DirectChatTurn>>()
      val chat =
        PinkieDirectChat(
          File(folder.root, "quick.json"),
          { turns, _ ->
            turnsSeen += turns
            val question = turns.last().content
            if (question == "PPT 怎么开场") {
              "先问大家一个问题。"
            } else {
              """已派出。<computer_task>{"title":"$question","prompt":"$question"}</computer_task>"""
            }
          },
          scope = this,
        )
      chat.setComputerBridge(
        availability = { computer },
        onDispatch = {
          computer = DirectComputer.BUSY
          dispatched.add(it.title)
        },
      )
      chat.send("做一份 PPT 文件", Timetable())
      chat.send("PPT 怎么开场", Timetable())
      chat.send("再做一份报告", Timetable())
      advanceUntilIdle()

      val state = chat.state.value
      assertFalse(state.sending)
      assertEquals(3, turnsSeen.size)
      val readyPrompt = turnsSeen.first().first().content
      assertTrue(readyPrompt.contains("PPT 怎么开场"))
      assertFalse(turnsSeen[1].first().content.contains("<computer_task>"))
      assertEquals("先问大家一个问题。", state.messages[3].text)
      assertEquals(DirectComputer.BUSY.blocked, state.messages.last().text)
      assertEquals(listOf("做一份 PPT 文件"), dispatched)
    }

  @Test
  fun computerMustBeReadyAtBothEndsOfTheStream() =
    runTest {
      var computer = DirectComputer.READY
      var calls = 0
      val chat =
        PinkieDirectChat(
          File(folder.root, "race.json"),
          { _, _ ->
            computer = if (computer == DirectComputer.READY) DirectComputer.BUSY else DirectComputer.READY
            """<computer_task>{"title":"报告","prompt":"写报告"}</computer_task>"""
          },
          scope = this,
        )
      chat.setComputerBridge(
        availability = { computer },
        onDispatch = {
          calls++
          true
        },
      )
      repeat(2) {
        chat.send("写报告", Timetable())
        advanceUntilIdle()
        val messages = chat.state.value.messages
        assertEquals(DirectComputer.BUSY.blocked, messages.last().text)
      }
      assertEquals(0, calls)
    }
}
