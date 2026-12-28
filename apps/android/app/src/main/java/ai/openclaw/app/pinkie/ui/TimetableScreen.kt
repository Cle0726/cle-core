package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.timetable.Lesson
import ai.openclaw.app.pinkie.timetable.School
import ai.openclaw.app.pinkie.timetable.SchoolAdapter
import ai.openclaw.app.pinkie.timetable.SchoolScripts
import ai.openclaw.app.pinkie.timetable.SchoolStatus
import ai.openclaw.app.pinkie.timetable.Timetable
import ai.openclaw.app.pinkie.timetable.parseTime
import android.graphics.BitmapFactory
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId

private const val CLOCK_MS = 20_000L

/** Grows with the text size chosen on the phone, so that two lines of a name still fit one section. */
private val sectionHeight: Dp
  @Composable get() = 66.dp * LocalDensity.current.fontScale.coerceAtLeast(1f)

internal val dayNames = listOf("周一", "周二", "周三", "周四", "周五", "周六", "周日")

internal fun dayName(date: LocalDate): String = dayNames[date.dayOfWeek.value - 1]

internal fun dateText(date: LocalDate): String = "${date.monthValue}月${date.dayOfMonth}日"

/** What lies over the timetable. */
internal sealed interface TimetablePanel {
  data object More : TimetablePanel

  data object Setup : TimetablePanel

  data object NewCourse : TimetablePanel

  data class Details(
    val lesson: Lesson,
  ) : TimetablePanel

  data class Edit(
    val lesson: Lesson,
  ) : TimetablePanel

  data class Move(
    val lesson: Lesson,
  ) : TimetablePanel
}

/** The user's classes. Everything here works without the network and without the computer. */
@Composable
internal fun TimetableScreen(
  app: NodeApp,
  onClose: () -> Unit,
) {
  var choosing by remember { mutableStateOf(false) }
  var source by remember { mutableStateOf<Pair<School, SchoolAdapter>?>(null) }
  var panel by remember { mutableStateOf<TimetablePanel?>(null) }
  val chosen = source
  when {
    chosen != null ->
      TimetableImportScreen(
        app = app,
        school = chosen.first,
        adapter = chosen.second,
        onBack = { source = null },
        onDone = { needsSetup ->
          source = null
          choosing = false
          panel = if (needsSetup) TimetablePanel.Setup else null
        },
      )
    choosing -> SchoolsScreen(app = app, onBack = { choosing = false }, onPick = { school, adapter -> source = school to adapter })
    else ->
      WeekScreen(app = app, panel = panel, onPanel = { panel = it }, onImport = { choosing = true }, onClose = onClose, onReview = {
        // Straight to the school the change came from.
        val last = app.schools.last
        val found =
          SchoolScripts(app.assets).schools().firstOrNull { it.id == last?.id }?.let { school ->
            school.adapters.firstOrNull { it.script == last?.script }?.let { school to it }
          }
        if (found != null) source = found else choosing = true
      })
  }
}

