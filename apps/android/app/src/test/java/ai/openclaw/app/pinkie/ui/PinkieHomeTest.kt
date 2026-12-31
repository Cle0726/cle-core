package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.chat.ChatMessage
import ai.openclaw.app.chat.ChatMessageContent
import ai.openclaw.app.chat.ChatPendingToolCall
import ai.openclaw.app.chat.ChatSessionEntry
import ai.openclaw.app.pinkie.MemoryLoadState
import ai.openclaw.app.pinkie.PhoneScene
import ai.openclaw.app.pinkie.PhoneTask
import ai.openclaw.app.pinkie.PhoneTaskProgress
import ai.openclaw.app.pinkie.PinkieLiveState
import ai.openclaw.app.pinkie.PocketFile
import ai.openclaw.app.pinkie.PocketShelf
import ai.openclaw.app.pinkie.PocketTurn
import ai.openclaw.app.pinkie.timetable.Course
import ai.openclaw.app.pinkie.timetable.DayChange
import ai.openclaw.app.pinkie.timetable.Timetable
import ai.openclaw.app.ui.chat.buildChatTimeline
import androidx.compose.ui.geometry.Offset
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDateTime

class PinkieHomeTest {
  @Test
  fun directFallbackHasAReturnPathButStandaloneChatIsTheRoot() {
    assertTrue(offerDirectChat(false, MemoryLoadState.IDLE))
    assertTrue(offerDirectChat(true, MemoryLoadState.FAILED))
    assertTrue(offerDirectChat(true, MemoryLoadState.UNSUPPORTED))
    assertFalse(offerDirectChat(true, MemoryLoadState.READY))
    assertTrue(canReturnToComputer(hasComputer = true, preferPhoneChat = true, summarize = false))
    assertFalse(canReturnToComputer(hasComputer = false, preferPhoneChat = true, summarize = false))
    assertFalse(canReturnToComputer(hasComputer = true, preferPhoneChat = true, summarize = true))
  }

  @Test
  fun cloudWorkspaceNeedsAnEligiblePlanNotAnOnlineDesktop() {
    for (plan in listOf("dev", "max")) {
      assertEquals("https://api.cle0726.cv/cloud/", cloudWorkspaceUrl(plan))
    }
    for (plan in listOf(null, "free", "plus", "pro", "admin", "MAX")) assertNull(cloudWorkspaceUrl(plan))
  }

  @Test
  fun practiceUsesLandscapeDesktopInsteadOfThePortraitWallpaper() {
    // The fold animation assumes the same 16:10 desktop as the live view.
    val png = java.io.File("src/main/res/drawable-nodpi/pinkie_practice.png")
    val header = java.nio.ByteBuffer.wrap(png.readBytes())
    assertEquals(800, header.getInt(16))
    assertEquals(500, header.getInt(20))
  }

  @Test
  fun takeoverReplacesOnlyDesktopWorkAndSaveDoesNotRevealAPath() {
    val save =
      ChatPendingToolCall(
        toolCallId = "save",
        name = "computer",
        args =
          buildJsonObject {
            put("action", "run_steps")
            put("outputFile", "personal/report.pdf")
          },
        startedAtMs = 0,
      )
    assertEquals("正在操作电脑 · 保存并核对文件", toolStatusLabel(listOf(save)))
    assertEquals("你在操作", toolStatusLabel(listOf(save), "你在操作"))
    assertEquals("正在整理手机记忆", toolStatusLabel(listOf(save.copy(name = "clekk_memory")), "你在操作"))
  }

