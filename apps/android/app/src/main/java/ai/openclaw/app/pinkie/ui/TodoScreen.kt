package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.pinkie.PinkieException
import ai.openclaw.app.pinkie.PinkieTodos
import ai.openclaw.app.pinkie.Todo
import ai.openclaw.app.pinkie.TodoList
import ai.openclaw.app.pinkie.groupTodos
import ai.openclaw.app.pinkie.todoRowWhen
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

private const val REFRESH_MS = 30_000L
private const val UNDO_MS = 6_000L

private enum class Load { FIRST, READY, FAILED, OLD_COMPUTER }

/** What the editor was opened on: an existing one or a new one, and what it grew from. */
private data class Editing(
  val item: Todo?,
  val from: GrowFrom,
)

private data class Undo(
  val words: String,
  val receipt: String,
)

/**
 * To-dos. The next thing is the page's one large card; the rest follow by when they are due.
 * [focus] is the one a reminder was about.
 */
@Composable
internal fun TodoScreen(
  todos: PinkieTodos,
  connected: Boolean,
  focus: String,
  onComputers: () -> Unit,
  onClose: () -> Unit,
  pull: SheetPull,
) {
  val behind = rememberHazeState()
  val scope = rememberCoroutineScope()
  val haptics = LocalHapticFeedback.current
  val action = rememberAction()
  var list by remember(todos) { mutableStateOf(TodoList()) }
  var load by remember(todos) { mutableStateOf(Load.FIRST) }
  var editing by remember { mutableStateOf<Editing?>(null) }
  var undo by remember { mutableStateOf<Undo?>(null) }
  var showDone by remember { mutableStateOf(false) }

  suspend fun refresh() {
    try {
      list = todos.list()
      load = Load.READY
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      val old = e is PinkieException && "unknown method" in e.message.orEmpty().lowercase()
      // What was already read stays on screen.
      load =
        when {
          old -> Load.OLD_COMPUTER
          load == Load.READY -> Load.READY
          else -> Load.FAILED
        }
    }
  }

  LaunchedEffect(todos, connected) {
    while (connected) {
      refresh()
      delay(REFRESH_MS)
    }
  }
  LaunchedEffect(undo) {
    if (undo != null) {
      delay(UNDO_MS)
      undo = null
    }
  }

  fun change(
    item: Todo,
    name: String,
    words: String,
  ) = action.run {
    val receipt = todos.act(item.id, name).receipt
    haptics.performHapticFeedback(HapticFeedbackType.Confirm)
    if (receipt.isNotEmpty()) undo = Undo(words, receipt)
    refresh()
  }

  val lead = list.items.firstOrNull { it.id == focus } ?: list.items.firstOrNull()
  val rest = list.items.filter { it.id != lead?.id }
  val usable = connected && !action.busy

  Box(Modifier.fillMaxSize()) {
    HomePaper(Modifier.hazeSource(behind))
    Column(Modifier.fillMaxSize().statusBarsPadding()) {
      // The bar is also the handle: pulled down, the page goes back to where it came from.
      Row(
        Modifier
          .fillMaxWidth()
          .draggable(rememberDraggableState { pull.drag(it) }, Orientation.Vertical, onDragStopped = { pull.settle(it) })
          .padding(horizontal = Space.L, vertical = Space.S),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        RoundButton(PocketGlyph.KeyboardArrowLeft, "返回", behind, onClick = onClose)
        PageTitle("待办", "To-do", Modifier.weight(1f).padding(horizontal = Space.M))
      }
      LazyColumn(
        modifier = Modifier.fillMaxSize().nestedScroll(pull),
        contentPadding = PaddingValues(start = Space.L, end = Space.L, top = Space.S, bottom = 120.dp),
        verticalArrangement = Arrangement.spacedBy(Space.M),
      ) {
        if (!connected) {
          item(key = "offline") { Notice(behind, "电脑未连接", "连接电脑", onComputers) }
        }
        when {
          load == Load.OLD_COMPUTER -> item(key = "old") { Notice(behind, "电脑端版本太旧，升级后可用", null) {} }
          load == Load.FAILED && connected -> item(key = "failed") { Notice(behind, "没读到待办", "重试") { scope.launch { refresh() } } }
          load == Load.FIRST && connected -> item(key = "first") { PageSkeleton() }
          load == Load.READY -> {
            if (lead == null) {
              item(key = "empty") { Empty(usable) { from -> editing = Editing(null, from) } }
            } else {
              item(key = "lead") {
                Lead(
                  behind = behind,
                  item = lead,
                  enabled = usable,
                  onDone = { change(lead, "done", "做完了") },
                  onEdit = { from -> editing = Editing(lead, from) },
                )
              }
            }
            for ((label, rows) in groupTodos(rest, LocalDate.now())) {
              item(key = "head $label") {
                RuleHead(label, if (label == "过期了") MaterialTheme.colorScheme.error else LocalGlass.current.ink)
              }
              item(key = "rows $label") {
                // One sheet for the group. Today and tomorrow are already named above it, so a row
                // there only says the hour, and nothing when there is none.
                Column(Modifier.animateItem().glass(behind, Radii.paper, Material.Card).animateContentSize()) {
                  rows.forEachIndexed { index, row ->
                    key(row.id) {
                      if (index > 0) StitchLine(Modifier.padding(horizontal = Space.L))
                      TodoRow(row, usable, label != "今天" && label != "明天", onCheck = { change(row, "done", "做完了") }) { from ->
                        editing = Editing(row, from)
                      }
                    }
                  }
                }
              }
            }
            if (list.done.isNotEmpty()) {
              item(key = "done") { DoneHead(list.done.size, showDone) { showDone = !showDone } }
              if (showDone) {
                item(key = "done rows") {
                  Column(Modifier.animateItem().glass(behind, Radii.paper, Material.Veil)) {
                    list.done.forEachIndexed { index, row ->
                      key(row.id) {
                        if (index > 0) StitchLine(Modifier.padding(horizontal = Space.L))
                        TodoRow(row, usable, true, onCheck = { change(row, "reopen", "放回去了") }) { from -> editing = Editing(row, from) }
                      }
                    }
                  }
                }
              }
            }
          }
        }
        if (action.problem != null) item(key = "problem") { Problem(action.problem, Modifier.fillMaxWidth()) }
      }
    }
    Column(
      Modifier.align(Alignment.BottomEnd).navigationBarsPadding().padding(Space.L),
      horizontalAlignment = Alignment.End,
      verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
      AnimatedVisibility(undo != null, enter = slideInVertically { it } + fadeIn(), exit = slideOutVertically { it } + fadeOut()) {
        var shown by remember { mutableStateOf(undo) }
        if (undo != null) shown = undo
        UndoBar(behind, shown?.words.orEmpty(), usable) {
          val taken = undo ?: return@UndoBar
          undo = null
          action.run {
            todos.undo(taken.receipt)
            refresh()
          }
        }
      }
      if (load == Load.READY && lead != null) AddKey(usable) { from -> editing = Editing(null, from) }
    }
    Presence(editing) { open ->
      CompositionLocalProvider(LocalGrowFrom provides open.from) {
        TodoEditor(
          todos = todos,
          behind = behind,
          item = open.item,
          onSaved = { words, receipt ->
            if (words != null && receipt.isNotEmpty()) undo = Undo(words, receipt)
            scope.launch { refresh() }
          },
          onClose = { editing = null },
        )
      }
    }
  }
}

