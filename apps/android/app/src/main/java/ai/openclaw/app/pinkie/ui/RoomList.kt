package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.R
import ai.openclaw.app.pinkie.PinkieRoom
import ai.openclaw.app.pinkie.ROOM_TITLE_MAX
import ai.openclaw.app.pinkie.RoomSupport
import ai.openclaw.app.pinkie.roomStateLabel
import ai.openclaw.app.pinkie.roomTime
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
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
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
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
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.paint
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** What the panel can do; each throws [PinkieException] with words to show. */
internal class RoomActions(
  val create: suspend (title: String) -> Unit,
  val rename: suspend (key: String, title: String) -> Unit,
  val archive: suspend (key: String) -> Unit,
  val restore: suspend (key: String) -> Unit,
  val delete: suspend (key: String) -> Unit,
  val refresh: suspend () -> Unit,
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
 * The panel's letters: the main conversation as the one sheet standing higher than the rest, then the
 * side chats as lines of one list, those that need an eye first. The panel that holds it gives the
 * edges and the scrolling.
 */
@Composable
internal fun RoomList(panel: RoomPanel) = LetterType { RoomLetters(panel) }

/** The sample sets its type with no added spacing; Material's own styles put some between characters. */
@Composable
internal fun LetterType(content: @Composable () -> Unit) {
  val type = MaterialTheme.typography
  MaterialTheme(
    typography =
      type.copy(
        titleMedium = type.titleMedium.copy(letterSpacing = 0.sp),
        bodyLarge = type.bodyLarge.copy(letterSpacing = 0.sp),
        bodyMedium = type.bodyMedium.copy(letterSpacing = 0.sp),
        bodySmall = type.bodySmall.copy(letterSpacing = 0.sp),
      ),
    content = content,
  )
}

@Composable
private fun RoomLetters(panel: RoomPanel) {
  val haptics = LocalHapticFeedback.current
  val doing = rememberAction()
  var query by rememberSaveable { mutableStateOf("") }
  var searching by rememberSaveable { mutableStateOf(false) }
  var adding by rememberSaveable { mutableStateOf(false) }
  var folded by rememberSaveable { mutableStateOf(true) }
  var edit by remember { mutableStateOf<RoomEdit?>(null) }
  val rooms = panel.rooms
  val actions = panel.actions
  val main = phoneMain(panel.mainKey)
  val name: (PinkieRoom) -> String = { roomName(it.key, panel.mainKey, rooms, panel.sessions) }
  val cut = !panel.connected || panel.problem != null

  // Nothing here clips: the sheets and keys lie on the panel with their shadows round them.
  Column(Modifier.fillMaxWidth()) {
    // The same hand as at the top of the home page.
    RibbonTitle("panel", points = 36f)
    Spacer(Modifier.height(Space.XS))
    MainSheet(panel.mainLine, selected = panel.current == main) {
      RoomGrow.from = null
      panel.open(main)
    }
    if (panel.directMode) {
      NoteSlip("连上电脑后可用子聊天")
      return@Column
    }
    if (cut) {
      NoteSlip(panel.problem ?: "电脑没有连上", error = true, action = "重试") { doing.run { actions.refresh() } }
    }
    val live = roomOrder(roomRows(rooms, archived = false, query = query, name = name))
    val kept = roomRows(rooms, archived = true, query = query, name = name)
    if (searching) {
      RoomSearch(query, onChange = { query = it }) {
        query = ""
        searching = false
      }
    } else {
      SectionHead(
        "子聊天",
        onSearch = {
          edit = null
          searching = true
        },
      )
    }
    Problem(doing.problem, Modifier.fillMaxWidth())
    val row: @Composable (PinkieRoom) -> Unit = { room ->
      val chosen = edit?.takeIf { it.key == room.key }
      // With something open on it the line comes up off the panel as its own slip.
      val slip = if (chosen != null) Modifier.padding(top = 6.dp, bottom = Space.S).letterPaper().padding(horizontal = 13.dp) else Modifier
      Column(Modifier.fillMaxWidth().then(slip).animateContentSize(Motion.travel())) {
        if (chosen !is RoomEdit.Rename) {
          RoomRowFace(
            name = name(room),
            selected = panel.current == room.key,
            room = room,
            stale = cut,
            inSlip = chosen != null,
            onLongClick = {
              haptics.performHapticFeedback(HapticFeedbackType.LongPress)
              doing.clear()
              edit = if (chosen == null) RoomEdit.Choose(room.key) else null
            },
          ) { panel.open(room.key) }
        }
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
    live.forEach { room -> key(room.key) { row(room) } }
    if (panel.support == RoomSupport.Yes && !searching && !cut) {
      AnimatedContent(
        targetState = adding,
        transitionSpec = { fadeIn(Motion.fade()) togetherWith fadeOut(Motion.fade()) using SizeTransform(clip = false) },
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
          PaperKey("＋ 开一个子聊天", Modifier.fillMaxWidth().padding(top = 14.dp, bottom = Space.XS)) {
            doing.clear()
            edit = null
            adding = true
          }
        }
      }
    }
    if (kept.isNotEmpty()) {
      SectionHead(
        "已归档 ${kept.size}" + if (folded && query.isEmpty()) "  ›" else "  ⌄",
        quiet = true,
        onClick = { folded = !folded },
      )
      if (!folded || query.isNotEmpty()) {
        // Put away: a shade paler than the ones in use.
        Column(Modifier.alpha(0.72f)) { kept.forEach { room -> key(room.key) { row(room) } } }
      }
    }
    if (query.isNotEmpty() && live.isEmpty() && kept.isEmpty()) {
      Text(
        "没有找到",
        Modifier.fillMaxWidth().padding(vertical = 30.dp),
        fontFamily = songti,
        fontWeight = FontWeight.SemiBold,
        fontSize = 14.sp,
        textAlign = TextAlign.Center,
        color = LocalGlass.current.inkSoft,
      )
    }
    // Room under the last sheet, so the scrolling does not cut its shadow.
    Spacer(Modifier.height(Space.L))
  }
}

/** Top and foot of the panel's paper. */
private fun letterTones(dark: Boolean): List<Color> = if (dark) listOf(Color(0xFF2B2030), Color(0xFF221A26)) else listOf(Color(0xFFFFFAF3), Color(0xFFFDF4E9))

/** A long list runs on under the account bar: its last lines go pale into the paper instead of being cut. */
@Composable
internal fun LetterFoot(modifier: Modifier = Modifier) {
  val paper = letterTones(isSystemInDarkTheme()).last()
  Box(modifier.fillMaxWidth().height(36.dp).background(Brush.verticalGradient(listOf(paper.copy(alpha = 0f), paper))))
}

/** The panel's own paper, warm by day and deep plum by night, with the flowers barely showing. */
@Composable
internal fun Modifier.letterGround(): Modifier {
  val dark = isSystemInDarkTheme()
  val tones = letterTones(dark)
  return background(Brush.verticalGradient(tones)).paint(
    painterResource(R.drawable.pinkie_folio),
    sizeToIntrinsics = false,
    alignment = Alignment.CenterStart,
    contentScale = ContentScale.Crop,
    alpha = if (dark) 0.04f else 0.06f,
  )
}

/** The one sheet that stands above the list: a bigger name and its own shadow mark it, not a coloured edge. */
@Composable
private fun MainSheet(
  line: RoomLine?,
  selected: Boolean,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  val source = remember { MutableInteractionSource() }
  Column(
    Modifier
      .fillMaxWidth()
      .jelly(source, down = 0.97f)
      // Higher than every other sheet on the panel.
      .lift(Radii.paper, Lift.Raised)
      .background(sheetPaper(), Radii.paper)
      .clip(Radii.paper)
      .semantics { if (selected) contentDescription = "主对话，正在看" }
      .clickable(source, LocalIndication.current, onClick = onClick)
      .padding(start = 15.dp, end = 15.dp, top = 15.dp, bottom = 14.dp),
  ) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      Text("主对话", Modifier.weight(1f), fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 19.sp, color = colors.ink)
      if (line != null) RoomWhen(line.at)
    }
    if (line != null) {
      Text(line.words, Modifier.padding(top = 5.dp), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, fontSize = 13.sp, color = colors.inkSoft)
    }
  }
}

