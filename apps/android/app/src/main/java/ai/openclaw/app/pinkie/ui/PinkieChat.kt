package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.GatewayExecApprovalSummary
import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.chat.ChatMessage
import ai.openclaw.app.chat.ChatOutboxItem
import ai.openclaw.app.chat.ChatOutboxStatus
import ai.openclaw.app.chat.ChatPendingToolCall
import ai.openclaw.app.pinkie.MemoryLoadState
import ai.openclaw.app.pinkie.PhonePost
import ai.openclaw.app.pinkie.PinkieCard
import ai.openclaw.app.pinkie.PinkieCards
import ai.openclaw.app.pinkie.captionOf
import ai.openclaw.app.pinkie.loadPickedFiles
import ai.openclaw.app.pinkie.mergePhonePosts
import ai.openclaw.app.pinkie.sentFiles
import ai.openclaw.app.ui.chat.ChatMarkdown
import ai.openclaw.app.ui.chat.ChatTimelineItem
import ai.openclaw.app.ui.chat.buildChatTimeline
import ai.openclaw.app.ui.chat.chatTimelineItemKey
import ai.openclaw.app.ui.chat.outboxItemsForSession
import ai.openclaw.app.ui.chat.rememberBase64ImageState
import ai.openclaw.app.ui.chat.rememberChatReaderScrollController
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.VisibilityThreshold
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imeNestedScroll
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.InputChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewModelScope
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/** The one thing waiting for a yes: a command or a card. */
private data class Waiting(
  val id: String,
  val command: GatewayExecApprovalSummary? = null,
  val card: PinkieCard? = null,
)

/** The conversation fills the page; bar and composer float over it. */
@Composable
internal fun ChatPane(
  viewModel: MainViewModel,
  cards: List<PinkieCard>,
  answers: PinkieCards,
  behind: HazeState,
  onOpenCard: (PinkieCard, GrowFrom) -> Unit,
  /** The card whose sheet is open. */
  openedCard: String?,
  /** A line right above the composer, for things the user should know before writing. */
  notice: @Composable () -> Unit = {},
  ongoing: Boolean,
  controlLabel: String?,
  onChats: () -> Unit,
  onSchedule: () -> Unit,
  activeDesk: Boolean,
  expanded: Boolean,
  onFold: (Boolean) -> Unit,
  schedule: @Composable () -> Unit,
  desk: @Composable () -> Unit,
) {
  val sessionKey by viewModel.chatSessionKey.collectAsState()
  val mainKey by viewModel.mainSessionKey.collectAsState()
  val approvals by viewModel.execApprovals.collectAsState()
  val error by viewModel.chatError.collectAsState()
  val draft = (LocalContext.current.applicationContext as NodeApp).pinkieDraft
  val gateway by viewModel.activeGatewayStableId.collectAsState()
  val flights = remember(sessionKey, gateway) { SendFlights() }
  val posts = draft.posts.visible(sessionKey, gateway)
  val haptic = LocalHapticFeedback.current
  val deliver: (PhonePost) -> Unit = { post ->
    viewModel.viewModelScope.launch {
      if (!draft.posts.deliver(post, viewModel::sendChatKeeping)) {
        flights.update(post.userKey, FlightEvent.Fail)
        haptic.performHapticFeedback(sendFailurePulse)
      }
    }
  }
  val touch = remember(sessionKey) { RibbonDrag() }
  var reading by remember(sessionKey) { mutableStateOf(false) }
  var floating by remember { mutableStateOf(0) }
  LaunchedEffect(Unit) {
    viewModel.refreshChatSessions(limit = 100)
  }
  Box(modifier = Modifier.fillMaxSize()) {
    HomePaper(modifier = Modifier.hazeSource(behind).deckPaper())
    // The conversation runs up under the top bar and fades there; with the computer on top it starts below it.
    val bar = WindowInsets.statusBars.asPaddingValues().calculateTopPadding() + 68.dp
    val under by animateDpAsState(if (activeDesk) bar else 0.dp, Motion.travel(Dp.VisibilityThreshold), label = "under the bar")
    var chip by remember { mutableStateOf(0) }
    val wordy =
      viewModel.chatMessages
        .collectAsState()
        .value
        .isNotEmpty()
    Column(
      modifier =
        Modifier
          .onPage(HomeTab.CHAT)
          .fillMaxSize()
          // The spring swings a little past zero when the computer leaves; a negative padding crashes the app.
          .padding(top = under.coerceAtLeast(0.dp))
          .riseIn(true),
      horizontalAlignment = Alignment.CenterHorizontally,
    ) {
      AnimatedVisibility(
        visible = activeDesk,
        enter = expandVertically(expandFrom = Alignment.Top) + fadeIn(tween(160)),
        exit = shrinkVertically(shrinkTowards = Alignment.Top) + fadeOut(tween(110)),
      ) {
        Box(Modifier.keepHorizontal()) { desk() }
      }
      MistTray(activeDesk, expanded, wordy, onFold) {
        val top = if (activeDesk) 0.dp else bar
        val shown = !activeDesk || expanded
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
          Messages(
            flights = flights,
            posts = posts,
            retry = { post ->
              draft.posts.retry(post)?.let {
                haptic.performHapticFeedback(HapticFeedbackType.Confirm)
                deliver(it)
              }
            },
            viewModel = viewModel,
            controlLabel = controlLabel,
            sessionKey = sessionKey,
            mainKey = mainKey,
            top = top + if (shown) with(LocalDensity.current) { chip.toDp() } else 0.dp,
            clear = if (activeDesk) 0.dp else bar - 44.dp,
            bottom = with(LocalDensity.current) { floating.toDp() },
            onChats = onChats,
            touch = touch,
            onReading = { reading = it },
          )
          if (shown) Box(Modifier.padding(top = top).onSizeChanged { chip = it.height }) { schedule() }
        }
      }
    }
    Column(
      modifier =
        Modifier
          .align(Alignment.BottomCenter)
          .fillMaxWidth()
          .onSizeChanged { floating = it.height }
          .navigationBarsPadding()
          .imePadding()
          .padding(start = 14.dp, end = 14.dp, bottom = 10.dp)
          .riseIn(true),
      verticalArrangement = Arrangement.spacedBy(10.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
    ) {
      // Lines that come and go sit above the card, so its buttons stay where they are.
      val waiting = approvals.size + cards.size
      Arrival((waiting - 1).takeIf { it > 0 }, Modifier.onPage(HomeTab.CHAT)) { more ->
        Text("还有 $more 件等你", style = MaterialTheme.typography.labelMedium, color = LocalGlass.current.inkSoft)
      }
      // Words that did not go are still in the composer: say so.
      val unsent = draft.notice?.takeIf { draft.text.isNotEmpty() || draft.files.isNotEmpty() }
      val problem = draft.refusal ?: unsent ?: "这条没有完成，请重试。".takeIf { !error.isNullOrBlank() && posts.none { it.failed } }
      Arrival(problem, Modifier.onPage(HomeTab.CHAT)) { Problem(it) }
      val command = approvals.firstOrNull()
      val waitingCard = command?.let { Waiting(it.id, command = it) } ?: cards.firstOrNull()?.let { Waiting(it.id, card = it) }
      Arrival(waitingCard, Modifier.onPage(HomeTab.CHAT), identity = Waiting::id) { shown ->
        val asked = shown.command
        val card = shown.card
        if (asked != null) {
          CommandCard(asked, behind) { viewModel.resolveExecApproval(asked.id, it) }
        } else if (card != null) {
          CardPreview(answers, card, behind, onOpen = { onOpenCard(card, it) }, opened = openedCard == card.id)
        }
      }
      notice()
      RibbonDock(behind, sessionKey, reading, touch, ongoing || waiting > 0, onSchedule) {
        // One thing leads the page: the composer, until something waits for a yes.
        Composer(viewModel, behind, leads = waiting == 0, flights = flights, deliver = deliver)
      }
    }
    FlightOverlay(flights)
  }
}