/** Remembers where on the screen something is, so that what it opens can grow out of it. */
private class Place {
  var rect = Rect.Zero

  fun from(radius: Float) = GrowFrom(rect, radius)

  val modifier: Modifier = Modifier.onGloballyPositioned { rect = it.boundsInWindow() }
}

@Composable
private fun Lead(
  behind: HazeState,
  item: Todo,
  enabled: Boolean,
  onDone: () -> Unit,
  onEdit: (GrowFrom) -> Unit,
) {
  val colors = LocalGlass.current
  val place = remember { Place() }
  val corner = with(LocalDensity.current) { Radii.PAPER.toPx() }
  val tone = if (item.overdue) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary
  val day = item.due.takeIf { it > 0 }?.let { Instant.ofEpochMilli(it).atZone(ZoneId.systemDefault()) }
  // The seal hangs over the lower edge of the letter; the room under it is for that.
  Box(Modifier.fillMaxWidth().padding(bottom = Space.XL)) {
    Column(
      Modifier
        .fillMaxWidth()
        .then(place.modifier)
        .glass(behind, Radii.paper, Material.Hero)
        .airmail()
        .clickable(onClickLabel = "修改") { onEdit(place.from(corner)) }
        .padding(start = 20.dp, end = 20.dp, top = Space.XL, bottom = 40.dp),
      verticalArrangement = Arrangement.spacedBy(Space.S),
    ) {
      Text(if (item.overdue) "过期了" else "下一件", fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 14.sp, letterSpacing = 3.sp, color = tone)
      // The thing itself is the lead; its day is a note under it.
      Text(
        item.title,
        Modifier.padding(end = if (day != null) 76.dp else 0.dp),
        fontFamily = songti,
        fontWeight = FontWeight.Bold,
        fontSize = 26.sp,
        lineHeight = 34.sp,
        color = colors.ink,
        maxLines = 3,
        overflow = TextOverflow.Ellipsis,
      )
      if (item.note.isNotBlank()) Text(item.note, style = MaterialTheme.typography.bodyMedium, color = colors.inkSoft, maxLines = 2, overflow = TextOverflow.Ellipsis)
      Text(item.whenText.ifEmpty { "没定时间" }, style = MaterialTheme.typography.labelLarge, color = if (item.overdue) tone else colors.inkSoft)
      StitchLine(Modifier.padding(top = Space.XS))
    }
    if (day != null) {
      Postmark("${day.monthValue}·${day.dayOfMonth}", "截止", Modifier.align(Alignment.TopEnd).padding(top = Space.L))
    }
    SealButton("完成", "做完了", enabled, Modifier.align(Alignment.BottomEnd).offset(x = (-14).dp, y = 22.dp), onDone)
  }
}

