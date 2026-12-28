package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.pinkie.PinkieException
import ai.openclaw.app.pinkie.PinkieRoom
import ai.openclaw.app.pinkie.ROOM_TITLE_MAX
import ai.openclaw.app.pinkie.RoomSupport
import ai.openclaw.app.pinkie.roomStateLabel
import ai.openclaw.app.pinkie.roomTime
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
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
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/** What the drawer can do; each throws [PinkieException] with words to show. */
internal class RoomActions(
  val create: suspend (title: String) -> Unit,
  val rename: suspend (key: String, title: String) -> Unit,
  val archive: suspend (key: String) -> Unit,
  val restore: suspend (key: String) -> Unit,
  val delete: suspend (key: String) -> Unit,
)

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

/**
 * The main conversation as the one card to look at, then the side chats that need an eye, each on its
 * own card, the quiet ones together, and the archived ones folded at the bottom. Only the list: the
 * panel that holds it gives the edges, the title and the scrolling.
 */
@Composable
internal fun RoomList(panel: RoomPanel) {
  val colors = LocalGlass.current
  val haptics = LocalHapticFeedback.current
  val doing = rememberAction()
  var query by rememberSaveable { mutableStateOf("") }
  var adding by rememberSaveable { mutableStateOf(false) }
  var folded by rememberSaveable { mutableStateOf(true) }
  var edit by remember { mutableStateOf<RoomEdit?>(null) }
  val rooms = panel.rooms
  val actions = panel.actions
  val main = phoneMain(panel.mainKey)
  val name: (PinkieRoom) -> String = { roomName(it.key, panel.mainKey, rooms, panel.sessions) }

  Column(Modifier.fillMaxWidth().animateContentSize(Motion.travel()), verticalArrangement = Arrangement.spacedBy(Space.S)) {
    MainCard(rooms = rooms, selected = panel.current == main) {
      RoomGrow.from = null
      panel.open(main)
    }
    if (panel.directMode) {
      Text("连上电脑后可用子聊天", style = MaterialTheme.typography.bodyMedium, color = colors.inkSoft, modifier = Modifier.padding(horizontal = Space.M, vertical = Space.M))
      return@Column
    }
    val live = roomRows(rooms, archived = false, query = query, name = name)
    val kept = roomRows(rooms, archived = true, query = query, name = name)
    if (rooms.isNotEmpty() || query.isNotEmpty()) {
      GlassField(value = query, onValueChange = { query = it }, label = "搜索")
    }
    Problem(panel.problem ?: doing.problem, Modifier.fillMaxWidth())
    val row: @Composable (PinkieRoom, Boolean) -> Unit = { room, raised ->
      val chosen = edit?.takeIf { it.key == room.key }
      Column(Modifier.fillMaxWidth().animateContentSize(Motion.travel())) {
        RoomRowFace(
          name = name(room),
          selected = panel.current == room.key,
          room = room,
          raised = raised,
          onLongClick = {
            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
            doing.clear()
            edit = if (chosen == null) RoomEdit.Choose(room.key) else null
          },
        ) { panel.open(room.key) }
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
    // Whatever is working, waiting, broken or unread stands on its own card.
    val (loud, quiet) = live.partition { it.stands() }
    loud.forEach { room -> key(room.key) { row(room, true) } }
    if (quiet.isNotEmpty()) {
      GlassGroup {
        quiet.forEachIndexed { index, room ->
          key(room.key) {
            if (index > 0) GroupLine()
            row(room, false)
          }
        }
      }
    }
    if (panel.support == RoomSupport.Yes) {
      AnimatedContent(
        targetState = adding,
        transitionSpec = { fadeIn(Motion.fade()) togetherWith fadeOut(Motion.fade()) },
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
          MainPill(text = "＋ 新开子聊天", modifier = Modifier.fillMaxWidth().padding(vertical = Space.XS)) {
            doing.clear()
            adding = true
          }
        }
      }
    }
    if (kept.isNotEmpty()) {
      Text(
        "已归档 · ${kept.size}" + if (folded && query.isEmpty()) "  ›" else "  ⌄",
        style = MaterialTheme.typography.labelLarge,
        color = colors.inkSoft,
        modifier =
          Modifier
            .fillMaxWidth()
            .clip(Radii.cell)
            .clickable { folded = !folded }
            .padding(horizontal = Space.L, vertical = Space.M),
      )
      if (!folded || query.isNotEmpty()) {
        GlassGroup {
          kept.forEach { room -> key(room.key) { row(room, false) } }
        }
      }
    }
    if (query.isNotEmpty() && live.isEmpty() && kept.isEmpty()) {
      Text("没有找到", color = colors.inkSoft, modifier = Modifier.padding(horizontal = Space.L, vertical = Space.M))
    }
  }
}

private fun PinkieRoom.stands(): Boolean = working || waiting || failed || unread

/** A card that lies on the panel, lit along its top; [ring] marks it in the accent colour. */
@Composable
private fun Modifier.roomCard(
  shape: Shape,
  ring: Boolean,
): Modifier =
  lift(shape)
    .clip(shape)
    .background(LocalGlass.current.float)
    .topLight(shape)
    .then(if (ring) Modifier.border(1.5.dp, accent(isSystemInDarkTheme()), shape) else Modifier)

@Composable
private fun MainCard(
  rooms: List<PinkieRoom>,
  selected: Boolean,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  val source = remember { MutableInteractionSource() }
  val current = rooms.filterNot { it.archived }
  val news =
    listOfNotNull(
      current.count { it.waiting }.takeIf { it > 0 }?.let { "$it 个等你确认" },
      current.count { it.working }.takeIf { it > 0 }?.let { "$it 个在干活" },
      current.count { it.unread }.takeIf { it > 0 }?.let { "$it 个有新回答" },
    ).joinToString(" · ")
  Column(
    verticalArrangement = Arrangement.Center,
    modifier =
      Modifier
        .fillMaxWidth()
        .padding(bottom = Space.XS)
        .jelly(source, down = 0.97f)
        .roomCard(Radii.card, ring = selected)
        .background(colors.picked)
        .clickable(interactionSource = source, indication = LocalIndication.current, onClick = onClick)
        .heightIn(min = 84.dp)
        .padding(horizontal = 20.dp, vertical = Space.L),
  ) {
    Text("主对话", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, color = colors.ink)
    if (news.isNotEmpty()) {
      Text(news, style = MaterialTheme.typography.labelLarge, color = accent(isSystemInDarkTheme()), modifier = Modifier.padding(top = Space.XS))
    }
  }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RoomRowFace(
  name: String,
  selected: Boolean,
  room: PinkieRoom,
  raised: Boolean,
  onLongClick: () -> Unit,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  val label = roomStateLabel(room)
  val source = remember { MutableInteractionSource() }
  // Where this row is on the screen: the chat grows out of it.
  var place by remember { mutableStateOf(Rect.Zero) }
  Row(
    verticalAlignment = Alignment.CenterVertically,
    modifier =
      Modifier
        .fillMaxWidth()
        .onGloballyPositioned { place = it.boundsInWindow() }
        .jelly(source, down = 0.975f)
        .then(if (raised) Modifier.roomCard(Radii.cell, ring = room.waiting || room.working) else Modifier)
        .background(if (selected) colors.picked else Color.Transparent)
        .combinedClickable(
          interactionSource = source,
          indication = LocalIndication.current,
          onLongClickLabel = "改名、归档或删除",
          onLongClick = onLongClick,
          onClick = {
            RoomGrow.from = place
            onClick()
          },
        ).semantics(mergeDescendants = true) { if (room.unread) contentDescription = "$name，有新回答" }
        .heightIn(min = if (raised) 68.dp else 56.dp)
        .padding(horizontal = Space.L, vertical = Space.M),
  ) {
    Column(Modifier.weight(1f)) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
          Text(
            name,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            style = if (raised) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyLarge,
            fontWeight = if (raised) FontWeight.SemiBold else FontWeight.Normal,
            color = colors.ink,
            modifier = Modifier.weight(1f, fill = false),
          )
          if (room.unread) {
            Box(Modifier.padding(start = Space.S).size(8.dp).background(accent(isSystemInDarkTheme()), CircleShape))
          }
        }
        Text(roomTime(room.updatedAt, System.currentTimeMillis()), style = MaterialTheme.typography.labelSmall, color = colors.inkSoft, modifier = Modifier.padding(start = Space.M))
      }
      if (label != null || room.last.isNotBlank()) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = Space.XS)) {
          AnimatedVisibility(visible = label != null, enter = fadeIn(Motion.fade()) + expandVertically(), exit = fadeOut(Motion.fade()) + shrinkVertically()) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(end = Space.S)) {
              StateDot(room)
              Text(label.orEmpty(), style = MaterialTheme.typography.labelMedium, color = if (room.failed) MaterialTheme.colorScheme.error else colors.ink, modifier = Modifier.padding(start = Space.XS))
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
