package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.pinkie.PinkieException
import ai.openclaw.app.pinkie.PinkieTodos
import ai.openclaw.app.pinkie.Todo
import ai.openclaw.app.pinkie.TodoList
import ai.openclaw.app.pinkie.groupTodos
import androidx.compose.animation.AnimatedVisibility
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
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
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.LocalDate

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
        Text("待办", Modifier.weight(1f).padding(horizontal = Space.M), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, color = LocalGlass.current.ink)
      }
      LazyColumn(
        modifier = Modifier.fillMaxSize(),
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
              item(key = "empty") { Empty(behind, usable) { from -> editing = Editing(null, from) } }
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
              item(key = "head $label") { GroupHead(label, label == "过期了") }
              items(rows, key = { it.id }) { row ->
                TodoRow(behind, row, usable, Modifier.animateItem(), onCheck = { change(row, "done", "做完了") }) { from -> editing = Editing(row, from) }
              }
            }
            if (list.done.isNotEmpty()) {
              item(key = "done") {
                TextButton(onClick = { showDone = !showDone }) { Text(if (showDone) "收起做完的" else "做完 ${list.done.size}", color = LocalGlass.current.inkSoft) }
              }
              if (showDone) {
                items(list.done, key = { "done " + it.id }) { row ->
                  TodoRow(behind, row, usable, Modifier.animateItem(), onCheck = { change(row, "reopen", "放回去了") }) { from -> editing = Editing(row, from) }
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
  val corner = with(LocalDensity.current) { Radii.CARD.toPx() }
  val tone = if (item.overdue) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary
  Column(
    Modifier
      .fillMaxWidth()
      .then(place.modifier)
      .glass(behind, Radii.card, Material.Hero)
      .border(1.5.dp, tone.copy(alpha = 0.3f), Radii.card)
      .clickable(onClickLabel = "修改") { onEdit(place.from(corner)) }
      .padding(20.dp),
    verticalArrangement = Arrangement.spacedBy(Space.S),
  ) {
    Text(if (item.overdue) "过期了" else "下一件", style = MaterialTheme.typography.labelLarge, color = tone, fontWeight = FontWeight.SemiBold)
    Text(item.whenText.ifEmpty { "没定时间" }, style = MaterialTheme.typography.displaySmall, color = if (item.overdue) tone else colors.ink, fontWeight = FontWeight.SemiBold)
    Text(item.title, style = MaterialTheme.typography.titleLarge, color = colors.ink, maxLines = 3, overflow = TextOverflow.Ellipsis)
    if (item.note.isNotBlank()) Text(item.note, style = MaterialTheme.typography.bodyMedium, color = colors.inkSoft, maxLines = 2, overflow = TextOverflow.Ellipsis)
    MainPill(text = "做完了", enabled = enabled, modifier = Modifier.fillMaxWidth().padding(top = Space.S), onClick = onDone)
  }
}

@Composable
private fun TodoRow(
  behind: HazeState,
  item: Todo,
  enabled: Boolean,
  modifier: Modifier,
  onCheck: () -> Unit,
  onOpen: (GrowFrom) -> Unit,
) {
  val colors = LocalGlass.current
  val place = remember { Place() }
  val press = remember { MutableInteractionSource() }
  val corner = with(LocalDensity.current) { Radii.CELL.toPx() }
  val done = item.doneAt > 0
  Row(
    modifier
      .fillMaxWidth()
      .then(place.modifier)
      .jelly(press, down = 0.975f)
      .glass(behind, Radii.cell, if (done) Material.Veil else Material.Card)
      .clickable(press, null, onClickLabel = "修改", enabled = !done) { onOpen(place.from(corner)) }
      .heightIn(min = 64.dp)
      .padding(horizontal = Space.M, vertical = Space.S),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(12.dp),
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
    if (!done && item.whenText.isNotEmpty()) {
      Text(item.whenText, style = MaterialTheme.typography.labelLarge, color = if (item.overdue) MaterialTheme.colorScheme.error else colors.inkSoft, maxLines = 1)
    }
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
private fun GroupHead(
  label: String,
  late: Boolean,
) {
  Text(
    label,
    Modifier.padding(start = Space.S, top = Space.S),
    style = MaterialTheme.typography.labelLarge,
    fontWeight = FontWeight.SemiBold,
    color = if (late) MaterialTheme.colorScheme.error else LocalGlass.current.inkSoft,
  )
}

@Composable
private fun Empty(
  behind: HazeState,
  enabled: Boolean,
  onAdd: (GrowFrom) -> Unit,
) {
  val colors = LocalGlass.current
  val place = remember { Place() }
  val corner = with(LocalDensity.current) { Radii.CARD.toPx() }
  Column(
    Modifier
      .fillMaxWidth()
      .padding(top = Space.XL)
      .then(place.modifier)
      .glass(behind, Radii.card, Material.Hero)
      .padding(Space.XL),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.spacedBy(16.dp),
  ) {
    Box(Modifier.size(84.dp).background(colors.cell, CircleShape).well(CircleShape), contentAlignment = Alignment.Center) {
      Icon(PocketGlyph.Check, null, Modifier.size(38.dp), tint = MaterialTheme.colorScheme.primary)
    }
    Text("还没有待办", style = MaterialTheme.typography.titleLarge, color = colors.ink)
    MainPill(text = "记一件", enabled = enabled, modifier = Modifier.fillMaxWidth()) { onAdd(place.from(corner)) }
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
  val half = with(LocalDensity.current) { 31.dp.toPx() }
  Box(
    Modifier
      .size(62.dp)
      .then(place.modifier)
      .graphicsLayer { alpha = if (enabled) 1f else 0.5f }
      .jelly(press, down = 0.96f)
      .keycap(press, CircleShape, edge = lerp(colors.primary, Color.Black, 0.36f), depth = 5.dp, tone = colors.primary)
      .clip(CircleShape)
      .background(colors.primary)
      .topLight(CircleShape, 0.45f)
      .semantics { contentDescription = "记一件" }
      .clickable(press, null, enabled = enabled) { onAdd(place.from(half)) },
    contentAlignment = Alignment.Center,
  ) {
    Icon(PocketGlyph.Add, null, Modifier.size(26.dp), tint = colors.onPrimary)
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
