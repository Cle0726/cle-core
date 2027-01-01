package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.chat.ChatMessage
import ai.openclaw.app.chat.ChatMessageContent
import ai.openclaw.app.pinkie.DesktopProfile
import ai.openclaw.app.pinkie.PinkieDevice
import ai.openclaw.app.pinkie.PocketFile
import ai.openclaw.app.pinkie.PocketShelf
import ai.openclaw.app.pinkie.update.UpdateStep
import ai.openclaw.app.ui.chat.buildChatTimeline
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LetterPagesTest {
  @Test
  fun guideKeepsSkipClearOfTheBalloonsOnShortScreens() {
    assertEquals(90.dp, guideSkipInset(360.dp, 580.dp))
    assertEquals(0.dp, guideSkipInset(360.dp, 734.dp))
    assertEquals(0.dp, guideSkipInset(390.dp, 780.dp))
  }

  @Test
  fun bothStreamingAndFinishedAnswersStayAboveTheComposer() {
    val prompt = ChatMessage("q", "user", listOf(ChatMessageContent(text = "问题")), 1L)
    val answer = ChatMessage("a", "assistant", listOf(ChatMessageContent(text = "回答")), 2L)
    val live = buildChatTimeline(listOf(prompt), 1, emptyList(), "回")
    val final = buildChatTimeline(listOf(prompt, answer), 0, emptyList(), null)
    assertTrue(live.items.first().isPinkieReply())
    assertTrue(final.items.first().isPinkieReply())
    assertFalse(final.items.last().isPinkieReply())
    assertFalse(buildChatTimeline(listOf(prompt), 1, emptyList(), null).items.first().isPinkieReply())
    assertEquals(0, live.withVisibleReply().readAnchorIndex)
    assertEquals(0, final.withVisibleReply().readAnchorIndex)
    assertEquals(1, final.readAnchorIndex)
  }

  @Test
  fun clearingTheStreamBeforeHistoryArrivesNeverDropsOrDuplicatesTheBubble() {
    val prompt = ChatMessage("q", "user", listOf(ChatMessageContent(text = "问题")), 1L)
    val answer = ChatMessage("a", "assistant", listOf(ChatMessageContent(text = "正式回复")), 2L)
    val live = buildChatTimeline(listOf(prompt), 0, emptyList(), "已显示的文字").withVisibleReply()
    val waiting = buildChatTimeline(listOf(prompt), 0, emptyList(), null)
    val thinking = buildChatTimeline(listOf(prompt), 1, emptyList(), null)
    val final = buildChatTimeline(listOf(prompt, answer), 0, emptyList(), null).withVisibleReply()
    val next = buildChatTimeline(listOf(prompt.copy(id = "q2", timestampMs = 3L)), 0, emptyList(), null)
    assertEquals(live, waiting.duringReplyHandoff(live))
    assertEquals(live, thinking.duringReplyHandoff(live))
    assertEquals(final, final.duringReplyHandoff(live))
    assertEquals(next, next.duringReplyHandoff(live))
    assertEquals(waiting, waiting.duringReplyHandoff(null))
  }

  @Test
  fun documentAndPhotoFitBesideTheCollapsedDockAt360dp() {
    assertEquals(60.dp to 162.dp, attachmentWidths(262.dp))
    for (width in 248..360) {
      val (photo, tag) = attachmentWidths(width.dp)
      assertTrue(photo + tag + Space.S * 4 + Space.XS * 2 <= width.dp)
    }
    assertEquals(60.dp to 148.dp, attachmentWidths(180.dp))
    assertEquals(76.dp to 178.dp, attachmentWidths(420.dp))
  }

  @Test
  fun aLongTagKeepsTheFileExtensionAndDoesNotSplitAnEmoji() {
    assertEquals("清单.pdf", attachmentLabel("清单.pdf"))
    assertEquals("12345🎈…\nxyz.txt", attachmentLabel("12345🎈_long_name_xyz.txt"))
  }

  @Test
  fun replyLeavesAMarginOnPhonesAndStopsGrowingOnTablets() {
    assertEquals(295.2f, bubbleWidthFor(360.dp).value, 0.1f)
    assertEquals(319.8f, bubbleWidthFor(390.dp).value, 0.1f)
    assertEquals(520.dp, bubbleWidthFor(1024.dp))
  }

  @Test
  fun disconnectedDeskRestoresOnlyTheLastReadingForThisComputerAndConversation() {
    val history = DeskHistory()
    val shelf = PocketShelf(emptyList(), emptyList())
    val at = java.util.Date(45000L)
    history.store("main", shelf, at)
    assertEquals(DeskHistory.Reading("main", shelf, at), history.read("main"))
    assertEquals(null, history.read("other"))
    assertEquals(null, DeskHistory().read("main"))
    history.store("other", shelf, at)
    assertEquals(null, history.read("main"))
  }

  @Test
  fun taskTimesLeaveRoomForTheTitleAcrossLocalMidnight() {
    val zone = java.time.ZoneId.of("Asia/Shanghai")
    val today = java.time.LocalDate.of(2026, 12, 28)
    val midnight = today.atStartOfDay(zone).toInstant().toEpochMilli()
    assertEquals("00:00", taskTime(midnight, zone, today))
    assertEquals("昨天 23:59", taskTime(midnight - 1, zone, today))
    assertEquals("12 月 26 日", taskTime(midnight - 86400001, zone, today))
  }

  @Test
  fun aWaitingDecisionTakesPriorityOverTheFinishedToolCall() {
    assertEquals("提交作品", deskCardTitle(1, "提交作品", "已完成"))
    assertEquals("有 2 项待处理", deskCardTitle(2, " ", "已完成"))
    assertEquals("正在整理", deskCardTitle(0, null, "正在整理"))
  }

  @Test
  fun cachedAndOnlineRowsLeaveTheFinalStateToTheSummary() {
    assertEquals("对话", deskTaskName("对话 · 已结束"))
    assertEquals("已结束", stepSummary(0, 0, false))
    assertEquals("整理 · 记录", deskTaskName("整理 · 记录"))
    assertEquals("任务", deskTaskName(" "))
  }

  @Test
  fun workOnlyMentionsFailuresWhenNeeded() {
    assertEquals("已经做了 3 步", stepSummary(3, 0, true))
    assertEquals("有 1 步没成", stepSummary(3, 1, false))
    assertEquals("3 步做完", stepSummary(3, 0, false))
  }

  @Test
  fun onlyReadyImagesAreDownloadedForPrints() {
    val file = PocketFile("id", "a.PNG", "image", "run", "sha", 1, 1024, true)
    assertTrue(file.canPreviewImage())
    assertFalse(file.copy(ready = false).canPreviewImage())
    assertFalse(file.copy(title = "a.png.pdf").canPreviewImage())
  }

  @Test
  fun planUsesRealModelDifferences() {
    assertEquals("多了 B", modelHighlight(listOf("A", "B"), listOf("A")))
    assertEquals("多了 B、C", modelHighlight(listOf("免费档全部", "B", "C"), listOf("A")))
    assertEquals("暂无模型", modelHighlight(emptyList(), emptyList()))
    assertEquals("A", modelHighlight(listOf("A"), emptyList()))
  }

  @Test
  fun onlyTheReplyToADailyPromptMayAppearInAnEnvelope() {
    val history =
      """
      {"messages":[
        {"role":"user","content":"【每日早报】"},
        {"role":"assistant","content":[{"type":"text","text":"带书"}]},
        {"role":"user","content":"【每日晚报】"},
        {"role":"user","content":"普通聊天"},
        {"role":"assistant","content":"别的回复"}
      ]}
      """.trimIndent()
    assertEquals(DailyLetter("早报", "带书", null), letterFromHistory(history))
    assertEquals(null, letterFromHistory("""{"messages":[]}"""))
    val quoted = """{"messages":[{"role":"user","content":"参考 [示例] 【每日早报】"},{"role":"assistant","content":"普通回答"}]}"""
    assertEquals(null, letterFromHistory(quoted))
  }

  @Test
  fun deliveryTimesUsePaddedLocalHoursAndRejectIncompleteOrInvalidValues() {
    assertEquals("08:05", deliveryClock("8", "5"))
    assertEquals("23:59", deliveryClock("23", "59"))
    assertEquals(null, deliveryClock("", "30"))
    assertEquals(null, deliveryClock("24", "00"))
    assertEquals(null, deliveryClock("12", "60"))
  }

  @Test
  fun exactLinkedComputerWinsOverSimilarIdsAndRecentAttempts() {
    val first = PinkieDevice("a", "A", "desktop", online = true)
    val linked = first.copy(id = "ba")
    assertEquals(linked, computerOrder(listOf(first, linked), "ba", "a").first())
  }

  @Test
  fun profileRequiresAChangeAndAValidName() {
    val original = DesktopProfile("A", "", "auto", "rev")
    assertFalse(canSaveProfile(original, original))
    assertFalse(canSaveProfile(original.copy(displayName = " "), original))
    assertFalse(canSaveProfile(original.copy(displayName = "字".repeat(41)), original))
    assertFalse(canSaveProfile(original.copy(callName = "称".repeat(25)), original))
    assertFalse(canSaveProfile(original.copy(bio = "简".repeat(121)), original))
    assertTrue(canSaveProfile(original.copy(style = "short"), original))
    assertTrue(canSaveProfile(original.copy(callName = "小琪", accent = "#2f4bb0"), original))
  }

  @Test
  fun bothConversationsClearTheActualHeightOfAnUpdateReminder() {
    assertEquals(80.dp, chatHeaderHeight(0.dp))
    assertEquals(136.dp, chatHeaderHeight(70.dp))
    assertEquals(172.dp, chatHeaderHeight(106.dp))
  }

  @Test
  fun updateReminderUsesFullDisplacementEvenWhenOnlyTheReleaseMoves() {
    assertTrue(dismissUpdate(-120f, 0f))
    assertTrue(dismissUpdate(-36f, 0f))
    assertTrue(dismissUpdate(-12f, -1100f))
    assertFalse(dismissUpdate(-12f, 0f))
    assertFalse(dismissUpdate(0f, -1100f))
  }

  @Test
  fun parcelTiesAtCompletionAndOpensForInstallation() {
    assertEquals(0.5f, wrapFraction(UpdateStep.Downloading(50), 100))
    assertEquals(1f, wrapFraction(UpdateStep.Ready, 100))
    assertEquals(0f, wrapFraction(UpdateStep.Installing, 100))
  }

  @Test
  fun confirmationCardWaitsForLayoutAndRetracesItsOpeningWhenPulled() {
    assertEquals(1f, cardPreviewAlpha(cardGrowth(0f, 0f)))
    assertEquals(0f, cardPreviewAlpha(cardGrowth(1f, 0f)))
    assertEquals(1f, cardPreviewAlpha(cardGrowth(1f, 1.2f)))
    assertEquals(cardGrowth(0.25f, 0f), cardGrowth(1f, 0.75f))
    for (frame in 0..100) {
      val progress = frame / 100f
      assertTrue(cardPreviewAlpha(progress) + cardPaperAlpha(progress) >= 0.999f)
    }
  }

  @Test
  fun longDecisionsUseTheFullButton() {
    assertTrue(fitsSeal("确认"))
    assertFalse(fitsSeal("知道了"))
    assertFalse(fitsSeal("允许一次"))
  }
}
