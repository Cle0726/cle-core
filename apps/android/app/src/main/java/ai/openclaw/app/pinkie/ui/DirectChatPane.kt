package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.GatewayExecApprovalSummary
import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.DirectChatMessage
import ai.openclaw.app.pinkie.DirectChatState
import ai.openclaw.app.pinkie.DispatchedComputerTask
import ai.openclaw.app.pinkie.PaperEntry
import ai.openclaw.app.pinkie.PinkieCard
import ai.openclaw.app.pinkie.PinkieCards
import ai.openclaw.app.pinkie.PinkieWorkPlan
import ai.openclaw.app.pinkie.computerPaper
import ai.openclaw.app.pinkie.timetable.Timetable
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.animateContentSize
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imeNestedScroll
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.UUID

/** Primary phone conversation with instant local history plus live computer-task progress and cards. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DirectChatPane(
  app: NodeApp,
  draft: MutableState<String>,
  onTools: () -> Unit,
  state: DirectChatState,
  timetable: Timetable,
  behind: HazeState,
  notice: @Composable () -> Unit = {},
  cards: List<PinkieCard> = emptyList(),
  answers: PinkieCards = app.pinkieCards,
  approvals: List<GatewayExecApprovalSummary> = emptyList(),
  activePlan: PinkieWorkPlan? = null,
  computerConnected: Boolean = false,
  activeTask: DispatchedComputerTask? = null,
  computerStatus: String? = null,
  openedCard: String? = null,
  onOpenCard: (PinkieCard, GrowFrom) -> Unit = { _, _ -> },
  onResolveApproval: (String, String) -> Unit = { _, _ -> },
  onOpenScreen: () -> Unit = {},
  onStopComputerTask: () -> Unit = {},
  onSchedule: () -> Unit,
  onComputers: () -> Unit,
  schedule: @Composable () -> Unit,
) {
  var input by draft
  var attachNote by remember { mutableStateOf<String?>(null) }
  var floating by remember { mutableIntStateOf(0) }
  val flights = remember { SendFlights() }
  val touch = remember { RibbonDrag() }
  var reading by remember { mutableStateOf(false) }
  val shared by app.pinkieShare.pending.collectAsState()

  val readingFile by app.directChat.local.reading
    .collectAsState()
  LaunchedEffect(shared, readingFile) {
    val arrived = shared ?: return@LaunchedEffect
    if (arrived.external && arrived.files.isEmpty() && arrived.text.isNotBlank()) {
      if (readingFile == null && app.directChat.send(arrived.text, timetable, shared = true)) app.pinkieShare.consume(arrived)
      return@LaunchedEffect
    }
    app.pinkieShare.consume(arrived)
    if (arrived.text.isNotEmpty()) {
      input = if (input.isBlank()) arrived.text else "$input\n${arrived.text}"
    }
    if (arrived.files.isNotEmpty()) {
      attachNote = "发图片或文件给电脑处理，点右上角连上电脑即可。"
    }
  }

  val listState = rememberLazyListState()
  flights.AnchorSends(listState)
  val hasLive = state.sending || !state.streamingText.isNullOrBlank() || activeTask != null || readingFile != null
  val isEmpty = state.messages.isEmpty() && !hasLive
  val shownPlan = activePlan?.takeIf { it.items.isNotEmpty() && (activeTask != null || state.messages.lastOrNull()?.fromComputer == true) }
  val waitingCount = if (computerConnected) approvals.size + cards.size else 0
  // When a reverse list fits on screen its top edge is fixed. Animating reverse
  // offsets in that case moves old rows down as the composer shrinks, then back up.
  val needsRoom = android.animation.ValueAnimator.areAnimatorsEnabled() && (listState.canScrollForward || listState.canScrollBackward)
  TrackRibbon(listState, "direct-phone", isEmpty, touch) { reading = it }

  val haptics = LocalHapticFeedback.current
  // Only an ending that happens while the chat is open is felt, not the one already there.
  var felt by remember { mutableStateOf(state.lastEnding?.seq) }
  LaunchedEffect(state.lastEnding?.seq) {
    val ending = state.lastEnding ?: return@LaunchedEffect
    if (ending.seq == felt) return@LaunchedEffect
    felt = ending.seq
    if (ending.state == "error") haptics.performHapticFeedback(sendFailurePulse)
  }

  LaunchedEffect(state.messages.size, state.streamingText?.length, activeTask?.id, shownPlan, readingFile) {
    if (!reading && !isEmpty) {
      runCatching { listState.scrollToItem(0) }
    }
  }

  val sendPrompt: (String) -> Unit = { text ->
    val clean = text.trim()
    val id = UUID.randomUUID().toString()
    if (clean.isNotEmpty() && app.directChat.send(clean, timetable, id = id)) {
      if (input.trim() == clean) flights.launch(id) else haptics.performHapticFeedback(HapticFeedbackType.Confirm)
      reading = false
      input = ""
      attachNote = null
    }
  }

  Box(modifier = Modifier.fillMaxSize()) {
    HomePaper(modifier = Modifier.hazeSource(behind).deckPaper())
    // Keep the transcript between the real header and composer, including their insets.
    val bar = WindowInsets.statusBars.asPaddingValues().calculateTopPadding() + chatHeaderHeight(LocalUpdateHeight.current)
    var chip by remember { mutableIntStateOf(0) }
    Column(
      modifier =
        Modifier
          .onPage(HomeTab.CHAT)
          .fillMaxSize(),
      horizontalAlignment = Alignment.CenterHorizontally,
    ) {
      MistTray(activeDesk = false, expanded = false, wordy = !isEmpty, onFold = {}) {
        Box(modifier = Modifier.fillMaxSize()) {
          val bottomDp = with(LocalDensity.current) { floating.toDp() }
          val top = bar + with(LocalDensity.current) { chip.toDp() }
          LazyColumn(
            state = listState,
            reverseLayout = true,
            modifier =
              Modifier
                .fillMaxSize()
                .padding(top = top, bottom = bottomDp)
                .imeNestedScroll(),
            verticalArrangement = Arrangement.spacedBy(10.dp),
            contentPadding = PaddingValues(horizontal = 14.dp, vertical = Space.M),
          ) {
            if (readingFile != null) {
              item(key = "file-worker") {
                Row(Modifier.fillMaxWidth().letterPaper().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                  CircularProgressIndicator(Modifier.size(14.dp), color = stationeryRose(), strokeWidth = 2.dp)
                  Text("正在阅读", Modifier.weight(1f), color = LocalGlass.current.ink, fontFamily = songti)
                  TextButton(onClick = app.directChat.local::cancel) { Text("停止", color = LocalGlass.current.inkSoft) }
                }
              }
            }
            if (activeTask != null) {
              item(key = "computer-task:${activeTask.id}") {
                if (shownPlan != null) {
                  MobilePlanCard(shownPlan, running = true) {
                    ComputerTaskControls(computerStatus, onOpenScreen, onStopComputerTask)
                  }
                } else {
                  ComputerTaskProgressCard(activeTask, computerStatus, onOpenScreen, onStopComputerTask)
                }
              }
            }
            val broken = state.messages.lastOrNull { it.failed }?.id
            val lastComputerIndex = state.messages.lastIndex.takeIf { it >= 0 && state.messages[it].fromComputer }
            for (i in state.messages.indices.reversed()) {
              val msg = state.messages[i]
              if (msg.role == "assistant" && !msg.fromComputer && state.messages.getOrNull(i - 1)?.role == "user") continue
              val answer = state.messages.getOrNull(i + 1)?.takeIf { msg.role == "user" && it.role == "assistant" && !it.fromComputer }
              if (state.replyingTo == msg.id || answer != null) {
                item(key = "reply:${msg.id}") {
                  ReplySlot(answer?.text ?: state.streamingText, streaming = answer == null, flight = flights[msg.id])
                }
              }
              item(key = msg.id) {
                val flight = flights[msg.id]
                Box(if (needsRoom && flight == null) Modifier.animateItem(fadeInSpec = null, fadeOutSpec = null) else Modifier) {
                  DirectMessageRow(msg, flight, if (msg.id == broken) brokenDetail(state.error) else null, app.directChat::sendRevision) {
                    if (app.directChat.retry(msg.id, timetable)) haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                  }
                }
              }
              if (activeTask == null && shownPlan != null && i == lastComputerIndex) {
                item(key = "direct-plan-done") {
                  MobilePlanCard(shownPlan, running = false)
                }
              }
            }
          }
          TopFade(top, listState.canScrollForward, Modifier.align(Alignment.TopCenter))
          Box(Modifier.align(Alignment.TopCenter).padding(top = bar).onSizeChanged { chip = it.height }) { schedule() }
          if (isEmpty) {
            DirectEmptyStage(
              hasTimetable = timetable.courses.isNotEmpty(),
              computerConnected = computerConnected,
              onPrompt = sendPrompt,
              onSchedule = onSchedule,
              onComputers = if (computerConnected) onOpenScreen else onComputers,
              modifier = Modifier.align(Alignment.Center).padding(horizontal = 24.dp).padding(bottom = bottomDp),
            )
          }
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
          .padding(start = 14.dp, end = 14.dp, bottom = 10.dp),
      verticalArrangement = Arrangement.spacedBy(10.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
    ) {
      Arrival((waitingCount - 1).takeIf { it > 0 }, Modifier.onPage(HomeTab.CHAT)) { more ->
        Text("还有 $more 件等你", style = MaterialTheme.typography.labelMedium, color = LocalGlass.current.inkSoft)
      }
      val shownError = attachNote ?: state.error?.takeUnless { state.messages.any { it.failed } }
      Arrival(shownError?.takeIf { it.isNotBlank() }, Modifier.onPage(HomeTab.CHAT)) { ReturnedLetter(it) }
      if (computerConnected) {
        val command = approvals.firstOrNull()
        val waitingCard = command?.let { Waiting(it.id, command = it) } ?: cards.firstOrNull()?.let { Waiting(it.id, card = it) }
        Arrival(waitingCard, Modifier.onPage(HomeTab.CHAT), identity = Waiting::id) { shown ->
          val asked = shown.command
          val card = shown.card
          if (asked != null) {
            CommandCard(asked, behind) { onResolveApproval(asked.id, it) }
          } else if (card != null) {
            CardPreview(answers, card, behind, onOpen = { onOpenCard(card, it) }, opened = openedCard == card.id)
          }
        }
      }
      notice()
      RibbonDock(behind, "direct-phone", reading, touch, state.sending || readingFile != null || activeTask != null || waitingCount > 0, onSchedule) {
        DirectComposer(
          input = input,
          flights = flights,
          sending = state.sending,
          computerWorking = activeTask != null,
          behind = behind,
          onInput = {
            input = it
            if (attachNote != null) attachNote = null
          },
          onAttachTap = onTools,
          onSend = { sendPrompt(input) },
          onStop = app.directChat::stop,
        )
      }
    }
    FlightOverlay(flights)
  }
}

/** Why it broke off, when that says more than the letter's own line does. */
internal fun brokenDetail(error: String?): String? = error?.takeIf { it.isNotBlank() && it != "暂时没有收到回复，请重试。" && it != "模型暂时没有回答。" }