/** A short state on its own slip, with what to do about it. */
@Composable
private fun NoteSlip(
  words: String,
  error: Boolean = false,
  action: String? = null,
  onAction: () -> Unit = {},
) {
  Row(
    Modifier
      .fillMaxWidth()
      .padding(top = 14.dp)
      .letterPaper()
      .padding(start = 14.dp, end = Space.XS)
      .heightIn(min = 48.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Text(
      words,
      Modifier.weight(1f).padding(vertical = Space.S),
      fontFamily = songti,
      fontWeight = FontWeight.Bold,
      fontSize = 14.sp,
      color = if (error) MaterialTheme.colorScheme.error else LocalGlass.current.ink,
    )
    if (action != null) TextKey(action, onClick = onAction)
  }
}

/** A word to tap, on a line with something else. */
@Composable
private fun TextKey(
  words: String,
  modifier: Modifier = Modifier,
  onClick: () -> Unit,
) {
  Box(
    modifier
      .heightIn(min = 48.dp)
      .clip(Radii.cell)
      .clickable(role = Role.Button, onClick = onClick)
      .padding(horizontal = Space.M),
    contentAlignment = Alignment.Center,
  ) {
    Text(words, fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 13.sp, color = MaterialTheme.colorScheme.primary)
  }
}

/** A group's name, a gold rule, and the glass to search with at its end. */
@Composable
private fun SectionHead(
  words: String,
  quiet: Boolean = false,
  onClick: (() -> Unit)? = null,
  onSearch: (() -> Unit)? = null,
) {
  val gold = stationeryGold()
  val colors = LocalGlass.current
  Row(
    Modifier
      .fillMaxWidth()
      .padding(top = if (quiet) Space.M else Space.L)
      .then(if (onClick == null) Modifier else Modifier.clickable(role = Role.Button, onClick = onClick))
      .heightIn(min = 28.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Text(words, fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = if (quiet) 14.sp else 15.sp, color = if (quiet) colors.inkSoft else colors.ink)
    Box(
      Modifier
        .padding(start = Space.S)
        .weight(1f)
        .height(1.dp)
        .background(gold.copy(alpha = 0.5f)),
    )
    if (onSearch != null) {
      // The glass takes its own size on the line; the finger gets the usual room round it.
      Canvas(
        Modifier
          .padding(start = Space.S)
          .size(18.dp)
          .requiredSize(44.dp)
          .clip(CircleShape)
          .semantics { contentDescription = "搜索" }
          .clickable(role = Role.Button, onClick = onSearch)
          .padding(13.dp),
      ) { searchGlass(gold) }
    }
  }
}

private fun DrawScope.searchGlass(gold: Color) {
  val unit = size.width / 18f
  drawCircle(gold, 5.5f * unit, Offset(7.5f * unit, 7.5f * unit), style = Stroke(1.7f * unit))
  drawLine(gold, Offset(12f * unit, 12f * unit), Offset(17f * unit, 17f * unit), strokeWidth = 1.7f * unit, cap = StrokeCap.Round)
}

/** The glass, what is being looked for and the way out, all on one gold rule. */
@Composable
private fun RoomSearch(
  value: String,
  onChange: (String) -> Unit,
  onClose: () -> Unit,
) {
  val gold = stationeryGold()
  val colors = LocalGlass.current
  val written = MaterialTheme.typography.bodyLarge.copy(color = colors.ink, fontFamily = songti, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
  val field = remember { FocusRequester() }
  LaunchedEffect(Unit) { field.requestFocus() }
  Row(
    Modifier
      .fillMaxWidth()
      .padding(top = 14.dp)
      .heightIn(min = 44.dp)
      .drawBehind { drawLine(gold, Offset(0f, size.height), Offset(size.width, size.height), strokeWidth = 1.5.dp.toPx()) }
      .padding(horizontal = 2.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Canvas(Modifier.size(17.dp)) { searchGlass(gold) }
    BasicTextField(
      value = value,
      onValueChange = onChange,
      singleLine = true,
      textStyle = written,
      cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
      modifier =
        Modifier
          .weight(1f)
          .padding(start = 9.dp)
          .focusRequester(field)
          .semantics { contentDescription = "搜索" },
      decorationBox = { typed ->
        Box {
          if (value.isEmpty()) Text("搜索", style = written, color = colors.inkSoft, maxLines = 1)
          typed()
        }
      },
    )
    // The word ends where the rule does; the room for the finger reaches past it.
    TextKey("取消", Modifier.offset(x = 10.dp), onClick = onClose)
  }
}

/** When something last happened, at the end of its line. */
@Composable
private fun RoomWhen(
  at: Long,
  modifier: Modifier = Modifier,
) {
  Text(roomTime(at, System.currentTimeMillis()), modifier, style = MaterialTheme.typography.bodySmall, fontSize = 12.sp, color = LocalGlass.current.inkSoft)
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RoomRowFace(
  name: String,
  selected: Boolean,
  room: PinkieRoom,
  /** The computer is out of reach: what a chat was doing is no longer known. */
  stale: Boolean,
  /** Lifted onto its own slip with keys under it: no rule, and the slip gives the edges. */
  inSlip: Boolean,
  onLongClick: () -> Unit,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  val gold = stationeryGold()
  val label = roomStateLabel(room).takeUnless { stale }
  val source = remember { MutableInteractionSource() }
  // Where this row is on the screen: the chat grows out of it.
  var place by remember { mutableStateOf(Rect.Zero) }
  Column(
    Modifier
      .fillMaxWidth()
      .onGloballyPositioned { place = it.boundsInWindow() }
      .jelly(source, down = 0.975f)
      .alpha(if (stale) 0.55f else 1f)
      .clip(Radii.paper)
      .background(if (selected) colors.picked else Color.Transparent)
      .drawBehind {
        if (!inSlip) {
          // Half a line up, or the clip takes half of the rule away.
          val y = size.height - 0.5.dp.toPx()
          drawLine(
            gold.copy(alpha = 0.5f),
            Offset(0f, y),
            Offset(size.width, y),
            strokeWidth = 1.dp.toPx(),
            pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 4.dp.toPx())),
          )
        }
      }.combinedClickable(
        interactionSource = source,
        indication = LocalIndication.current,
        onLongClickLabel = "改名、归档或删除",
        onLongClick = onLongClick,
        onClick = {
          RoomGrow.from = place
          onClick()
        },
      ).semantics(mergeDescendants = true) { if (room.unread) contentDescription = "$name，有新回答" }
      .heightIn(min = if (inSlip) 0.dp else 60.dp)
      .padding(start = if (inSlip) 0.dp else Space.XS, end = if (inSlip) 0.dp else Space.XS, top = 11.dp, bottom = if (inSlip) 0.dp else 11.dp),
  ) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
        Text(
          name,
          Modifier.weight(1f, fill = false),
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
          fontFamily = songti,
          fontWeight = FontWeight.Bold,
          fontSize = 16.sp,
          color = colors.ink,
        )
        if (room.unread) Box(Modifier.padding(start = Space.S).size(8.dp).background(MaterialTheme.colorScheme.primary, CircleShape))
      }
      RoomWhen(room.updatedAt, Modifier.padding(start = Space.M))
    }
    if (label != null || room.last.isNotBlank()) {
      Row(Modifier.padding(top = 5.dp), verticalAlignment = Alignment.CenterVertically) {
        if (label != null) {
          StateMark(room)
          Text(
            label,
            Modifier.padding(horizontal = 7.dp),
            fontFamily = songti,
            fontWeight = FontWeight.Bold,
            fontSize = 13.sp,
            color = if (room.failed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
          )
        }
        Text(room.last, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, fontSize = 13.sp, color = colors.inkSoft)
      }
    }
  }
}

/** A breathing drop while it works, a small wax seal while it waits for a yes, a stroke when it failed. */
@Composable
private fun StateMark(room: PinkieRoom) {
  val dark = isSystemInDarkTheme()
  val wax = MaterialTheme.colorScheme.primary
  val error = MaterialTheme.colorScheme.error
  val breath =
    if (room.working && !stillMotion()) {
      val pulse = rememberInfiniteTransition(label = "room-working")
      val value by pulse.animateFloat(0f, 1f, infiniteRepeatable(tween(900), RepeatMode.Reverse), label = "breath")
      value
    } else {
      0.5f
    }
  // Wax catches the light from the upper left.
  val seal =
    if (dark) {
      listOf(Color(0xFFF6C6D0), Color(0xFFD98BA0), Color(0xFFB4637A))
    } else {
      listOf(Color(0xFFB24A6B), Color(0xFF822744), Color(0xFF561530))
    }
  Canvas(Modifier.size(width = 14.dp, height = 18.dp)) {
    val dp = 1.dp.toPx()
    when {
      room.failed -> {
        drawLine(error, Offset(center.x, 4f * dp), Offset(center.x, 10.5f * dp), strokeWidth = 2.2f * dp, cap = StrokeCap.Round)
        drawCircle(error, 1.3f * dp, Offset(center.x, 14f * dp))
      }
      room.waiting -> {
        drawCircle(Color(0xFF501428).copy(alpha = 0.25f), 6.5f * dp, center + Offset(0f, dp))
        drawCircle(
          Brush.radialGradient(0f to seal[0], 0.55f to seal[1], 1f to seal[2], center = center + Offset(-2f * dp, -2.6f * dp), radius = 10f * dp),
          6.5f * dp,
        )
      }
      else -> {
        drawCircle(wax.copy(alpha = 0.04f + 0.08f * breath), (9.5f + 3f * breath) * dp)
        drawCircle(wax.copy(alpha = 0.10f + 0.12f * breath), (6.5f + 3f * breath) * dp)
        drawCircle(wax, 4f * dp)
      }
    }
  }
}

/** A key cut from paper, with a side that shows: it sinks under the finger. [main] inks it. */
@Composable
internal fun PaperKey(
  text: String,
  modifier: Modifier = Modifier,
  main: Boolean = false,
  enabled: Boolean = true,
  height: Dp = 46.dp,
  words: TextUnit = 15.sp,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  val source = remember { MutableInteractionSource() }
  val dark = isSystemInDarkTheme()
  val gold = stationeryGold()
  // A pale key is a shade lighter than the sheets at night, so it still reads as a key on them.
  val face =
    when {
      main -> MaterialTheme.colorScheme.primary
      dark -> Color(0xFF57415C)
      else -> sheetPaper()
    }
  val edge =
    when {
      main -> lerp(face, Color.Black, 0.36f)
      dark -> Color(0xFF2A1D2E)
      else -> lerp(face, gold, 0.55f)
    }
  val rim = if (main) Color.Transparent else gold.copy(alpha = if (dark) 0.34f else 0.45f)
  Box(
    modifier
      .graphicsLayer { alpha = if (enabled) 1f else 0.45f }
      .jelly(source, down = 0.975f)
      .keycap(source, CircleShape, edge = edge, enabled = enabled, depth = 3.dp)
      .background(face, CircleShape)
      .border(1.dp, rim, CircleShape)
      .clip(CircleShape)
      .clickable(source, null, enabled = enabled, role = Role.Button, onClick = onClick)
      .heightIn(min = height)
      .padding(horizontal = Space.L, vertical = Space.S),
    contentAlignment = Alignment.Center,
  ) {
    Text(
      text,
      fontFamily = songti,
      fontWeight = FontWeight.Bold,
      fontSize = words,
      textAlign = TextAlign.Center,
      color = if (main) colors.onPrimary else MaterialTheme.colorScheme.primary,
    )
  }
}

/** The smaller key used on a slip. */
@Composable
private fun SlipKey(
  text: String,
  modifier: Modifier = Modifier,
  main: Boolean = false,
  enabled: Boolean = true,
  onClick: () -> Unit,
) {
  PaperKey(text, modifier, main = main, enabled = enabled, height = 40.dp, words = 14.sp, onClick = onClick)
}

/** A name written on a gold line. */
@Composable
private fun NameLine(
  value: String,
  modifier: Modifier = Modifier,
  onDone: () -> Unit,
  onChange: (String) -> Unit,
) {
  val gold = stationeryGold()
  val colors = LocalGlass.current
  val written = MaterialTheme.typography.titleMedium.copy(color = colors.ink, fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 17.sp)
  BasicTextField(
    value = value,
    onValueChange = { onChange(it.take(ROOM_TITLE_MAX)) },
    singleLine = true,
    textStyle = written,
    cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
    keyboardActions = KeyboardActions(onDone = { onDone() }),
    modifier = modifier.fillMaxWidth().semantics { contentDescription = "名字" },
    decorationBox = { field ->
      Box(
        Modifier
          .heightIn(min = 38.dp)
          .drawBehind { drawLine(gold, Offset(0f, size.height), Offset(size.width, size.height), strokeWidth = 1.5.dp.toPx()) },
        contentAlignment = Alignment.CenterStart,
      ) {
        if (value.isEmpty()) Text("名字", style = written, color = colors.inkSoft)
        field()
      }
    },
  )
}

/** The keys sit under the line being written on: the whole slip comes above the keyboard, not just the line. */
@Composable
private fun Modifier.aboveKeyboard(): Modifier {
  val whole = remember { BringIntoViewRequester() }
  val keyboard = WindowInsets.ime.getBottom(LocalDensity.current)
  LaunchedEffect(keyboard) {
    if (keyboard == 0) return@LaunchedEffect
    withFrameNanos { }
    whole.bringIntoView()
  }
  return bringIntoViewRequester(whole)
}

/** The key that opened it becomes a slip to write the name on; the keyboard is up at once. */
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
  Column(
    Modifier
      .aboveKeyboard()
      .fillMaxWidth()
      .padding(top = 6.dp, bottom = Space.S)
      .letterPaper()
      .padding(start = 13.dp, end = 13.dp, top = Space.M, bottom = 9.dp),
  ) {
    NameLine(title, Modifier.focusRequester(field), onDone = send) { title = it }
    Row(Modifier.padding(top = 11.dp), horizontalArrangement = Arrangement.spacedBy(Space.S)) {
      SlipKey("取消", Modifier.weight(1f), enabled = !busy, onClick = onCancel)
      SlipKey("开", Modifier.weight(1f), main = true, enabled = title.isNotBlank() && !busy, onClick = send)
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
  val top =
    when (edit) {
      is RoomEdit.Choose -> 11.dp
      is RoomEdit.Rename -> Space.M
      is RoomEdit.Delete -> 10.dp
    }
  val place = if (edit is RoomEdit.Rename) Modifier.aboveKeyboard() else Modifier
  Column(place.fillMaxWidth().padding(top = top, bottom = 9.dp), verticalArrangement = Arrangement.spacedBy(11.dp)) {
    when (edit) {
      is RoomEdit.Choose ->
        Row(horizontalArrangement = Arrangement.spacedBy(Space.S)) {
          val wide = Modifier.weight(1f)
          SlipKey("改名", wide, enabled = !busy) { onEdit(RoomEdit.Rename(edit.key)) }
          SlipKey(if (archived) "恢复" else "归档", wide, enabled = !busy, onClick = onArchive)
          SlipKey("删除", wide, enabled = !busy) { onEdit(RoomEdit.Delete(edit.key)) }
        }
      is RoomEdit.Rename -> {
        var name by remember { mutableStateOf(title.take(ROOM_TITLE_MAX)) }
        val field = remember { FocusRequester() }
        LaunchedEffect(Unit) { field.requestFocus() }
        val changed = name.isNotBlank() && name.trim() != title
        val save = { if (changed && !busy) onRename(name.trim()) }
        NameLine(name, Modifier.focusRequester(field), onDone = save) { name = it }
        Row(horizontalArrangement = Arrangement.spacedBy(Space.S)) {
          SlipKey("取消", Modifier.weight(1f), enabled = !busy) { onEdit(null) }
          SlipKey("保存", Modifier.weight(1f), main = true, enabled = changed && !busy, onClick = save)
        }
      }
      is RoomEdit.Delete -> {
        Text("删掉后找不回来", fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 14.sp, color = MaterialTheme.colorScheme.error)
        Row(horizontalArrangement = Arrangement.spacedBy(Space.S)) {
          SlipKey("取消", Modifier.weight(1f), enabled = !busy) { onEdit(null) }
          SlipKey("删除", Modifier.weight(1f), main = true, enabled = !busy, onClick = onDelete)
        }
      }
    }
  }
}