  @Test
  fun pocketDeskUsesPhoneTaskProgressRulesForHeadlineMergeAndFailures() {
    val doneTurn = PocketTurn(id = "r1", stage = "已完成", state = "done", since = 100L, steps = 2, failed = 0)
    val runningTurn = doneTurn.copy(stage = "迟到的执行中", state = "running")
    val file = PocketFile(id = "f1", title = "Pinkie.pdf", kind = "doc", run = "r1", sha = "abc", v = 1, size = 10, ready = true)
    val doneShelf = PocketShelf(tasks = listOf(doneTurn), files = listOf(file))
    val lateShelf = PocketShelf(tasks = listOf(runningTurn), files = listOf(file))

    val task = requireNotNull(latestPhoneTask(doneShelf))
    assertEquals(PhoneTask(id = "r1", state = "done", stage = "已完成", steps = 2, failed = 0, hasWork = true), task)

    var progress = PhoneTaskProgress("s1").requested().received(0, task)
    progress = progress.requested().received(0, latestPhoneTask(lateShelf))
    val merged = mergePocketShelf(doneShelf, lateShelf, progress.task)
    assertEquals("done", merged.tasks.first().state)

    val scene = PhoneScene(pending = true, replying = false, takenOver = true, foreground = true, connected = true)
    val status = progress.status(scene)
    assertEquals("你在操作", deskHeadline("你在操作", takenOver = true, working = true, taskStatus = status, pending = true, toolStatus = "正在操作电脑"))
  }

  @Test
  fun deskKeysAreDistinctAndUseDesktopCombinations() {
    val keys = desktopKeys.toMap()
    assertEquals(desktopKeys.size, keys.size)
    assertEquals("ctrl+s", keys["保存"])
    assertEquals("alt+tab", keys["切换窗口"])
    assertEquals("ctrl+shift+s", keys["另存为"])
  }

  @Test
  fun ribbonTracksTheFingerBeforeSnapping() {
    assertFalse(settleRibbon(0.49f, 0f))
    assertTrue(settleRibbon(0.51f, 0f))
    assertTrue(settleRibbon(0.2f, 500f))
    assertFalse(settleRibbon(0.8f, -500f))
    assertEquals(0f, ribbonTravel(-7f), 0.001f)
    assertEquals(0.5f, ribbonTravel(60f), 0.001f)
    assertEquals(1f, ribbonTravel(210f), 0.001f)
  }

  @Test
  fun collapsingRibbonCannotTripItsOwnThreshold() {
    assertEquals(RibbonZone.END, ribbonZone(0, 24f))
    assertEquals(RibbonZone.BETWEEN, ribbonZone(0, 116f - 56f))
    assertEquals(RibbonZone.BETWEEN, ribbonZone(0, 24f + 56f))
    assertEquals(RibbonZone.FAR, ribbonZone(0, 116f))
    assertEquals(RibbonZone.FAR, ribbonZone(1, 0f))
  }

  @Test
  fun clippingsExcludeInternalContentAndShareTextInChatOrder() {
    fun clip(
      role: String,
      text: String,
    ) = chatClip(ChatMessage(role, role, listOf(ChatMessageContent(text = text)), null))
    assertNull(clip("tool", "hidden"))
    assertNull(clip("user", "[System] hidden"))
    val reply = requireNotNull(clip("assistant", "Done"))
    val file =
      requireNotNull(
        chatClip(
          ChatMessage(
            "a",
            "user",
            listOf(ChatMessageContent(text = "See attached."), ChatMessageContent(type = "file", fileName = "/private/Brief.pdf", base64 = "secret")),
            null,
          ),
        ),
      )
    assertTrue(file.matches(ClipFilter.FILES, " brief "))
    assertFalse(file.matches(ClipFilter.REPLIES, ""))
    assertTrue(reply.matches(ClipFilter.REPLIES, "done"))
    assertEquals("我：\nBrief.pdf\n\nPinkie：\nDone", clipExport(listOf(file, reply), setOf(reply.id, file.id)))
  }

  @Test
  fun idleTitleDoesNotShowMemoryOrConnectionUnlessOffline() {
    for (scope in listOf("手机记忆", "电脑记忆")) {
      assertEquals("", Signature.Name.caption(scope, null))
      assertEquals("电脑未连接", Signature.Offline.caption(scope, null))
      assertTrue(Signature.entries.none { it.caption(scope, null).contains("电脑在线") })
    }
  }