@Composable
private fun TodoRow(
  item: Todo,
  enabled: Boolean,
  showDay: Boolean,
  onCheck: () -> Unit,
  onOpen: (GrowFrom) -> Unit,
) {
  val colors = LocalGlass.current
  val place = remember { Place() }
  val press = remember { MutableInteractionSource() }
  val corner = with(LocalDensity.current) { Radii.PAPER.toPx() }
  val done = item.doneAt > 0
  val words = todoRowWhen(item.whenText, showDay)
  Row(
    Modifier
      .fillMaxWidth()
      .then(place.modifier)
      .jelly(press, down = 0.975f)
      .clickable(press, null, onClickLabel = "修改", enabled = !done) { onOpen(place.from(corner)) }
      .heightIn(min = 60.dp)
      .padding(horizontal = Space.M, vertical = Space.S),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Space.M),
  ) {
    CheckKey(done, enabled, if (done) "放回去 ${item.title}" else "做完 ${item.title}", onCheck)
    Text(
      item.title,
      Modifier.weight(1f),
      style = MaterialTheme.typography.bodyLarge,
      color = if (done) colors.inkSoft else colors.ink,
      textDecoration = if (done) TextDecoration.LineThrough else null,
      maxLines = 2,
      overflow = TextOverflow.Ellipsis,
    )
    if (!done && words.isNotEmpty()) {
      Text(words, style = MaterialTheme.typography.labelLarge, color = if (item.overdue) MaterialTheme.colorScheme.error else colors.inkSoft, maxLines = 1)
    }
  }
}

/** The finished ones are folded away behind this; the arrow says it opens. */
@Composable
private fun DoneHead(
  count: Int,
  open: Boolean,
  onToggle: () -> Unit,
) {
  val colors = LocalGlass.current
  Row(
    Modifier
      .padding(top = Space.S)
      .heightIn(min = 44.dp)
      .background(colors.float.copy(alpha = 0.92f), CircleShape)
      .clip(CircleShape)
      .clickable(onClickLabel = if (open) "收起" else "展开", onClick = onToggle)
      .padding(horizontal = Space.L),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Space.XS),
  ) {
    Text("做完 $count", fontFamily = songti, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, color = colors.ink)
    Icon(if (open) PocketGlyph.KeyboardArrowDown else PocketGlyph.KeyboardArrowRight, null, Modifier.size(18.dp), tint = colors.inkSoft)
  }
}

