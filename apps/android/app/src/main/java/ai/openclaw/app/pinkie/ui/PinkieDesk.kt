package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.pinkie.PinkieLiveScreen
import ai.openclaw.app.pinkie.PinkieViewSize
import ai.openclaw.app.pinkie.timetable.Lesson
import ai.openclaw.app.pinkie.timetable.Timetable
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Image
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter

/** Not the class already under way. Use the adjusted date, time and room, not the weekly template. */
internal fun Timetable.upcoming(now: LocalDateTime): Lesson? =
  (0L..7L).firstNotNullOfOrNull { ahead ->
    lessonsOn(now.toLocalDate().plusDays(ahead)).firstOrNull { it.startsAt?.isAfter(now) == true }
  }

internal fun showDesk(
  folded: Boolean,
  waiting: Boolean,
  room: Boolean,
): Boolean = room && !folded && !waiting

@Composable
internal fun Desk(
  live: PinkieLiveScreen,
  connected: Boolean,
  watching: Boolean,
  expanded: Boolean,
  task: String?,
  table: Timetable,
  onSchedule: () -> Unit,
  onSessions: () -> Unit,
  onFold: (Boolean) -> Unit,
  onOpen: () -> Unit,
  onTakeOver: () -> Unit,
) {
  val state by live.state.collectAsState()
  val open = connected && state.available
  val shape = RoundedCornerShape(30.dp)
  val colors = LocalGlass.current
  val haptics = LocalHapticFeedback.current
  var pull by remember(expanded) { mutableFloatStateOf(0f) }
  val fold = {
    haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
    onFold(expanded)
  }
  Column(
    modifier = Modifier.widthIn(max = 480.dp).fillMaxWidth().padding(horizontal = 14.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    Column(
      modifier =
        Modifier
          .fillMaxWidth()
          .graphicsLayer { translationY = pull }
          .shadow(10.dp, shape, ambientColor = colors.shadow, spotColor = colors.shadow)
          .clip(shape)
          .background(colors.glass)
          .border(1.dp, glassRim(colors), shape)
          .animateContentSize(spring(dampingRatio = 0.88f, stiffness = 520f))
          .pointerInput(expanded) {
            var travel = 0f
            detectVerticalDragGestures(
              onDragStart = { travel = 0f },
              onDragCancel = { pull = 0f },
              onDragEnd = {
                pull = 0f
                if ((if (expanded) -travel else travel) > 32.dp.toPx()) fold()
              },
            ) { change, by ->
              change.consume()
              travel += by
              val limit = 18.dp.toPx()
              pull = (travel * 0.22f).coerceIn(-limit, limit)
            }
          },
    ) {
      if (expanded) {
        DeskPicture(live, open, watching, connected && state.rev > 0, state.working != null && state.control == null, onOpen)
      }
      Row(
        modifier = Modifier.padding(start = 8.dp, end = 9.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        val foldPress = remember { MutableInteractionSource() }
        Row(
          modifier =
            Modifier
              .weight(1f)
              .heightIn(min = 44.dp)
              .jelly(foldPress, down = 0.96f)
              .clip(CircleShape)
              .clickable(interactionSource = foldPress, indication = LocalIndication.current, onClickLabel = "对话列表", onClick = onSessions)
              .padding(horizontal = 10.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          StatusDot(connected)
          Text(
            when {
              !connected -> "正在连接电脑"
              state.control != null || state.working != null -> liveLabel(state)
              else -> task ?: "电脑在线"
            },
            modifier = Modifier.weight(1f),
            style = MaterialTheme.typography.titleSmall,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
          Icon(PocketGlyph.KeyboardArrowRight, null, Modifier.size(14.dp), tint = colors.inkSoft)
        }
        val source = remember { MutableInteractionSource() }
        val take = rememberPoke(if (state.control?.mine == true) onOpen else onTakeOver)
        Row(
          modifier =
            Modifier
              .then(take.modifier)
              .jelly(source, down = 0.9f)
              .clip(CircleShape)
              .background(if (open) colors.primary else colors.fill)
              .clickable(interactionSource = source, indication = LocalIndication.current, enabled = open, onClick = take.click)
              .heightIn(min = 44.dp)
              .padding(horizontal = 14.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
          Icon(PocketGlyph.Hand, null, Modifier.size(18.dp), tint = if (open) colors.onPrimary else colors.inkSoft)
          Text(if (state.control?.mine == true) "继续操作" else "接管", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = if (open) colors.onPrimary else colors.inkSoft)
        }
        val collapse = remember { MutableInteractionSource() }
        IconButton(onClick = fold, interactionSource = collapse, modifier = Modifier.size(44.dp).jelly(collapse)) {
          Icon(if (expanded) PocketGlyph.KeyboardArrowUp else PocketGlyph.KeyboardArrowDown, if (expanded) "收起电脑" else "展开电脑", Modifier.size(19.dp), tint = colors.inkSoft)
        }
      }
    }
    if (expanded) NextClass(table, onSchedule)
  }
}

/** Only this leaf observes new JPEGs. A covered screen never starts a second subscription. */
@Composable
private fun DeskPicture(
  live: PinkieLiveScreen,
  open: Boolean,
  watching: Boolean,
  known: Boolean,
  operating: Boolean,
  onOpen: () -> Unit,
) {
  val frame by live.frame.collectAsState()
  val picture = rememberPicture(if (open) frame else null)
  LaunchedEffect(open, watching, operating) {
    if (open && watching) live.followScreen(PinkieViewSize.SMALL, gapMs = if (operating) 0L else 2500L)
  }
  val source = remember { MutableInteractionSource() }
  Box(
    modifier =
      Modifier
        .fillMaxWidth()
        .padding(start = 5.dp, end = 5.dp, top = 5.dp)
        .jelly(source, down = 0.98f)
        .clip(RoundedCornerShape(25.dp))
        .background(Color(0xFF132134))
        .aspectRatio(1.6f)
        .clickable(interactionSource = source, indication = LocalIndication.current, enabled = open, onClickLabel = "放大画面", onClick = onOpen),
    contentAlignment = Alignment.Center,
  ) {
    when {
      open && frame != null && picture != null -> Image(bitmap = picture, contentDescription = "电脑画面", contentScale = ContentScale.Fit, modifier = Modifier.fillMaxSize())
      known && !open -> Text("这台电脑没有开放画面。", style = MaterialTheme.typography.bodyMedium, color = Color.White)
      else -> Text(if (open) "正在获取画面…" else "正在连接电脑", style = MaterialTheme.typography.bodyMedium, color = Color.White)
    }
    // The desktop has already drawn its pointer at the real screen or window coordinates.
  }
}

@Composable
private fun NextClass(
  table: Timetable,
  onSchedule: () -> Unit,
) {
  if (table.courses.isEmpty()) return
  val now by produceState(LocalDateTime.now()) {
    while (true) {
      value = LocalDateTime.now()
      delay((60L - value.second) * 1000L)
    }
  }
  val lesson = remember(now, table) { table.upcoming(now) } ?: return
  val date =
    when (lesson.date) {
      now.toLocalDate() -> "下节"
      now.toLocalDate().plusDays(1) -> "明天"
      else -> lesson.date.format(DateTimeFormatter.ofPattern("M/d"))
    }
  Row(
    Modifier
      .fillMaxWidth()
      .heightIn(min = 44.dp)
      .clip(CircleShape)
      .background(LocalGlass.current.glass)
      .clickable(onClickLabel = "打开课表", onClick = onSchedule)
      .padding(horizontal = 12.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    Icon(PocketGlyph.CalendarMonth, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.primary)
    Text("$date ${lesson.start}", style = MaterialTheme.typography.labelLarge)
    Text(lesson.course.name, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
    Text(lesson.room, Modifier.widthIn(max = 108.dp), style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
  }
}