@Composable
private fun WeekScreen(
  app: NodeApp,
  panel: TimetablePanel?,
  onPanel: (TimetablePanel?) -> Unit,
  onImport: () -> Unit,
  onClose: () -> Unit,
  onReview: () -> Unit,
) {
  val saved by app.timetable.state.collectAsState()
  val now by produceState(LocalDateTime.now()) {
    while (true) {
      delay(CLOCK_MS)
      value = LocalDateTime.now()
    }
  }
  val today = now.toLocalDate()
  // Until the user says which week it is, the classes still show, as the first week.
  val timetable = if (saved.weekOf(today) == null) saved.startingSo(1, today) else saved
  val thisWeek = (timetable.weekOf(today) ?: 1).coerceIn(1, timetable.totalWeeks)
  var week by remember(thisWeek) { mutableStateOf(thisWeek) }
  val behind = rememberHazeState()

  val school by app.schoolWatch.status.collectAsState()
  LaunchedEffect(Unit) {
    app.resumeTimetable()
    app.schoolWatch.check()
  }

  BackHandler(onBack = onClose)
  if (saved.courses.isNotEmpty()) AskForReminders()
  Box(modifier = Modifier.fillMaxSize()) {
    Backdrop(modifier = Modifier.hazeSource(behind)) {
      if (saved.courses.isNotEmpty()) QuietMargin()
      Column(modifier = Modifier.fillMaxSize().statusBarsPadding().padding(top = 68.dp)) {
        if (saved.courses.isEmpty()) {
          // Low on the page: the middle belongs to the picture.
          Column(modifier = Modifier.fillMaxSize().navigationBarsPadding().padding(start = 28.dp, end = 28.dp, bottom = 72.dp), verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.Bottom)) {
            MainPill(text = "从学校导入", modifier = Modifier.fillMaxWidth(), onClick = onImport)
            QuietPill(text = "手动加课", modifier = Modifier.fillMaxWidth()) { onPanel(TimetablePanel.NewCourse) }
          }
        } else {
          Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            saved.next(now)?.let { lesson -> NextLessonCard(lesson, now) { onPanel(TimetablePanel.Details(lesson)) } }
            WeekSwitch(week = week, thisWeek = thisWeek, last = timetable.totalWeeks) { week = it }
            WeekGrid(timetable = timetable, week = week, today = today) { onPanel(TimetablePanel.Details(it)) }
          }
        }
      }
    }
    Row(
      modifier =
        Modifier
          .fillMaxWidth()
          .safeDrawingPadding()
          .padding(horizontal = 16.dp)
          .height(64.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
      RoundButton(PocketGlyph.KeyboardArrowLeft, "返回", behind, onClick = onClose)
      Column(modifier = Modifier.weight(1f)) {
        Text("课表", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
        school.line()?.let { line ->
          Text(
            line,
            style = MaterialTheme.typography.labelMedium,
            color = if (school.lostSignIn || school.changed) MaterialTheme.colorScheme.primary else LocalGlass.current.inkSoft,
            modifier = Modifier.clickable(enabled = school.lostSignIn || school.changed, onClick = if (school.lostSignIn) onImport else onReview),
          )
        }
      }
      RoundButton(PocketGlyph.MoreHoriz, "更多", behind) { onPanel(TimetablePanel.More) }
    }
    TimetablePanels(store = app.timetable, panel = panel, today = today, behind = behind, onPanel = onPanel, onImport = onImport)
  }
}

/** Behind the section numbers the picture fades into its own paper colour, so that they stay readable. */
@Composable
private fun QuietMargin() {
  val dark = isSystemInDarkTheme()
  val light = PinkieSkin.light
  val resources = LocalContext.current.resources
  // The colour of the paper at each height, taken from a stretch where nothing is painted.
  val paper =
    remember(light) {
      val small = BitmapFactory.decodeResource(resources, light.artwork, BitmapFactory.Options().apply { inSampleSize = 32 })
      Brush.verticalGradient(List(small.height) { Color(small.getPixel(small.width * 35 / 100, it)) })
    }
  val under = Brush.verticalGradient(light.stops(dark))
  Box(
    Modifier
      .fillMaxSize()
      .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
      .drawBehind {
        // The same two layers as the backdrop, so that no edge shows where the wash ends.
        drawRect(under)
        drawRect(paper, alpha = if (dark) 0.105f else 1f)
        val fade = Brush.horizontalGradient(0f to Color.Black.copy(alpha = 0.94f), 0.6f to Color.Black.copy(alpha = 0.82f), 1f to Color.Transparent, endX = 84.dp.toPx())
        drawRect(fade, blendMode = BlendMode.DstIn)
      },
  )
}

private fun SchoolStatus.line(): String? =
  when {
    lostSignIn -> "教务系统要重新登录"
    changed -> "课表有变动，点这里核对"
    checking -> "正在更新…"
    checkedAt == 0L -> null
    else -> {
      val at = Instant.ofEpochMilli(checkedAt).atZone(ZoneId.systemDefault())
      val hour = "%02d:%02d".format(at.hour, at.minute)
      if (at.toLocalDate() == LocalDate.now()) "$hour 更新" else "${dateText(at.toLocalDate())} $hour 更新"
    }
  }