  @Test
  fun signatureFollowsRealWorkAndYieldsToManualControl() {
    assertEquals(Signature.Name, signature(false, false, false))
    assertEquals(Signature.Thinking, signature(true, false, false))
    assertEquals(Signature.Pointer, signature(true, true, false))
    assertEquals(Signature.Control, signature(true, true, true))
    assertEquals(Signature.Name, signature(false, true, false))
    assertEquals(Signature.Offline, signature(true, true, true, connected = false))
    assertEquals(Signature.Waiting, signature(false, true, false, waiting = true))
    assertEquals(Signature.Reply, signature(true, true, false, replying = true))
  }

  @Test
  fun memoryLookupMatchesTheSignature() {
    val lookup = ChatPendingToolCall("recall", "clekk_memory", buildJsonObject { put("action", "search") }, 1L)
    assertEquals("search", memoryAction(lookup))
    assertEquals("正在回忆", toolStatusLabel(listOf(lookup)))
  }

  @Test
  fun titleScaleHandlesKeyboardCollapseAndRotation() {
    assertEquals(1f, titleRatio(42f, 0f))
    assertEquals(1f, titleRatio(20f, 45f))
    assertEquals(2f, titleRatio(94f, 47f))
    assertEquals(2.85f, titleRatio(640f, 47f))
  }

  @Test
  fun fingerTravelIsBoundedAndVerticalScrollingCannotTurnAPage() {
    assertEquals(1, pageTurn(1, 75f, -80f))
    assertEquals(1, pageTurn(1, 45f))
    assertEquals(0f, pagePull(0f))
    assertEquals(-pagePull(144f), pagePull(-144f))
    assertEquals(66.259f, pagePull(144f), 0.01f)
    assertEquals(87f, pagePull(9000f))
    assertEquals(Offset.Zero, practicePull(Offset.Zero))
    assertEquals(Offset(57f, -45f), practicePull(Offset(9000f, -9000f)))
  }

  @Test
  fun rehearsalReturnsFromTheGripAndFromManualControl() {
    assertEquals(0, pageTurn(0, 100f))
    assertEquals(1, pageTurn(1, 35f))
    assertEquals(1, pageTurn(0, -50f))
    assertEquals(2, pageTurn(2, -100f))
    assertEquals(0, nextPractice(2, false))
    assertEquals(0, nextPractice(1, true))
    assertEquals(2, nextPractice(1, false))
  }

  @Test
  fun paperOnlyDownsamplesTheLongSide() {
    assertEquals(1.0, paperScale(300, 1200), 0.0)
    assertEquals(0.5, paperScale(3840, 1200), 0.0)
    assertEquals(0.25, paperScale(1200, 7680), 0.0)
  }

  @Test
  fun ribbonStaysOnTheWordEvenWhenDraggingOffScreen() {
    assertEquals(0f, ribbonPosition(-12f, 110))
    assertEquals(0.5f, ribbonPosition(55f, 110))
    assertEquals(1f, ribbonPosition(130f, 110))
  }

  @Test
  fun onlyCurrentComputerWorkOpensTheWindow() {
    val idle = PinkieLiveState(available = true)
    val active = idle.copy(working = PinkieLiveState.Working(since = 25L))
    assertFalse(idle.showWorkWindow(true, 0L))
    assertTrue(active.showWorkWindow(true, 0L))
    assertFalse(active.showWorkWindow(true, 25L))
    assertTrue(active.copy(working = PinkieLiveState.Working(since = 26L)).showWorkWindow(true, 25L))
    assertFalse(active.showWorkWindow(false, 0L))
    assertFalse(active.copy(available = false).showWorkWindow(true, 0L))
    assertFalse(active.copy(control = PinkieLiveState.Control(mine = true)).showWorkWindow(true, 0L))
    assertFalse(idle.copy(control = PinkieLiveState.Control()).showWorkWindow(true, 0L))
  }