/** A new line comes up from below. */
@Composable
private fun Modifier.riseIn(fresh: Boolean): Modifier {
  val left = remember { Animatable(if (fresh) 1f else 0f) }
  LaunchedEffect(Unit) { left.animateTo(0f, spring(dampingRatio = 0.78f, stiffness = 320f)) }
  return graphicsLayer {
    translationY = left.value * 36.dp.toPx()
    alpha = (1f - left.value).coerceIn(0f, 1f)
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Messages(
  flights: SendFlights,
  posts: List<PhonePost>,
  retry: (PhonePost) -> Unit,
  controlLabel: String?,
  viewModel: MainViewModel,
  sessionKey: String,
  mainKey: String,
  /** Where the newest screenful may start: below whatever floats at the top. */
  top: Dp,
  /** Nothing of a line is left above this. */
  clear: Dp,
  bottom: Dp,
  onChats: () -> Unit,
  touch: RibbonDrag,
  onReading: (Boolean) -> Unit,
) {
  val messages by viewModel.chatMessages.collectAsState()
  val loading by viewModel.chatHistoryLoading.collectAsState()
  val running by viewModel.pendingRunCount.collectAsState()
  val tools by viewModel.chatPendingToolCalls.collectAsState()
  val streaming by viewModel.chatStreamingAssistantText.collectAsState()
  val outbox by viewModel.chatOutboxItems.collectAsState()
  val draft = (LocalContext.current.applicationContext as NodeApp).pinkieDraft
  LaunchedEffect(posts, messages) { draft.posts.reconcile(posts, viewModel.chatMessages.value) }
  val gateway by viewModel.activeGatewayStableId.collectAsState()
  val previews = draft.posts.previews(sessionKey, gateway)
  val rows = remember(messages, posts, previews) { mergePhonePosts(messages, posts, previews).filter(::showsSomething) }
  val visible = rememberReplyRows(flights, rows, streaming, running)
  val waiting = rememberWaiting(flights, visible.messages.lastOrNull(), posts, running)
  val displayedRuns = if (waiting) maxOf(1, running) else running
  val timeline =
    remember(visible, displayedRuns, tools, outbox, sessionKey, mainKey) {
      val built = buildChatTimeline(visible.messages, displayedRuns, tools, visible.stream, outboxItemsForSession(outbox, sessionKey, mainKey))
      // There is one reply slot, including while tools or the first words take over.
      val items = built.items.filterNot { it == ChatTimelineItem.Thinking && (visible.stream != null || tools.isNotEmpty()) }
      built.copy(items = items, readAnchorIndex = built.latestContentIndex)
    }
  val haptic = LocalHapticFeedback.current
  val reader = rememberChatReaderScrollController(sessionKey = sessionKey, timeline = timeline, historyLoading = loading)
  flights.AnchorSends(reader.listState)
  // When a reverse list fits on screen its top edge is fixed. Animating reverse
  // offsets in that case moves old rows down as the composer shrinks, then back up.
  // Photo rows already release space with the flight. A second placement spring
  // makes older messages trail the photo, then reverse when the composer folds.
  val needsRoom = !flights.sharing && android.animation.ValueAnimator.areAnimatorsEnabled() && (reader.listState.canScrollForward || reader.listState.canScrollBackward)
  TrackRibbon(reader.listState, sessionKey, timeline.items.isEmpty(), touch, onReading)
  val newest = timeline.items.firstOrNull()
  val prompt =
    timeline.items
      .filterIsInstance<ChatTimelineItem.Message>()
      .firstOrNull { it.message.role == "user" }
      ?.message
  val responseKey = if (newest is ChatTimelineItem.StreamingAssistant || newest == ChatTimelineItem.Thinking) "reply:${prompt?.idempotencyKey ?: prompt?.id}" else null
  val fade = if (clear > 0.dp) 60.dp else 36.dp
  Box(modifier = Modifier.fillMaxSize()) {
    LazyColumn(
      state = reader.listState,
      reverseLayout = true,
      // Swiping down on the conversation takes the keyboard with it.
      modifier =
        Modifier
          .fillMaxSize()
          .fadeEdges(clear, fade, bottom)
          .imeNestedScroll(),
      verticalArrangement = Arrangement.spacedBy(10.dp),
      contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = top + 12.dp, bottom = bottom + 12.dp),
    ) {
      itemsIndexed(timeline.items, key = { index, item ->
        when {
          item is ChatTimelineItem.StreamingAssistant || item == ChatTimelineItem.Thinking -> {
            responseKey ?: chatTimelineItemKey(item)
          }

          item is ChatTimelineItem.Message && item.message.role == "assistant" -> {
            val user = (timeline.items.getOrNull(index + 1) as? ChatTimelineItem.Message)?.message
            if (user?.role == "user" && (responseKey == null || user.id != timeline.latestUserMessageId)) {
              "reply:${user.idempotencyKey ?: user.id}"
            } else {
              chatTimelineItemKey(item)
            }
          }

          item is ChatTimelineItem.Message && item.message.role == "user" && item.message.idempotencyKey != null -> {
            "user:${item.message.idempotencyKey}"
          }

          else -> {
            chatTimelineItemKey(item)
          }
        }
      }) { index, item ->
        val moved = (item as? ChatTimelineItem.Message)?.message?.idempotencyKey
        val flight = flights[moved]
        Box(if (needsRoom && flight == null) Modifier.animateItem(fadeInSpec = null, fadeOutSpec = null) else Modifier) {
          val final =
            (item as? ChatTimelineItem.Message)?.message?.takeIf {
              index == 0 && it.role == "assistant" && it.content.all { part -> part.type == "text" }
            }
          if (item == ChatTimelineItem.Thinking || item is ChatTimelineItem.StreamingAssistant || final != null) {
            val text =
              (item as? ChatTimelineItem.StreamingAssistant)?.text ?: final
                ?.content
                ?.mapNotNull { it.text }
                ?.joinToString("\n")
                ?.trim()
            ReplySlot(text, controlLabel ?: "正在落笔构思…", active = controlLabel == null, streaming = final == null, flight = flights[prompt?.idempotencyKey])
          } else {
            when (item) {
              is ChatTimelineItem.Message -> {
                val post = posts.firstOrNull { it.userKey == moved && it.failed }
                MessageRow(item.message, flight, post?.let { { retry(it) } })
              }

              is ChatTimelineItem.PendingTools -> {
                Working(toolStatusLabel(item.toolCalls, controlLabel), active = true)
              }

              is ChatTimelineItem.OutboxCommand -> {
                OutboxRow(item.item, onRetry = { viewModel.retryChatOutboxCommand(item.item.id) }, onDelete = { viewModel.deleteChatOutboxCommand(item.item.id) })
              }
            }
          }
        }
      }
    }
    if (timeline.items.isEmpty()) {
      if (loading) {
        ChatLoadingStage(
          title = "正在读取对话…",
          detail = "正在从电脑同步历史消息",
          modifier = Modifier.align(Alignment.Center).padding(horizontal = 20.dp, vertical = 16.dp).padding(bottom = bottom),
        )
      } else {
        Box(Modifier.fillMaxSize().padding(bottom = bottom), contentAlignment = Alignment.Center) {
          androidx.compose.material3.TextButton(onClick = onChats) {
            Icon(PocketGlyph.Forum, null, Modifier.size(19.dp))
            Text("查看历史会话", modifier = Modifier.padding(start = 8.dp))
          }
        }
      }
    }
    // A short conversation has nowhere to jump to.
    val showJump = reader.showJumpToLatest && reader.listState.canScrollBackward
    val jumpLabel =
      when {
        running > 0 && tools.isNotEmpty() -> "${controlForTool(tools.last().name, controlLabel) ?: toolLabel(tools)} · 回到最新"
        running > 0 -> "正在回复 · 回到最新"
        else -> "回到最新"
      }
    AnimatedVisibility(
      visible = showJump,
      enter = fadeIn(tween(180)) + scaleIn(initialScale = 0.88f) + slideInVertically { it / 2 },
      exit = fadeOut(tween(150)) + scaleOut(targetScale = 0.9f) + slideOutVertically { it / 2 },
      modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = bottom + 10.dp),
    ) {
      val jumpPress = remember { MutableInteractionSource() }
      Surface(
        onClick = {
          haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
          reader.jumpToLatest()
        },
        interactionSource = jumpPress,
        shape = CircleShape,
        color = LocalGlass.current.glassFallback,
        modifier = Modifier.jelly(jumpPress, down = 0.92f).lift(CircleShape),
      ) {
        Row(
          modifier = Modifier.padding(horizontal = 14.dp, vertical = 9.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(7.dp),
        ) {
          if (running > 0) Box(Modifier.size(7.dp).clip(CircleShape).background(LocalGlass.current.ok))
          Text(jumpLabel, style = MaterialTheme.typography.labelLarge, color = LocalGlass.current.ink)
          Icon(PocketGlyph.ArrowDownward, contentDescription = "回到最新", modifier = Modifier.size(16.dp), tint = LocalGlass.current.ink)
        }
      }
    }
  }
}

// What the computer tells itself in the user's name, as listed in super-pinkie's session-titles.mjs.
private val internalStarts =
  listOf(
    "[pinkie-",
    "[System]",
    "【自动续接保护】",
    "【压缩续工恢复】",
    "【全局交付真实性门禁】",
    "【档位控制器】",
    "Your previous turn was interrupted by a gateway restart",
    "A background task completed.",
    "Continue the OpenClaw runtime event",
    "Before accepting the previous final answer, apply this revision request",
    "[Internal task completion event]",
    "Pre-compaction memory flush",
    "Read HEARTBEAT.md if it exists",
    "<<<BEGIN_OPENCLAW_INTERNAL_CONTEXT>>>",
    "\u2063",
  )

private val sentAt = Regex("^\\[\\w{3} \\d{4}-[^\\]]{6,34}]\\s*")

internal fun isInternal(text: String): Boolean {
  val said = text.trimStart().replace(sentAt, "")
  return internalStarts.any { said.startsWith(it) }
}

/** Tool calls, their results and the computer's notes to itself have nothing to show here; left in the list, each would still take up space. */
internal fun showsSomething(message: ChatMessage): Boolean {
  if (message.role.equals("user", ignoreCase = true) && message.content.any { it.type == "text" && isInternal(it.text.orEmpty()) }) return false
  return sentFiles(message).isNotEmpty() || message.content.any { (it.type == "text" && !it.text.isNullOrBlank()) || (it.type == "image" && it.base64 != null) }
}

private val automatic = Regex("^(?:\\[[^\\]]{6,40}]\\s*)?【(盯着|确认卡|卡片回复|接着做|每日早报|每日晚报)】([^\\n]*)")

// The answer to a question goes out in the computer's own wording; only the choice is worth reading.
private val answered = Regex("^(?:\\[[^\\]]{6,40}]\\s*)?【回答(?:碧琪的)?提问】[^\\n]*\\n([\\s\\S]+)")

/** Messages the computer itself wrote into the chat, e.g. "a watched window changed". */
internal fun automaticNote(text: String): String? {
  answered.find(text)?.let { found ->
    return found.groupValues[1]
      .trim()
      .replace("我的选择：", "你选了：")
      .replace("我的想法：", "你回答：")
      .replace("\n", "，")
      .take(80)
  }
  val (kind, rest) = automatic.find(text)?.destructured ?: return null
  return when (kind) {
    "接着做" -> {
      "重启后接着做"
    }

    "每日早报", "每日晚报" -> {
      kind
    }

    else -> {
      rest
        .substringBefore("。")
        .trim()
        .replace("用户", "你")
        .take(40)
    }
  }
}

@Composable
private fun MessageRow(
  message: ChatMessage,
  flight: Flight?,
  retry: (() -> Unit)?,
) {
  val texts = message.content.filter { it.type == "text" }.mapNotNull { it.text }
  val files = sentFiles(message)
  val text = captionOf(attachmentCaption(texts.joinToString("\n").trim(), files), files)
  val pictures = message.content.filter { it.type == "image" }.mapNotNull { it.base64 }
  val mine = message.role.equals("user", ignoreCase = true)
  val note = if (mine) automaticNote(text) else null
  when {
    note != null -> {
      Text(note, style = MaterialTheme.typography.labelMedium, color = LocalGlass.current.inkSoft, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
    }

    mine -> {
      Column(modifier = Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        val attached = pictures.isNotEmpty() || files.isNotEmpty()
        val images = pictures.map { rememberBase64ImageState(it) }
        // A file or caption alone is not the landing rect of a row with a decoding photo.
        if (flight == null || images.all { it.image != null || it.failed }) {
          val photoFlight = flight?.takeIf { attached }
          Column(Modifier.makeRoom(photoFlight).flightTarget(photoFlight), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            images.forEach { state -> state.image?.let { Picture(it) } }
            files.forEach { SentFile(it) }
            if (text.isNotEmpty() && !(attached && text == "See attached.")) SelectionContainer { MyWords(text, flight?.takeUnless { attached }) }
          }
        }
        if (retry != null) RetrySend(flight, retry)
      }
    }

    else -> {
      Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        pictures.forEach { data -> rememberBase64ImageState(data).image?.let { Picture(it) } }
        if (text.isNotEmpty()) PinkieText(text, streaming = false)
      }
    }
  }
}

@Composable
private fun SentFile(name: String) {
  val colors = LocalGlass.current
  Row(
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(6.dp),
    modifier =
      Modifier
        .widthIn(max = 300.dp)
        .lift(Radii.cell, Lift.Pressed)
        .clip(Radii.cell)
        .background(colors.bubble)
        .padding(horizontal = 14.dp, vertical = 10.dp),
  ) {
    Icon(PocketGlyph.AttachFile, contentDescription = "文件", tint = colors.inkSoft, modifier = Modifier.size(18.dp))
    Text(name, style = MaterialTheme.typography.bodyMedium, color = colors.ink)
  }
}

@Composable
internal fun MyWords(
  text: String,
  flight: Flight? = null,
) {
  val colors = LocalGlass.current
  val shape = Radii.cell
  Text(
    text,
    color = colors.ink,
    style = MaterialTheme.typography.bodyLarge,
    modifier =
      Modifier
        .widthIn(max = 300.dp)
        .then(if (flight == null) Modifier.clip(shape).background(colors.cell, shape).background(colors.picked, shape) else Modifier.flightTarget(flight))
        .padding(horizontal = 16.dp, vertical = 11.dp),
  )
}

@Composable
internal fun PinkieText(
  text: String,
  streaming: Boolean,
) {
  val colors = LocalGlass.current
  Box {
    Box(
      modifier =
        Modifier
          .then(if (ownsHorizontal(text)) Modifier.keepHorizontal() else Modifier)
          .widthIn(max = 390.dp)
          .padding(horizontal = 6.dp, vertical = 7.dp),
    ) {
      if (streaming) {
        ChatMarkdown(text = text, textColor = colors.ink, isStreaming = true)
      } else {
        SelectionContainer { ChatMarkdown(text = text, textColor = colors.ink) }
      }
    }
    if (streaming) Mascot(Mood.Pointer, 22.dp, Modifier.align(Alignment.BottomEnd).offset(x = 12.dp, y = 10.dp))
  }
}

@Composable
private fun Picture(image: ImageBitmap) {
  Image(bitmap = image, contentDescription = "图片", modifier = Modifier.keepHorizontal().heightIn(max = 260.dp).clip(Radii.cell))
}

@Composable
internal fun ChatLoadingStage(
  title: String,
  detail: String = "",
  modifier: Modifier = Modifier,
) {
  val colors = LocalGlass.current
  val pulse = rememberInfiniteTransition(label = "folio-load")
  val alpha by
    pulse.animateFloat(
      initialValue = 0.34f,
      targetValue = 0.78f,
      animationSpec = infiniteRepeatable(tween(950), RepeatMode.Reverse),
      label = "shimmer",
    )
  Column(
    modifier =
      modifier
        .fillMaxWidth()
        .lift(Radii.card)
        .clip(Radii.card)
        .background(colors.float)
        .padding(18.dp),
    verticalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      Box(Modifier.size(8.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primary.copy(alpha = alpha)))
      Text(title, style = MaterialTheme.typography.titleSmall, color = colors.ink)
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
      Box(
        Modifier
          .align(Alignment.End)
          .fillMaxWidth(0.56f)
          .height(26.dp)
          .clip(CircleShape)
          .background(colors.picked.copy(alpha = alpha)),
      )
      Box(
        Modifier
          .fillMaxWidth(0.84f)
          .height(14.dp)
          .clip(CircleShape)
          .background(colors.fill.copy(alpha = alpha)),
      )
      Box(
        Modifier
          .fillMaxWidth(0.62f)
          .height(14.dp)
          .clip(CircleShape)
          .background(colors.fill.copy(alpha = alpha * 0.85f)),
      )
    }
    if (detail.isNotBlank()) {
      Text(detail, style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
    }
  }
}

@Composable
internal fun Working(
  label: String,
  active: Boolean = false,
) {
  val colors = LocalGlass.current
  val pulse = rememberInfiniteTransition(label = "work-dot")
  val dotAlpha by
    pulse.animateFloat(
      initialValue = 0.4f,
      targetValue = 1f,
      animationSpec = infiniteRepeatable(tween(720), RepeatMode.Reverse),
      label = "dot",
    )
  Row(
    modifier =
      Modifier
        .lift(CircleShape, Lift.Pressed)
        .clip(CircleShape)
        .background(colors.float)
        .padding(horizontal = 12.dp, vertical = 7.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    if (active) {
      Box(Modifier.size(7.dp).clip(CircleShape).background(colors.ok.copy(alpha = dotAlpha)))
    }
    Text(label, style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
  }
}

internal fun toolLabel(calls: List<ChatPendingToolCall>): String =
  when (calls.lastOrNull()?.name) {
    "computer", "computer_flow" -> "正在操作电脑"
    "app_browser", "browser", "web_fetch" -> "正在看网页"
    "pinkie_search", "web_search" -> "正在搜索"
    "exec", "process", "bash" -> "正在运行命令"
    "read", "code_search" -> "正在查看文件"
    "memory_search", "memory_get" -> "正在回忆"
    "write", "edit", "apply_patch", "code_edit" -> "正在改文件"
    "clekk_memory" -> "正在整理手机记忆"
    "image_generate", "imagegen" -> "正在画图"
    "phone_card" -> "正在写确认卡"
    "daily_briefing" -> "正在写早晚报"
    "school_timetable" -> "正在看课表"
    else -> "正在干活"
  }

private fun controlForTool(
  name: String,
  label: String?,
): String? = if (name == "computer" || name == "computer_flow" || name == "app_browser" || name == "browser") label else null

internal fun memoryAction(tool: ChatPendingToolCall?): String? = if (tool?.name == "clekk_memory") (tool.args?.get("action") as? JsonPrimitive)?.content?.trim() else null

internal fun toolStatusLabel(
  calls: List<ChatPendingToolCall>,
  controlLabel: String? = null,
): String {
  val call = calls.lastOrNull() ?: return "正在想"
  controlForTool(call.name, controlLabel)?.let { return it }
  if (memoryAction(call) in listOf("search", "list")) return "正在回忆"
  val base = toolLabel(calls)
  val args = call.args ?: return base
  val detail = toolDetail(call.name, args)
  return if (detail.isNullOrBlank()) base else "$base · $detail"
}

private fun toolDetail(
  name: String,
  args: JsonObject,
): String? {
  fun str(
    obj: JsonObject,
    key: String,
  ): String? {
    val raw = (obj[key] as? JsonPrimitive)?.contentOrNull?.trim()
    return raw?.takeIf { it.isNotEmpty() }?.take(20)
  }

  return when (name) {
    "computer_flow" -> {
      val op = str(args, "do") ?: "run"
      val flow = str(args, "name")
      val steps = args["steps"] as? JsonArray
      when {
        op == "run_flow" && flow != null -> "流程 $flow"
        op == "save_flow" && flow != null -> "保存流程 $flow"
        op == "flows" -> "查找已存流程"
        steps != null && steps.size > 1 -> "连做 ${steps.size} 步"
        else -> null
      }
    }

    "computer" -> {
      val action = str(args, "action")
      val nested = args["arguments"] as? JsonObject
      val steps = nested?.get("steps") as? JsonArray
      val appName = nested?.let { str(it, "name") }
      when {
        str(args, "outputFile") != null && action in listOf("run_steps", "hotkey", "press_key", "click") -> "保存并核对文件"
        action == "run_steps" && steps != null && steps.isNotEmpty() -> "连做 ${steps.size} 步"
        action == "launch_app" && appName != null -> "打开 $appName"
        action == "get_window_state" || action == "get_desktop_state" -> "识别画面"
        action == "verify_state" -> "核验结果"
        else -> null
      }
    }

    "app_browser" -> {
      when (str(args, "action")) {
        "open", "navigate" -> "打开网页"
        "click" -> "点击网页"
        "type", "fill" -> "填写内容"
        "snapshot", "read", "screenshot" -> "读取页面"
        else -> null
      }
    }

    "clekk_memory" -> {
      when (str(args, "action")) {
        "remember" -> "保存"
        "forget" -> "删除"
        "search", "list" -> "查询"
        else -> null
      }
    }

    else -> {
      null
    }
  }
}

@Composable
private fun OutboxRow(
  item: ChatOutboxItem,
  onRetry: () -> Unit,
  onDelete: () -> Unit,
) {
  Column(modifier = Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
    MyWords(item.text)
    if (item.status == ChatOutboxStatus.Failed) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Text("没有发出去", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
        TextButton(onClick = onRetry) { Text("重发") }
        TextButton(onClick = onDelete) { Text("删除") }
      }
    } else {
      Text("连上电脑后发送", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
  }
}

@Composable
private fun Composer(
  viewModel: MainViewModel,
  behind: HazeState,
  leads: Boolean,
  flights: SendFlights,
  deliver: (PhonePost) -> Unit,
) {
  val running by viewModel.pendingRunCount.collectAsState()
  val scope = rememberCoroutineScope()
  val app = LocalContext.current.applicationContext as NodeApp
  val draft = app.pinkieDraft
  val input = draft.text
  val attachments = draft.files
  val resolver = app.contentResolver
  val sessionKey by viewModel.chatSessionKey.collectAsState()
  val messages by viewModel.chatMessages.collectAsState()
  LaunchedEffect(messages) { draft.confirm(messages) }
  // Android may end the app while it is in the background; the words come back with the page.
  var kept by rememberSaveable { mutableStateOf("") }
  LaunchedEffect(Unit) {
    if (draft.text.isEmpty()) draft.text = kept
    snapshotFlow { draft.text }.collect { kept = it }
  }
  val shared by app.pinkieShare.pending.collectAsState()
  // A draft that arrived from outside (a suggestion, another app) lights the field for a moment.
  var lit by remember { mutableStateOf(false) }
  LaunchedEffect(lit) {
    if (lit) {
      delay(700)
      lit = false
    }
  }
  val glow by animateColorAsState(if (lit) MaterialTheme.colorScheme.primary else Color.Transparent, tween(250), label = "glow")
  LaunchedEffect(shared) {
    val arrived = shared ?: return@LaunchedEffect
    val loaded = withContext(Dispatchers.IO) { loadPickedFiles(resolver, arrived.files) }
    // Taking the draft changes this effect's key and cancels it, so nothing may suspend after this line.
    app.pinkieShare.consume(arrived)
    lit = true
    if (arrived.text.isNotEmpty()) {
      draft.text = if (draft.text.isBlank()) arrived.text else "${draft.text}\n${arrived.text}"
    }
    draft.add(loaded)
  }
  val routing by app.pinkieMemory.routing.collectAsState()
  val isolated = phoneChat(sessionKey)
  val available = !isolated || routing == MemoryLoadState.READY
  var preparingFiles by remember { mutableStateOf(false) }
  val pick =
    rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
      // Nothing picked: nothing changes.
      if (uris.isNotEmpty()) {
        scope.launch {
          preparingFiles = true
          try {
            draft.add(withContext(Dispatchers.IO) { loadPickedFiles(resolver, uris) })
          } finally {
            preparingFiles = false
          }
        }
      }
    }
  val gateway by viewModel.activeGatewayStableId.collectAsState()
  val posts = draft.posts.visible(sessionKey, gateway)
  val sending = posts.any { it.outcome == null }
  val send: () -> Unit = {
    val last = mergePhonePosts(messages, posts).lastOrNull()
    draft.posts.take(draft, sessionKey, gateway, last?.idempotencyKey ?: last?.id)?.let {
      flights.launch(it.userKey, attachments = it.files.isNotEmpty())
      deliver(it)
    }
  }
  Column(
    modifier =
      Modifier
        .flightOrigin(flights)
        .fillMaxWidth()
        .glass(behind, Radii.card, if (leads) Material.Hero else Material.Card)
        .then(if (leads) Modifier.border(1.5.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.26f), Radii.card) else Modifier)
        .border(2.dp, glow, Radii.card)
        .padding(horizontal = 7.dp, vertical = 8.dp),
  ) {
    if (!available) {
      val label =
        when (routing) {
          MemoryLoadState.UNSUPPORTED -> "请升级电脑端，或从顶部切换到电脑主对话"
          MemoryLoadState.FAILED -> "无法确认手机记忆 · 轻点重试"
          MemoryLoadState.IDLE -> "正在等待电脑连接…"
          else -> "正在确认手机记忆…"
        }
      Text(
        label,
        modifier =
          Modifier
            .clickable(enabled = routing == MemoryLoadState.FAILED) { scope.launch { app.pinkieMemory.checkRouting() } }
            .padding(horizontal = 12.dp, vertical = 6.dp),
        style = MaterialTheme.typography.labelMedium,
        color = LocalGlass.current.inkSoft,
      )
    }
    AnimatedVisibility(visible = preparingFiles) {
      Row(
        modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(7.dp),
      ) {
        CircularProgressIndicator(modifier = Modifier.size(12.dp), strokeWidth = 1.6.dp)
        Text(
          "正在准备附件…",
          style = MaterialTheme.typography.labelMedium,
          color = LocalGlass.current.inkSoft,
        )
      }
    }
    val retained = flights.atRest?.let { source -> posts.firstOrNull { it.userKey == source.id }?.files }
    val chips = attachments.map { it.fileName }.ifEmpty { retained.orEmpty().map { it.fileName.orEmpty() } }
    if (chips.isNotEmpty()) {
      Row(modifier = Modifier.padding(horizontal = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        chips.take(3).forEachIndexed { index, name ->
          InputChip(
            selected = false,
            onClick = { attachments.getOrNull(index)?.let(draft::remove) },
            shape = CircleShape,
            label = { Text(name.takeLast(10), maxLines = 1) },
            trailingIcon = { Icon(PocketGlyph.Close, contentDescription = "移除", modifier = Modifier.size(16.dp)) },
          )
        }
        if (chips.size > 3) Text("+${chips.size - 3}", modifier = Modifier.align(Alignment.CenterVertically))
      }
    }
    Row(verticalAlignment = Alignment.Bottom) {
      val plus = remember { MutableInteractionSource() }
      var choosing by remember { mutableStateOf(false) }
      Box {
        IconButton(enabled = !preparingFiles, onClick = { choosing = true }, interactionSource = plus, modifier = Modifier.size(50.dp).jelly(plus, down = 0.82f)) { Icon(PocketGlyph.Add, contentDescription = "加图片或文件") }
        DropdownMenu(expanded = choosing, onDismissRequest = { choosing = false }, shape = Radii.cell, containerColor = LocalGlass.current.base) {
          for ((label, kind) in listOf("图片" to "image/*", "文件" to "*/*")) {
            DropdownMenuItem(
              text = { Text(label) },
              onClick = {
                choosing = false
                pick.launch(kind)
              },
            )
          }
        }
      }
      BasicTextField(
        value = input,
        onValueChange = draft::type,
        onTextLayout = { flights.layout = it },
        maxLines = 6,
        textStyle = MaterialTheme.typography.bodyLarge.copy(color = LocalGlass.current.ink),
        cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
        modifier =
          Modifier
            .weight(1f)
            .keepHorizontal()
            .align(Alignment.CenterVertically)
            .padding(vertical = 12.dp)
            .holdSourceHeight(flights)
            .flightOrigin(flights, field = true),
        decorationBox = { field ->
          Box {
            if (input.isEmpty() && !flights.lifting) Text("让 Pinkie 做点什么", style = MaterialTheme.typography.bodyLarge, color = LocalGlass.current.inkSoft)
            field()
          }
        },
      )
      val stopping = (running > 0 || sending) && input.isBlank() && attachments.isEmpty()
      val ready = available && !preparingFiles && (input.isNotBlank() || attachments.isNotEmpty())
      SendButton(stopping = stopping, sending = sending, ready = ready, onSend = send, onStop = viewModel::abortChat)
    }
  }
}

private object QuietPress : HapticFeedback {
  override fun performHapticFeedback(hapticFeedbackType: HapticFeedbackType) = Unit
}

/** Pops when there is something to send, pokes on send, turns into a ringed stop while working. */
@Composable
internal fun SendButton(
  stopping: Boolean,
  sending: Boolean,
  ready: Boolean,
  onSend: () -> Unit,
  onStop: () -> Unit,
) {
  val source = remember { MutableInteractionSource() }
  val colors = LocalGlass.current
  val accent = MaterialTheme.colorScheme.primary
  // Waiting for words it is still recognisably the main key, only unlit.
  val unlit = lerp(colors.cell, accent, 0.16f)
  val lit = stopping || ready || sending
  val poke = rememberPoke(onSend)
  val pop = remember { Animatable(1f) }
  LaunchedEffect(ready) {
    if (ready && android.animation.ValueAnimator.areAnimatorsEnabled()) {
      pop.snapTo(0.7f)
      pop.animateTo(1f, spring(dampingRatio = 0.4f, stiffness = 500f))
    } else {
      pop.animateTo(1f, Motion.travel(0.001f))
    }
  }
  // rememberPoke owns the single send click. Keep the keycap's depth without a second tick.
  CompositionLocalProvider(LocalHapticFeedback provides QuietPress) {
    Box(contentAlignment = Alignment.Center) {
      FilledIconButton(
        onClick = { if (stopping) onStop() else poke.click() },
        enabled = stopping || ready,
        interactionSource = source,
        colors =
          IconButtonDefaults.filledIconButtonColors(
            containerColor = colors.primary,
            contentColor = colors.onPrimary,
            disabledContainerColor = if (sending) colors.primary else unlit,
            disabledContentColor = if (sending) colors.onPrimary else accent,
          ),
        modifier =
          poke.modifier
            .size(48.dp)
            .graphicsLayer {
              scaleX = pop.value
              scaleY = pop.value
            }.jelly(source, down = 0.95f)
            .keycap(source, CircleShape, edge = if (lit) lerp(colors.primary, Color.Black, 0.36f) else paleEdge(), depth = 3.dp),
      ) {
        SendGlyph(stopping)
      }
      // Only drawn, so touches go to the button underneath.
      if (stopping || sending) CircularProgressIndicator(modifier = Modifier.size(48.dp), strokeWidth = 2.5.dp, color = MaterialTheme.colorScheme.primary)
    }
  }
}