/** Where to be next, in the largest type on the page. */
@Composable
internal fun NextLessonCard(
  lesson: Lesson,
  now: LocalDateTime,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  val underWay = lesson.startsAt?.isAfter(now) == false
  val day =
    when (lesson.date) {
      now.toLocalDate() -> "今天"
      now.toLocalDate().plusDays(1) -> "明天"
      else -> dayName(lesson.date)
    }
  Row(
    modifier =
      Modifier
        .fillMaxWidth()
        .clip(Radii.card)
        .background(colors.cell)
        .clickable(onClick = onClick)
        .padding(horizontal = 20.dp, vertical = 16.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(16.dp),
  ) {
    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
      Text(if (underWay) "正在上课" else "下一节 · $day ${lesson.start ?: ""}", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
      Text(lesson.room.ifBlank { lesson.course.name }, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
      if (lesson.room.isNotBlank()) Text(lesson.course.name, style = MaterialTheme.typography.bodyMedium, color = colors.inkSoft)
    }
  }
}

@Composable
private fun WeekSwitch(
  week: Int,
  thisWeek: Int,
  last: Int,
  onWeek: (Int) -> Unit,
) {
  Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
    IconButton(onClick = { onWeek(week - 1) }, enabled = week > 1) { Icon(PocketGlyph.KeyboardArrowLeft, contentDescription = "上一周") }
    Text(
      if (week == thisWeek) "第 $week 周 · 本周" else "第 $week 周",
      style = MaterialTheme.typography.titleMedium,
      fontWeight = FontWeight.SemiBold,
      textAlign = TextAlign.Center,
      modifier =
        Modifier
          .clip(CircleShape)
          .clickable(onClickLabel = "回到本周") { onWeek(thisWeek) }
          .width(148.dp)
          .padding(vertical = 8.dp),
    )
    IconButton(onClick = { onWeek(week + 1) }, enabled = week < last) { Icon(PocketGlyph.KeyboardArrowRight, contentDescription = "下一周") }
  }
}

/** Which rows of the grid a class covers; one with its own time takes the sections it overlaps. */
internal fun rowsOf(
  lesson: Lesson,
  timetable: Timetable,
): IntRange {
  val from = lesson.from
  if (from != null) return from..maxOf(from, lesson.to ?: from)
  val start = lesson.start ?: return 1..1
  val end = lesson.end ?: start.plusMinutes(45)
  val touched =
    timetable
      .slotsOn(lesson.date)
      .filter { slot -> parseTime(slot.end)?.isAfter(start) == true && parseTime(slot.start)?.isBefore(end) == true }
      .map { it.number }
  if (touched.isNotEmpty()) return touched.min()..touched.max()
  // Between or after the sections: beside the nearest earlier one.
  val before = timetable.slotsOn(lesson.date).filter { parseTime(it.start)?.isAfter(start) == false }
  val row = before.maxOfOrNull { it.number } ?: 1
  return row..row
}

/** Classes that overlap, together, so that none hides another. */
internal fun sideBySide(lessons: List<Pair<Lesson, IntRange>>): List<List<Pair<Lesson, IntRange>>> {
  val groups = mutableListOf<MutableList<Pair<Lesson, IntRange>>>()
  lessons.sortedBy { it.second.first }.forEach { item ->
    val group = groups.lastOrNull()?.takeIf { open -> open.maxOf { it.second.last } >= item.second.first }
    if (group == null) groups += mutableListOf(item) else group += item
  }
  return groups
}

@Composable
private fun WeekGrid(
  timetable: Timetable,
  week: Int,
  today: LocalDate,
  onOpen: (Lesson) -> Unit,
) {
  val dates = timetable.datesOf(week).orEmpty()
  val lessons = dates.associateWith { date -> timetable.lessonsOn(date).map { it to rowsOf(it, timetable) } }
  val off = dates.associateWith { date -> timetable.cancelledOn(date).map { it to rowsOf(it, timetable) } }
  // The weekend takes room only when something happens on it.
  val shown = dates.filter { date -> date.dayOfWeek.value <= 5 || timetable.courses.any { it.day >= 6 } || lessons[date].orEmpty().isNotEmpty() }
  val slots = timetable.slotsOn(dates.firstOrNull() ?: today)
  val names = timetable.courses.map { it.name }.distinct()
  val rows = maxOf(slots.maxOfOrNull { it.number } ?: 0, (lessons.values + off.values).flatten().maxOfOrNull { it.second.last } ?: 0, 1)
  Column(modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 24.dp)) {
    Row(modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp)) {
      Box(Modifier.width(38.dp))
      shown.forEach { date -> DayHead(date, date == today) }
    }
    Row(modifier = Modifier.fillMaxWidth().height(sectionHeight * rows)) {
      Column(modifier = Modifier.width(38.dp)) {
        (1..rows).forEach { row -> SectionHead(row, slots.firstOrNull { it.number == row }?.start) }
      }
      shown.forEach { date ->
        Box(modifier = Modifier.weight(1f).fillMaxHeight().padding(horizontal = 1.5.dp)) {
          sideBySide(lessons[date].orEmpty() + off[date].orEmpty()).forEach { group ->
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
              group.forEach { (lesson, covers) -> LessonCell(lesson, covers, tint = names.indexOf(lesson.course.name), off = off[date].orEmpty().any { it.first == lesson }) { onOpen(lesson) } }
            }
          }
        }
      }
    }
  }
}

