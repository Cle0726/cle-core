package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.chat.ChatSessionEntry
import ai.openclaw.app.pinkie.PinkieException
import ai.openclaw.app.pinkie.PinkieRoom
import ai.openclaw.app.pinkie.ROOM_TITLE_MAX
import ai.openclaw.app.pinkie.RoomSupport
import ai.openclaw.app.pinkie.roomStateLabel
import ai.openclaw.app.pinkie.roomTime
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** While the drawer is open the list is asked again this often. */
private const val ROOM_POLL_MS = 5_000L

/** What the drawer can do; each throws [PinkieException] with words to show. */
internal class RoomActions(
  val refresh: suspend () -> Unit,
  val create: suspend (title: String) -> Unit,
  val rename: suspend (key: String, title: String) -> Unit,
  val archive: suspend (key: String) -> Unit,
  val restore: suspend (key: String) -> Unit,
  val delete: suspend (key: String) -> Unit,
)

/**
 * The drawer lies to the left of the page: opening pushes the whole page aside, rounded and dimmed.
 * It follows the finger back, can be caught halfway, and the system back gesture closes it.
 * With animations removed the drawer only fades in over the page.
 */
@Composable
internal fun RoomDrawerHost(
  open: Boolean,
  onClose: () -> Unit,
  drawer: @Composable () -> Unit,
  page: @Composable () -> Unit,
) {
  val shown = remember { Animatable(if (open) 1f else 0f) }
  val scope = rememberCoroutineScope()
  val focus = LocalFocusManager.current
  val still = stillMotion()
  LaunchedEffect(open) {
    if (open) focus.clearFocus()
    shown.animateTo(if (open) 1f else 0f, if (still) Motion.fade() else Motion.travel(0.001f))
  }
  val out by remember { derivedStateOf { shown.value > 0f } }
  BoxWithConstraints(Modifier.fillMaxSize()) {
    val wide = minOf(maxWidth * 0.84f, 340.dp)
    val width = with(LocalDensity.current) { wide.toPx() }
    val push = if (still) 0f else width
    Box(
      Modifier
        .fillMaxSize()
        .then(if (still) Modifier else Modifier.receded({ shown.value }, shift = width))
        .then(if (open) Modifier.clearAndSetSemantics {} else Modifier),
    ) { page() }
    if (open || out) {
      PredictiveBackHandler(enabled = open) { events ->
        try {
          events.collect { shown.snapTo(1f - it.progress * 0.4f) }
          onClose()
        } catch (err: CancellationException) {
          scope.launch { shown.animateTo(1f, Motion.travel(0.001f)) }
          throw err
        }
      }
      val drag =
        Modifier.draggable(
          rememberDraggableState { delta -> scope.launch { shown.snapTo((shown.value + delta / width).coerceIn(0f, 1f)) } },
          Orientation.Horizontal,
          onDragStarted = { shown.stop() },
          onDragStopped = { speed ->
            if (speed < -600f || (speed < 600f && shown.value < 0.6f)) {
              onClose()
              // Already closed by the caller's state if the drag began while closing.
              shown.animateTo(0f, Motion.travel(0.001f))
            } else {
              shown.animateTo(1f, Motion.travel(0.001f))
            }
          },
        )
      // What is left of the page: a tap or a pull there brings it back.
      Box(
        Modifier
          .fillMaxSize()
          .graphicsLayer { translationX = push * shown.value }
          .then(drag)
          .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClickLabel = "关闭子聊天列表", onClick = onClose),
      )
      Box(
        Modifier
          .fillMaxHeight()
          .width(wide)
          // Comes a little slower than the page leaves, so it reads as lying underneath.
          .graphicsLayer {
            translationX = if (still) 0f else -size.width * 0.3f * (1f - shown.value)
            alpha = (if (still) shown.value else shown.value * 2f).coerceIn(0f, 1f)
          }.background(LocalGlass.current.base)
          .then(drag)
          .pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } },
      ) { drawer() }
    }
  }
}