  @Test
  fun parkNeedsBothIntentAndAnEdge() {
    assertEquals(1, parkSide(44f, -180f, 44f, 6f, 0f))
    assertEquals(-1, parkSide(-230f, -180f, -50f, 3f, 0f))
    assertEquals(1, parkSide(-15f, -180f, 60f, 7f, 1200f))
    assertEquals(0, parkSide(-15f, -180f, 60f, 7f, 800f))
    assertEquals(0, parkSide(50f, -180f, 50f, 75f, 1800f))
    assertEquals(0, parkSide(-80f, -180f, -100f, 0f, -1900f))
  }

  @Test
  fun miniWindowStaysAtAnEdgeAndRespondsToAThrow() {
    assertEquals(0f, dockSide(-44f, -100f, 0f))
    assertEquals(-100f, dockSide(-44f, -100f, -24f))
    assertEquals(0f, dockSide(-60f, -100f, 24f))
    assertEquals(0f, dockSide(0f, 0f, -60f))
  }

  @Test
  fun onlyNewRepliesGetAWink() {
    assertFalse(deliveredReply("old", "old", false))
    assertFalse(deliveredReply("old", null, false))
    assertFalse(deliveredReply(null, "reply", true))
    assertTrue(deliveredReply(null, "reply", false))
  }

  @Test
  fun lightSurvivesRelaunchAndKeepsTheOldTealChoice() {
    assertEquals(Light.Folio, savedLight(null, false))
    assertEquals(Light.Pine, savedLight(null, true))
    assertEquals(Light.Iris, savedLight("Iris", true))
    assertEquals(Light.Folio, savedLight("unknown", false))
  }

  @Test
  fun historyIsNotAReasonToHideTheDesk() {
    assertTrue(showDesk(folded = false, waiting = false, room = true))
    assertFalse(showDesk(folded = true, waiting = false, room = true))
    assertFalse(showDesk(folded = false, waiting = true, room = true))
    assertFalse(showDesk(folded = false, waiting = false, room = false))
  }

  @Test
  fun upcomingSkipsStartedAndCancelledClassesAndUsesTheNewRoom() {
    val day = "2026-12-21"
    val early = Course("a", "A", day = 1, start = "08:00", end = "09:00")
    val table =
      Timetable(
        semesterStart = day,
        courses = listOf(early, early.copy(id = "b", start = "09:00"), early.copy(id = "c", day = 2, start = "10:00", end = "11:00")),
        changes = listOf(DayChange("b", day), DayChange("c", "2026-12-22", day, room = "209")),
      )
    assertEquals("209", table.upcoming(LocalDateTime.parse("${day}T08:00"))?.room)
  }

  @Test
  fun planTicksAreProportionalToWeeklyCapacity() {
    assertEquals(0.25f, planShare(5, 20))
    assertEquals(1f, planShare(20, 20))
    assertEquals(0f, planShare(0, 0))
  }

  private fun session(
    key: String,
    at: Long = 0,
    name: String? = null,
  ) = ChatSessionEntry(key = key, updatedAtMs = at, displayName = name)

  @Test
  fun chatListLeavesOutWhatTheComputerRunsForItself() {
    val rows =
      visibleSessions(
        listOf(session("agent:main:main", 1), session("agent:main:dashboard:x", 5), session("agent:main:subagent:y", 9), session("agent:main:cron:z", 9), session("agent:main:heartbeat", 9)),
        "agent:main:main",
      )
    assertEquals(listOf("agent:main:dashboard:x", "agent:main:main"), rows.map { it.key })
  }