@Composable
private fun RowScope.DayHead(
  date: LocalDate,
  today: Boolean,
) {
  val ink = if (today) MaterialTheme.colorScheme.primary else LocalGlass.current.inkSoft
  Column(modifier = Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
    Text(dayName(date), style = MaterialTheme.typography.labelMedium, fontWeight = if (today) FontWeight.Bold else FontWeight.Medium, color = ink)
    Text("${date.monthValue}/${date.dayOfMonth}", fontSize = 11.sp, lineHeight = 14.sp, color = ink)
  }
}

@Composable
private fun SectionHead(
  row: Int,
  start: String?,
) {
  Column(modifier = Modifier.fillMaxWidth().height(sectionHeight), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
    Text("$row", style = MaterialTheme.typography.labelMedium, color = LocalGlass.current.ink)
    if (start != null) Text(start, fontSize = 11.sp, lineHeight = 14.sp, color = LocalGlass.current.inkSoft)
  }
}

private val dayTints = listOf(0xFFF9C6D9, 0xFFDCD2F7, 0xFFFFDCC4, 0xFFCBE9DA, 0xFFCADFF7, 0xFFF8E6B0).map(::Color)
private val nightTints = listOf(0xFF6B2F4C, 0xFF453A70, 0xFF6B4530, 0xFF2C5747, 0xFF2D4A6B, 0xFF5E5024).map(::Color)

@Composable
private fun RowScope.LessonCell(
  lesson: Lesson,
  covers: IntRange,
  tint: Int,
  off: Boolean,
  onClick: () -> Unit,
) {
  val tints = if (isSystemInDarkTheme()) nightTints else dayTints
  val line = if (off) TextDecoration.LineThrough else null
  Column(
    modifier =
      Modifier
        .weight(1f)
        .offset(y = sectionHeight * (covers.first - 1))
        .height(sectionHeight * (covers.last - covers.first + 1))
        .padding(vertical = 1.5.dp)
        .alpha(if (off) 0.45f else 1f)
        .clip(RoundedCornerShape(12.dp))
        .background(tints[tint % tints.size])
        .clickable(onClick = onClick)
        .padding(horizontal = 5.dp, vertical = 6.dp),
    verticalArrangement = Arrangement.spacedBy(2.dp),
  ) {
    Text(lesson.course.name, fontSize = 12.sp, lineHeight = 15.sp, fontWeight = FontWeight.SemiBold, textDecoration = line, maxLines = if (covers.first == covers.last) 2 else 4, overflow = TextOverflow.Ellipsis)
    Text(lesson.room, fontSize = 11.sp, lineHeight = 14.sp, textDecoration = line, maxLines = if (covers.first == covers.last) 1 else 3, overflow = TextOverflow.Ellipsis)
  }
}