@Composable
private fun DirectMessageRow(
  message: DirectChatMessage,
  flight: Flight?,
  detail: String?,
  onRevise: (PaperEntry, String) -> String?,
  retry: () -> Unit,
) {
  val mine = message.role.equals("user", ignoreCase = true)
  if (mine) {
    Column(modifier = Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
      SelectionContainer { MyWords(message.text, flight) }
      if (message.failed) {
        // Room is held while the bubble is still in the air: the letter must not arrive before it.
        if (flight != null) {
          Box(Modifier.size(48.dp))
        } else {
          BrokenReply(detail = detail, onRetry = retry, modifier = Modifier.align(Alignment.Start).padding(top = Space.S))
        }
      }
    }
  } else {
    val paper = remember(message) { message.computerPaper() }
    if (paper == null) {
      ReplySlot(message.text, streaming = false, fromComputer = message.fromComputer)
    } else {
      ComputerPaperRow(PaperEntry(message.id, paper), onRevise)
    }
  }
}

@Composable
internal fun ComputerPaperRow(
  entry: PaperEntry,
  onRevise: (PaperEntry, String) -> String?,
  embedded: Boolean = false,
) {
  val paper = entry.paper
  val ink = LocalGlass.current
  val context = LocalContext.current
  val scope = rememberCoroutineScope()
  var expanded by remember(entry) { mutableStateOf(embedded) }
  var editing by remember(entry) { mutableStateOf(false) }
  var change by remember(entry) { mutableStateOf("") }
  var note by remember(paper) { mutableStateOf<String?>(null) }
  var saving by remember(paper) { mutableStateOf(false) }
  val save =
    rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/plain")) { uri ->
      if (uri == null) return@rememberLauncherForActivityResult
      saving = true
      scope.launch {
        try {
          withContext(Dispatchers.IO) {
            require(uri.scheme == "content")
            val stream = checkNotNull(context.contentResolver.openOutputStream(uri, "wt"))
            stream.use { it.write(paper.content.toByteArray(Charsets.UTF_8)) }
          }
          note = "已保存"
        } catch (cancelled: CancellationException) {
          throw cancelled
        } catch (_: Exception) {
          note = "保存失败，请重试"
        } finally {
          saving = false
        }
      }
    }
  Column(
    (if (embedded) Modifier else Modifier.letterPaper())
      .fillMaxWidth()
      .animateContentSize(Motion.travel())
      .padding(horizontal = 16.dp, vertical = 8.dp),
  ) {
    if (!embedded) {
      Row(Modifier.fillMaxWidth().clickable { expanded = !expanded }.padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(paper.name, fontFamily = songti, fontWeight = FontWeight.SemiBold, color = ink.ink, modifier = Modifier.weight(1f))
        Text("TXT", style = MaterialTheme.typography.labelSmall, color = ink.inkSoft)
        Icon(if (expanded) PocketGlyph.KeyboardArrowUp else PocketGlyph.KeyboardArrowDown, if (expanded) "收起正文" else "展开正文", tint = ink.inkSoft)
      }
    }
    if (expanded) {
      SelectionContainer { Text(paper.content.trimEnd(), fontFamily = songti, fontSize = 16.sp, lineHeight = 27.sp, color = ink.ink) }
      if (editing) {
        GlassField(change, {
          change = it
          note = null
        }, "想怎么改？", Modifier.fillMaxWidth().padding(top = 12.dp))
        Text("正文和要求 · 电脑与在线模型", style = MaterialTheme.typography.bodySmall, color = ink.inkSoft, modifier = Modifier.padding(top = 6.dp))
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
          TextButton(onClick = {
            editing = false
            note = null
          }) { Text("取消", color = ink.inkSoft) }
          TextButton(enabled = change.isNotBlank(), onClick = {
            note = onRevise(entry, change)
            if (note == null) {
              editing = false
              change = ""
            }
          }) { Text("发送给电脑", color = ink.primary) }
        }
      } else {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
          TextButton(enabled = !saving, onClick = {
            editing = true
            note = null
          }) { Text("改一版", color = ink.primary) }
          TextButton(enabled = !saving, onClick = {
            note = null
            try {
              save.launch(paper.name + ".txt")
            } catch (_: android.content.ActivityNotFoundException) {
              note = "无法选择位置"
            }
          }) { Text("保存副本", color = ink.primary) }
        }
      }
      note?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = ink.inkSoft) }
    } else {
      Text(paper.content.trimEnd(), modifier = Modifier.fillMaxWidth().clickable { expanded = true }.padding(bottom = 8.dp), fontFamily = songti, color = ink.inkSoft, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
  }
}