/** A round key that is pressed in once the thing is done. */
@Composable
private fun CheckKey(
  done: Boolean,
  enabled: Boolean,
  label: String,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  val press = remember { MutableInteractionSource() }
  Box(
    Modifier
      .size(44.dp)
      .semantics { contentDescription = label }
      .clickable(press, null, enabled = enabled, onClick = onClick),
    contentAlignment = Alignment.Center,
  ) {
    Box(
      Modifier
        .size(30.dp)
        .keycap(press, CircleShape, edge = paleEdge(), enabled = !done, depth = 3.dp)
        .background(if (done) MaterialTheme.colorScheme.primary else colors.float, CircleShape)
        .border(1.5.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.45f), CircleShape),
      contentAlignment = Alignment.Center,
    ) {
      if (done) Icon(PocketGlyph.Check, null, Modifier.size(18.dp), tint = colors.onPrimary)
    }
  }
}

@Composable
private fun Empty(
  enabled: Boolean,
  onAdd: (GrowFrom) -> Unit,
) {
  val colors = LocalGlass.current
  val place = remember { Place() }
  val corner = with(LocalDensity.current) { 34.dp.toPx() }
  val day = LocalDate.now()
  Box(Modifier.fillMaxWidth().padding(bottom = Space.XL)) {
    Column(
      Modifier.fillMaxWidth().letterPaper(airmail = true).padding(start = 20.dp, end = 20.dp, top = Space.XL, bottom = 44.dp),
      verticalArrangement = Arrangement.spacedBy(Space.L),
    ) {
      Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text("今天", Modifier.weight(1f), color = colors.primary, fontFamily = songti, fontWeight = FontWeight.Bold, letterSpacing = 3.sp)
        Postmark("${day.monthValue}·${day.dayOfMonth}", "待办")
        Box(
          Modifier
            .size(52.dp, 60.dp)
            .stamp(sheetPaper())
            .padding(Space.S)
            .border(1.dp, stationeryGold().copy(alpha = 0.5f)),
          contentAlignment = Alignment.Center,
        ) {
          Icon(PocketGlyph.FactCheck, null, Modifier.size(24.dp), tint = stationeryGold())
        }
      }
      Text("还没有待办", fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 26.sp, lineHeight = 34.sp, color = colors.ink)
      StitchLine()
      StitchLine(Modifier.padding(top = Space.M))
    }
    SealButton("新建", "记一件", enabled, Modifier.align(Alignment.BottomEnd).offset(-Space.L, Space.XL).then(place.modifier)) { onAdd(place.from(corner)) }
  }
}

@Composable
private fun Notice(
  behind: HazeState,
  words: String,
  button: String?,
  onClick: () -> Unit,
) {
  Column(
    Modifier.fillMaxWidth().glass(behind, Radii.card).padding(Space.L),
    verticalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    Text(words, style = MaterialTheme.typography.titleMedium, color = LocalGlass.current.ink)
    if (button != null) MainPill(text = button, modifier = Modifier.fillMaxWidth(), onClick = onClick)
  }
}

@Composable
private fun AddKey(
  enabled: Boolean,
  onAdd: (GrowFrom) -> Unit,
) {
  val colors = LocalGlass.current
  val press = remember { MutableInteractionSource() }
  val place = remember { Place() }
  val half = with(LocalDensity.current) { 28.dp.toPx() }
  // A plain paper key: the page's one seal is on the thing to finish.
  Box(
    Modifier
      .size(56.dp)
      .then(place.modifier)
      .graphicsLayer { alpha = if (enabled) 1f else 0.5f }
      .jelly(press, down = 0.96f)
      .keycap(press, CircleShape, edge = paleEdge(), depth = 4.dp)
      .clip(CircleShape)
      .background(colors.float)
      .border(1.dp, stationeryGold().copy(alpha = 0.6f), CircleShape)
      .topLight(CircleShape, 0.45f)
      .semantics { contentDescription = "记一件" }
      .clickable(press, null, enabled = enabled) { onAdd(place.from(half)) },
    contentAlignment = Alignment.Center,
  ) {
    Icon(PocketGlyph.Add, null, Modifier.size(26.dp), tint = colors.primary)
  }
}

@Composable
private fun UndoBar(
  behind: HazeState,
  words: String,
  enabled: Boolean,
  onUndo: () -> Unit,
) {
  Row(
    Modifier.glass(behind, CircleShape, Material.Hero).padding(start = Space.L, end = Space.S, top = Space.XS, bottom = Space.XS),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Text(words, style = MaterialTheme.typography.bodyMedium, color = LocalGlass.current.ink)
    TextButton(enabled = enabled, onClick = onUndo) { Text("撤销", fontWeight = FontWeight.SemiBold) }
  }
}
