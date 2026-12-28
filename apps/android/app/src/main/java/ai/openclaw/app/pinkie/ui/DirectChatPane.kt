package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.DirectChatMessage
import ai.openclaw.app.pinkie.DirectChatState
import ai.openclaw.app.pinkie.timetable.Timetable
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
import androidx.compose.foundation.layout.imeNestedScroll
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource

/** Standalone phone conversation that works with zero computer paired or online. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DirectChatPane(
  app: NodeApp,
  state: DirectChatState,
  timetable: Timetable,
  behind: HazeState,
  notice: @Composable () -> Unit = {},
  onSchedule: () -> Unit,
  onComputers: () -> Unit,
  schedule: @Composable () -> Unit,
) {
  var input by rememberSaveable { mutableStateOf("") }
  var attachNote by remember { mutableStateOf<String?>(null) }
  var floating by remember { mutableIntStateOf(0) }
  val touch = remember { RibbonDrag() }
  var reading by remember { mutableStateOf(false) }
  val shared by app.pinkieShare.pending.collectAsState()

  LaunchedEffect(shared, state.sending) {
    val arrived = shared ?: return@LaunchedEffect
    if (arrived.external && arrived.files.isEmpty() && arrived.text.isNotBlank()) {
      if (!state.sending && app.directChat.send(arrived.text, timetable, shared = true)) app.pinkieShare.consume(arrived)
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
  val hasLive = state.sending || !state.streamingText.isNullOrBlank()
  val isEmpty = state.messages.isEmpty() && !hasLive
  TrackRibbon(listState, "direct-phone", isEmpty, touch) { reading = it }

  val haptics = LocalHapticFeedback.current
  // Only an ending that happens while the chat is open is felt, not the one already there.
  var felt by remember { mutableStateOf(state.lastEnding?.seq) }
  LaunchedEffect(state.lastEnding?.seq) {
    val ending = state.lastEnding ?: return@LaunchedEffect
    if (ending.seq == felt) return@LaunchedEffect
    felt = ending.seq
    when (ending.state) {
      "final" -> haptics.performHapticFeedback(HapticFeedbackType.Confirm)
      "error" -> haptics.performHapticFeedback(HapticFeedbackType.Reject)
    }
  }

  LaunchedEffect(state.messages.size, state.streamingText?.length) {
    if (!reading && !isEmpty) {
      runCatching { listState.scrollToItem(0) }
    }
  }

  val sendPrompt: (String) -> Unit = { text ->
    val clean = text.trim()
    if (clean.isNotEmpty() && app.directChat.send(clean, timetable)) {
      input = ""
      attachNote = null
    }
  }

  Box(modifier = Modifier.fillMaxSize()) {
    HomePaper(modifier = Modifier.hazeSource(behind))
    // Use the same clear reading area as the connected conversation.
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
          val reversed = remember(state.messages) { state.messages.asReversed() }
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
            if (state.sending && state.streamingText.isNullOrBlank()) {
              item(key = "direct-thinking") {
                Working("正在落笔构思…", active = true)
              }
            }
            state.streamingText?.takeIf { it.isNotBlank() }?.let { liveText ->
              item(key = "direct-streaming") {
                PinkieText(liveText, streaming = true)
              }
            }
            items(reversed, key = { it.id }) { msg ->
              DirectMessageRow(msg)
            }
          }
          Box(Modifier.align(Alignment.TopCenter).padding(top = bar).onSizeChanged { chip = it.height }) { schedule() }
          if (isEmpty) {
            DirectEmptyStage(
              hasTimetable = timetable.courses.isNotEmpty(),
              onPrompt = sendPrompt,
              onSchedule = onSchedule,
              onComputers = onComputers,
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
      val shownError = attachNote ?: state.error
      Arrival(shownError?.takeIf { it.isNotBlank() }, Modifier.onPage(HomeTab.CHAT)) { ReturnedLetter(it) }
      notice()
      RibbonDock(behind, "direct-phone", reading, touch, state.sending, onSchedule) {
        DirectComposer(
          input = input,
          sending = state.sending,
          behind = behind,
          onInput = {
            input = it
            if (attachNote != null) attachNote = null
          },
          onAttachTap = { attachNote = "发图片或操作电脑文件需先点右上角连接电脑。" },
          onSend = { sendPrompt(input) },
          onStop = app.directChat::stop,
        )
      }
    }
  }
}

@Composable
private fun DirectMessageRow(message: DirectChatMessage) {
  val mine = message.role.equals("user", ignoreCase = true)
  if (mine) {
    Column(modifier = Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
      SelectionContainer { MyWords(message.text) }
    }
  } else {
    PinkieText(message.text, streaming = false)
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DirectEmptyStage(
  hasTimetable: Boolean,
  onPrompt: (String) -> Unit,
  onSchedule: () -> Unit,
  onComputers: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val colors = LocalGlass.current
  Column(
    modifier = modifier.fillMaxWidth(),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.spacedBy(14.dp),
  ) {
    Text(
      "手机上直接聊",
      fontFamily = songti,
      style = MaterialTheme.typography.titleLarge,
      color = colors.ink,
      textAlign = TextAlign.Center,
    )
    Column(
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      if (hasTimetable) {
        QuickChip("今天有什么课？") { onPrompt("今天和明天有什么课？") }
      } else {
        QuickChip("导入课表") { onSchedule() }
      }
      QuickChip("帮我理一下今天的待办") { onPrompt("帮我理一下今天的待办计划吧") }
      QuickChip("连接电脑") { onComputers() }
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
    style = MaterialTheme.typography.bodySmall,
    color = colors.ink,
    modifier =
      Modifier
        .fillMaxWidth(0.82f)
        .stamp(sheetPaper())
        .clickable(onClick = onClick)
        .padding(horizontal = Space.L, vertical = Space.L),
    fontFamily = songti,
    textAlign = TextAlign.Center,
  )
}

@Composable
private fun DirectComposer(
  input: String,
  sending: Boolean,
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
      Icon(PocketGlyph.Add, contentDescription = "加图片或文件")
    }
    BasicTextField(
      value = input,
      onValueChange = onInput,
      maxLines = 6,
      textStyle = MaterialTheme.typography.bodyLarge.copy(color = LocalGlass.current.ink),
      cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
      modifier = Modifier.weight(1f).align(Alignment.CenterVertically).padding(vertical = 10.dp),
      decorationBox = { field ->
        Box {
          if (input.isEmpty()) Text("和碧琪聊聊…", style = MaterialTheme.typography.bodyLarge, color = LocalGlass.current.inkSoft)
          field()
        }
      },
    )
    val stopping = sending && input.isBlank()
    val ready = !sending && input.isNotBlank()
    SendButton(stopping = stopping, sending = sending && !stopping, ready = ready, onSend = onSend, onStop = onStop)
  }
}