@Composable
private fun ComputerTaskProgressCard(
  task: DispatchedComputerTask,
  status: String?,
  onOpenScreen: () -> Unit,
  onStop: () -> Unit,
) {
  val colors = LocalGlass.current
  val accent = stationeryRose()
  Column(
    modifier =
      Modifier
        .fillMaxWidth()
        .letterPaper()
        .padding(horizontal = 14.dp, vertical = 12.dp),
    verticalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp, color = accent)
      Text(
        task.title,
        style = MaterialTheme.typography.bodyMedium,
        fontWeight = FontWeight.SemiBold,
        color = colors.ink,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier.weight(1f),
      )
    }
    ComputerTaskControls(status, onOpenScreen, onStop)
  }
}

@Composable
private fun ComputerTaskControls(
  status: String?,
  onOpenScreen: () -> Unit,
  onStop: () -> Unit,
) {
  val colors = LocalGlass.current
  val accent = stationeryRose()
  Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
    if (!status.isNullOrBlank()) {
      Text(status, style = MaterialTheme.typography.bodySmall, color = colors.inkSoft, maxLines = 2)
    }
    Row(Modifier.heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      Text(
        "看电脑",
        style = MaterialTheme.typography.labelMedium,
        fontWeight = FontWeight.SemiBold,
        color = accent,
        modifier =
          Modifier
            .clip(CircleShape)
            .background(accent.copy(alpha = 0.12f))
            .clickable(onClick = onOpenScreen)
            .padding(horizontal = 12.dp, vertical = 6.dp),
      )
      Text(
        "停止",
        style = MaterialTheme.typography.labelMedium,
        color = colors.inkSoft,
        modifier =
          Modifier
            .clip(CircleShape)
            .background(colors.inkSoft.copy(alpha = 0.08f))
            .clickable(onClick = onStop)
            .padding(horizontal = 12.dp, vertical = 6.dp),
      )
    }
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DirectEmptyStage(
  hasTimetable: Boolean,
  computerConnected: Boolean,
  onPrompt: (String) -> Unit,
  onSchedule: () -> Unit,
  onComputers: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val colors = LocalGlass.current
  Column(
    modifier = modifier.fillMaxWidth(),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.spacedBy(Space.XL),
  ) {
    Text(
      if (computerConnected) "直接和碧琪聊，电脑任务会自动派发" else "手机上直接聊，后台自动连电脑",
      fontFamily = songti,
      fontWeight = FontWeight.Bold,
      style = MaterialTheme.typography.titleLarge,
      color = colors.ink,
      textAlign = TextAlign.Center,
    )
    Column(
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.spacedBy(Space.M),
    ) {
      if (hasTimetable) {
        QuickChip("今天有什么课？") { onPrompt("今天和明天有什么课？") }
      } else {
        QuickChip("导入课表") { onSchedule() }
      }
      QuickChip("帮我理一下今天的待办") { onPrompt("帮我理一下今天的待办计划吧") }
      QuickChip(if (computerConnected) "看电脑屏幕" else "连接电脑") { onComputers() }
    }
  }
}

@Composable
private fun QuickChip(
  label: String,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  Text(
    label,
    style = MaterialTheme.typography.bodyMedium,
    fontWeight = FontWeight.Bold,
    color = colors.ink,
    modifier =
      Modifier
        .fillMaxWidth(0.76f)
        .stamp(sheetPaper())
        .clickable(onClick = onClick)
        .padding(horizontal = Space.L, vertical = Space.L),
    fontFamily = songti,
    textAlign = TextAlign.Center,
  )
}

@Composable
private fun DirectComposer(
  flights: SendFlights,
  input: String,
  sending: Boolean,
  computerWorking: Boolean,
  behind: HazeState,
  onInput: (String) -> Unit,
  onAttachTap: () -> Unit,
  onSend: () -> Unit,
  onStop: () -> Unit,
) {
  val plus = remember { MutableInteractionSource() }
  Row(
    modifier =
      Modifier
        .fillMaxWidth()
        .flightOrigin(flights)
        .glass(behind, Radii.card, Material.Hero)
        .border(1.5.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.26f), Radii.card)
        .padding(horizontal = 7.dp, vertical = 8.dp),
    verticalAlignment = Alignment.Bottom,
  ) {
    IconButton(
      onClick = onAttachTap,
      interactionSource = plus,
      modifier = Modifier.size(46.dp).jelly(plus, down = 0.82f),
    ) {
      Icon(PocketGlyph.Add, contentDescription = "添加文件和常用工具")
    }
    BasicTextField(
      value = input,
      onValueChange = onInput,
      onTextLayout = { flights.layout = it },
      maxLines = 6,
      textStyle = MaterialTheme.typography.bodyLarge.copy(color = LocalGlass.current.ink),
      cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
      modifier =
        Modifier
          .weight(1f)
          .keepHorizontal()
          .align(Alignment.CenterVertically)
          .padding(vertical = 10.dp)
          .holdSourceHeight(flights)
          .flightOrigin(flights, field = true),
      decorationBox = { field ->
        Box {
          if (input.isEmpty() && !flights.lifting) {
            val hint = if (computerWorking) "电脑在处理，可以继续聊…" else "和 Pinkie 聊聊…"
            Text(hint, style = MaterialTheme.typography.bodyLarge, color = LocalGlass.current.inkSoft)
          }
          field()
        }
      },
    )
    val stopping = sending && input.isBlank()
    val ready = input.isNotBlank()
    SendButton(stopping = stopping, sending = sending && !stopping, ready = ready, onSend = onSend, onStop = onStop)
  }
}