  @Test
  fun searchLooksAtTheNamesOnTheRows() {
    val main = "agent:main:main"
    val known = listOf(session(main, 1), session("agent:main:dashboard:a", 5, "找比赛"), session("agent:main:dashboard:b", 4, "Excel 表格"))
    // The computer also matches keys and models, and reaches chats that are not on the phone yet.
    val found = listOf(session("agent:main:dashboard:c", 3, "改 excel 公式"), session("agent:main:dashboard:b", 4, "Excel 表格"), session("agent:main:dashboard:d", 2, "聊天"))

    fun keys(query: String) = searchSessions(known, found, query, main).map { it.key.substringAfterLast(":") }
    assertEquals(listOf("a", "b", "main"), keys(" "))
    assertEquals(listOf("b", "c"), keys(" excel "))
    assertEquals(listOf("main"), keys("pinkie"))
    assertEquals(emptyList<String>(), keys("dashboard"))
  }

  @Test
  fun mainConversationsCannotBeDeleted() {
    assertTrue(canDeleteSession("agent:main:dashboard:a", "agent:main:main"))
    assertFalse(canDeleteSession("agent:main:main", "agent:main:main"))
    assertFalse(canDeleteSession("agent:study:main", "agent:main:main"))
    assertFalse(canDeleteSession("agent:main:home", "agent:main:home"))
    assertFalse(canDeleteSession("global", "agent:main:main"))
  }

  @Test
  fun titles() {
    val sessions = listOf(session("agent:main:a", name = "找比赛"))
    assertEquals("找比赛", sessionTitle("agent:main:a", "agent:main:main", sessions))
    assertEquals("Pinkie", sessionTitle("agent:main:main", "agent:main:main", sessions))
    assertEquals("新对话", sessionTitle("agent:main:dashboard:q", "agent:main:main", sessions))
  }

  @Test
  fun messagesWrittenByTheComputerAreNotShownAsTheUsersWords() {
    assertEquals("「QQ」有变化", automaticNote("【盯着】「QQ」有变化。下面是软件里的内容"))
    assertEquals("「发邮件」你同意了，只限这一次", automaticNote("[Wed 2026-12-23 13:41 PST] 【确认卡】「发邮件」用户同意了，只限这一次。先看一眼现场"))
    assertEquals("重启后接着做", automaticNote("【接着做】刚才电脑或碧琪重启了，这件事没有做完。"))
    assertEquals("你选了：视频，补充：快点", automaticNote("【回答碧琪的提问】先做哪个？\n我的选择：视频\n补充：快点"))
    assertEquals("每日早报", automaticNote("【每日早报】请汇总今天要关注的事项。"))
    assertEquals("每日晚报", automaticNote("【每日晚报】请总结今天完成了什么。"))
    assertNull(automaticNote("帮我看看【盯着】是什么意思"))
  }

  @Test
  fun whatTheComputerTellsItselfIsLeftOut() {
    fun shown(
      text: String,
      role: String = "user",
    ) = showsSomething(ChatMessage(id = "1", role = role, content = listOf(ChatMessageContent(text = text)), timestampMs = null))
    assertFalse(shown("[pinkie-watchdog] 【自动续接保护】上轮因临时上游连接中断，没有完整结束。"))
    assertFalse(shown("[Wed 2026-12-23 13:41 PST] [pinkie-session-wake] 有一份汇报"))
    assertFalse(shown("[System] restarted"))
    assertTrue(shown("帮我看看 [pinkie-watchdog] 是什么"))
    assertTrue(shown("【盯着】「QQ」有变化。"))
    assertTrue(shown("[pinkie-watchdog] 是内部标记", role = "assistant"))
  }