private sealed interface RoomEdit {
  val key: String

  data class Choose(
    override val key: String,
  ) : RoomEdit

  data class Rename(
    override val key: String,
  ) : RoomEdit

  data class Delete(
    override val key: String,
  ) : RoomEdit
}

/** The main conversation on top, the side chats under it, the archived ones folded at the bottom. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun RoomDrawer(
  rooms: List<PinkieRoom>,
  support: RoomSupport,
  directMode: Boolean,
  mainKey: String,
  current: String,
  sessions: List<ChatSessionEntry>,
  actions: RoomActions,
  onOpen: (String) -> Unit,
  footer: @Composable () -> Unit = {},
) {
  val colors = LocalGlass.current
  val haptics = LocalHapticFeedback.current
  val doing = rememberAction()
  var query by rememberSaveable { mutableStateOf("") }
  var adding by rememberSaveable { mutableStateOf(false) }
  var folded by rememberSaveable { mutableStateOf(true) }
  var edit by remember { mutableStateOf<RoomEdit?>(null) }
  var problem by remember { mutableStateOf<String?>(null) }
  val main = phoneMain(mainKey)
  val name: (PinkieRoom) -> String = { roomName(it.key, mainKey, rooms, sessions) }

  LaunchedEffect(directMode) {
    while (!directMode) {
      problem =
        try {
          actions.refresh()
          null
        } catch (err: PinkieException) {
          err.message
        } catch (_: IllegalStateException) {
          "电脑没有连上。"
        }
      delay(ROOM_POLL_MS)
    }
  }

  Column(
    Modifier
      .fillMaxSize()
      .statusBarsPadding()
      .navigationBarsPadding()
      .imePadding()
      .padding(horizontal = 12.dp, vertical = 10.dp),
  ) {
    Text("Pinkie", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, color = colors.ink, modifier = Modifier.padding(start = 8.dp, bottom = 10.dp))
    RoomRowFace(name = "主对话", selected = current == main) { onOpen(main) }
    if (directMode) {
      Text("连上电脑后可用子聊天", style = MaterialTheme.typography.bodyMedium, color = colors.inkSoft, modifier = Modifier.padding(horizontal = 12.dp, vertical = 14.dp))
      Spacer(Modifier.weight(1f))
      footer()
      return@Column
    }
    val live = roomRows(rooms, archived = false, query = query, name = name)
    val kept = roomRows(rooms, archived = true, query = query, name = name)
    if (rooms.isNotEmpty() || query.isNotEmpty()) {
      GlassField(value = query, onValueChange = { query = it }, label = "搜索", modifier = Modifier.padding(top = 8.dp))
    }
    Problem(problem ?: doing.problem, Modifier.fillMaxWidth().padding(top = 8.dp))
    val row: @Composable (PinkieRoom) -> Unit = { room ->
      val chosen = edit?.takeIf { it.key == room.key }
      Column(Modifier.fillMaxWidth().animateContentSize(Motion.travel())) {
        RoomRowFace(
          name = name(room),
          selected = current == room.key,
          room = room,
          onLongClick = {
            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
            doing.clear()
            edit = if (chosen == null) RoomEdit.Choose(room.key) else null
          },
        ) { onOpen(room.key) }
        if (chosen != null) {
          RoomEditor(
            edit = chosen,
            title = name(room),
            archived = room.archived,
            busy = doing.busy,
            onEdit = { edit = it },
            onRename = { next ->
              doing.run {
                actions.rename(room.key, next)
                edit = null
              }
            },
            onArchive = {
              haptics.performHapticFeedback(HapticFeedbackType.Confirm)
              doing.run {
                if (room.archived) actions.restore(room.key) else actions.archive(room.key)
                edit = null
              }
            },
            onDelete = {
              haptics.performHapticFeedback(HapticFeedbackType.Confirm)
              doing.run {
                actions.delete(room.key)
                edit = null
              }
            },
          )
        }
      }
    }
    LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(top = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
      items(live, key = { it.key }) { room -> Box(Modifier.animateItem()) { row(room) } }
      if (support == RoomSupport.Yes) {
        item(key = "add") {
          AnimatedContent(
            targetState = adding,
            transitionSpec = { fadeIn(Motion.fade()) togetherWith fadeOut(Motion.fade()) },
            modifier = Modifier.animateItem(),
            label = "add-room",
          ) { naming ->
            if (naming) {
              NewRoom(busy = doing.busy, onCancel = { adding = false }) { title ->
                doing.run {
                  actions.create(title)
                  adding = false
                }
              }
            } else {
              Text(
                "＋ 新开子聊天",
                style = MaterialTheme.typography.bodyLarge,
                color = colors.ink,
                modifier =
                  Modifier
                    .fillMaxWidth()
                    .clip(Radii.cell)
                    .clickable {
                      haptics.performHapticFeedback(HapticFeedbackType.ContextClick)
                      doing.clear()
                      adding = true
                    }.padding(horizontal = 14.dp, vertical = 16.dp),
              )
            }
          }
        }
      }
      if (kept.isNotEmpty()) {
        item(key = "archived") {
          Text(
            "已归档 · ${kept.size}" + if (folded && query.isEmpty()) "  ›" else "  ⌄",
            style = MaterialTheme.typography.labelLarge,
            color = colors.inkSoft,
            modifier =
              Modifier
                .animateItem()
                .fillMaxWidth()
                .clip(Radii.cell)
                .clickable { folded = !folded }
                .padding(horizontal = 14.dp, vertical = 14.dp),
          )
        }
        if (!folded || query.isNotEmpty()) items(kept, key = { it.key }) { room -> Box(Modifier.animateItem()) { row(room) } }
      }
      if (query.isNotEmpty() && live.isEmpty() && kept.isEmpty()) {
        item(key = "none") { Text("没有找到", color = colors.inkSoft, modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp)) }
      }
    }
    footer()
  }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RoomRowFace(
  name: String,
  selected: Boolean,
  room: PinkieRoom? = null,
  onLongClick: (() -> Unit)? = null,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  val label = room?.let(::roomStateLabel)
  Row(
    verticalAlignment = Alignment.CenterVertically,
    modifier =
      Modifier
        .fillMaxWidth()
        .clip(Radii.cell)
        .background(if (selected) colors.picked else Color.Transparent)
        .combinedClickable(onLongClickLabel = "改名、归档或删除".takeIf { onLongClick != null }, onLongClick = onLongClick, onClick = onClick)
        .semantics(mergeDescendants = true) { if (room?.unread == true) contentDescription = "$name，有新回答" }
        .heightIn(min = 56.dp)
        .padding(horizontal = 14.dp, vertical = 10.dp),
  ) {
    Column(Modifier.weight(1f)) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
          name,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
          style = MaterialTheme.typography.bodyLarge,
          fontWeight = if (selected || room?.unread == true) FontWeight.SemiBold else FontWeight.Normal,
          color = colors.ink,
          modifier = Modifier.weight(1f, fill = false),
        )
        if (room?.unread == true) {
          Box(Modifier.padding(start = 8.dp).size(8.dp).background(MaterialTheme.colorScheme.primary, CircleShape))
        }
        Spacer(Modifier.weight(1f))
        if (room != null) {
          Text(roomTime(room.updatedAt, System.currentTimeMillis()), style = MaterialTheme.typography.labelSmall, color = colors.inkSoft, modifier = Modifier.padding(start = 8.dp))
        }
      }
      if (room != null && (label != null || room.last.isNotBlank())) {
        Row(verticalAlignment = Alignment.CenterVertically) {
          AnimatedVisibility(visible = label != null, enter = fadeIn(Motion.fade()) + expandVertically(), exit = fadeOut(Motion.fade()) + shrinkVertically()) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(end = 6.dp)) {
              StateDot(room)
              Text(label.orEmpty(), style = MaterialTheme.typography.labelMedium, color = if (room.failed) MaterialTheme.colorScheme.error else colors.ink, modifier = Modifier.padding(start = 5.dp))
            }
          }
          Text(room.last, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
        }
      }
    }
  }
}

/** Breathes while the chat is at work; still otherwise. */
@Composable
private fun StateDot(room: PinkieRoom) {
  val colors = LocalGlass.current
  val color =
    when {
      room.failed -> MaterialTheme.colorScheme.error
      room.waiting -> MaterialTheme.colorScheme.primary
      else -> colors.ok
    }
  val alpha =
    if (room.working && !stillMotion()) {
      val pulse = rememberInfiniteTransition(label = "room-working")
      val value by pulse.animateFloat(1f, 0.3f, infiniteRepeatable(tween(800), RepeatMode.Reverse), label = "breath")
      value
    } else {
      1f
    }
  Box(Modifier.size(7.dp).graphicsLayer { this.alpha = alpha }.background(color, CircleShape))
}

/** A name is all it takes; the keyboard is up at once. */
@Composable
private fun NewRoom(
  busy: Boolean,
  onCancel: () -> Unit,
  onCreate: (String) -> Unit,
) {
  var title by rememberSaveable { mutableStateOf("") }
  val field = remember { FocusRequester() }
  LaunchedEffect(Unit) { field.requestFocus() }
  val send = { if (title.isNotBlank() && !busy) onCreate(title.trim()) }
  Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
    GlassField(
      value = title,
      onValueChange = { title = it.take(ROOM_TITLE_MAX) },
      label = "名字",
      modifier = Modifier.focusRequester(field),
      keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
      keyboardActions = KeyboardActions(onDone = { send() }),
    )
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      QuietPill(text = "取消", enabled = !busy, modifier = Modifier.weight(1f), onClick = onCancel)
      MainPill(text = "创建", enabled = title.isNotBlank(), busy = busy, modifier = Modifier.weight(1f), onClick = send)
    }
  }
}

@Composable
private fun RoomEditor(
  edit: RoomEdit,
  title: String,
  archived: Boolean,
  busy: Boolean,
  onEdit: (RoomEdit?) -> Unit,
  onRename: (String) -> Unit,
  onArchive: () -> Unit,
  onDelete: () -> Unit,
) {
  Column(Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
    when (edit) {
      is RoomEdit.Choose ->
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          val wide = Modifier.weight(1f)
          QuietPill(text = "改名", enabled = !busy, modifier = wide) { onEdit(RoomEdit.Rename(edit.key)) }
          QuietPill(text = if (archived) "恢复" else "归档", busy = busy, modifier = wide, onClick = onArchive)
          QuietPill(text = "删除", enabled = !busy, modifier = wide) { onEdit(RoomEdit.Delete(edit.key)) }
        }
      is RoomEdit.Rename -> {
        var name by remember { mutableStateOf(title.take(ROOM_TITLE_MAX)) }
        val field = remember { FocusRequester() }
        LaunchedEffect(Unit) { field.requestFocus() }
        GlassField(value = name, onValueChange = { name = it.take(ROOM_TITLE_MAX) }, label = "名字", modifier = Modifier.focusRequester(field))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          QuietPill(text = "取消", enabled = !busy, modifier = Modifier.weight(1f)) { onEdit(null) }
          MainPill(text = "保存", enabled = name.isNotBlank() && name.trim() != title, busy = busy, modifier = Modifier.weight(1f)) { onRename(name.trim()) }
        }
      }
      is RoomEdit.Delete -> {
        Text("删除后找不回来，确定删除吗？", style = MaterialTheme.typography.bodyMedium, color = LocalGlass.current.ink, modifier = Modifier.padding(horizontal = 8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          QuietPill(text = "取消", enabled = !busy, modifier = Modifier.weight(1f)) { onEdit(null) }
          MainPill(text = "删除", busy = busy, modifier = Modifier.weight(1f), onClick = onDelete)
        }
      }
    }
  }
}