  @Test
  fun labels() {
    assertEquals("正在操作电脑", toolLabel(listOf(ChatPendingToolCall(toolCallId = "1", name = "computer", startedAtMs = 0))))
    assertEquals("正在写早晚报", toolLabel(listOf(ChatPendingToolCall(toolCallId = "1", name = "daily_briefing", startedAtMs = 0))))
    assertEquals("正在整理手机记忆", toolLabel(listOf(ChatPendingToolCall(toolCallId = "1", name = "clekk_memory", startedAtMs = 0))))
    assertEquals("正在干活", toolLabel(listOf(ChatPendingToolCall(toolCallId = "1", name = "whatever", startedAtMs = 0))))
    assertEquals(
      "正在操作电脑 · 流程 QQ未读",
      toolStatusLabel(
        listOf(
          ChatPendingToolCall(
            toolCallId = "2",
            name = "computer_flow",
            args =
              buildJsonObject {
                put("do", "run_flow")
                put("name", "QQ未读")
              },
            startedAtMs = 0,
          ),
        ),
      ),
    )
    assertEquals(
      "正在操作电脑 · 连做 2 步",
      toolStatusLabel(
        listOf(
          ChatPendingToolCall(
            toolCallId = "3",
            name = "computer",
            args =
              buildJsonObject {
                put("action", "run_steps")
                put(
                  "arguments",
                  buildJsonObject {
                    put("steps", JsonArray(listOf(JsonPrimitive("a"), JsonPrimitive("b"))))
                  },
                )
              },
            startedAtMs = 0,
          ),
        ),
      ),
    )
    assertEquals("你在操作", liveLabel(PinkieLiveState(control = PinkieLiveState.Control(mine = true), working = PinkieLiveState.Working())))
    assertEquals("Pinkie · 连做 4 步", liveLabel(PinkieLiveState(working = PinkieLiveState.Working(tool = "computer", step = "连做 4 步"))))
    assertEquals("Pinkie 在看网页", liveLabel(PinkieLiveState(working = PinkieLiveState.Working(tool = "app_browser"))))
    assertEquals("空闲", liveLabel(PinkieLiveState()))
  }

  @Test
  fun aTurnIsNamedByWhatTheUserSaid() {
    val asked = ChatMessage("u", "user", listOf(ChatMessageContent(text = "整理评分表\n第二行")), 100_000L)
    assertEquals("整理评分表", turnTitle(listOf(asked), since = 101_000L))
    assertEquals(null, turnTitle(listOf(asked), since = 400_000L))
  }

  @Test
  fun chatTimelineRowKeysStayUniqueWhenHistoryHasBlankOrDuplicateIdempotencyKeys() {
    val messages =
      listOf(
        ChatMessage("u1", "user", listOf(ChatMessageContent(text = "hi")), 1L, idempotencyKey = ""),
        ChatMessage("a1", "assistant", listOf(ChatMessageContent(text = "hello")), 2L),
        ChatMessage("u2", "user", listOf(ChatMessageContent(text = "again")), 3L, idempotencyKey = ""),
        ChatMessage("a2", "assistant", listOf(ChatMessageContent(text = "hello2")), 4L),
        ChatMessage("u3", "user", listOf(ChatMessageContent(text = "dup1")), 5L, idempotencyKey = "same-key"),
        ChatMessage("a3", "assistant", listOf(ChatMessageContent(text = "ans1")), 6L),
        ChatMessage("u4", "user", listOf(ChatMessageContent(text = "dup2")), 7L, idempotencyKey = "same-key"),
        ChatMessage("a4", "assistant", listOf(ChatMessageContent(text = "ans2")), 8L),
      )
    val timeline =
      buildChatTimeline(
        messages = messages,
        pendingRunCount = 1,
        pendingToolCalls = emptyList(),
        streamingAssistantText = "streaming",
      )
    val keys = chatTimelineRowKeys(timeline)
    assertEquals(timeline.items.size, keys.size)
    assertEquals(keys.size, keys.toSet().size)
  }

  @Test
  fun quietlySwallowsUnexpectedExceptionsWithoutCrashing() =
    runTest {
      quietly { throw SerializationException("bad payload") }
      quietly { throw SecurityException("restricted") }
    }
}
