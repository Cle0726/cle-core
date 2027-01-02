package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.timetable.Lesson
import ai.openclaw.app.pinkie.timetable.School
import ai.openclaw.app.pinkie.timetable.SchoolAdapter
import ai.openclaw.app.pinkie.timetable.SchoolScripts
import ai.openclaw.app.pinkie.timetable.SchoolStatus
import ai.openclaw.app.pinkie.timetable.Timetable
import ai.openclaw.app.pinkie.timetable.needsSlots
import ai.openclaw.app.pinkie.timetable.parseTime
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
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
import androidx.compose.runtime.CompositionLocalProvider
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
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

/** Eight sections fit one screen when they can; more than that scroll at the same height. */
private const val SECTIONS_A_SCREEN = 8

/** Between these two, and growing with the text size, so that two lines of a name still fit one section. */
internal fun sectionHeightFor(
  room: Dp,
  rows: Int,
  fontScale: Float,
): Dp {
  val scale = fontScale.coerceAtLeast(1f)
  return (room / rows.coerceIn(1, SECTIONS_A_SCREEN)).coerceIn(52.dp * scale, 66.dp * scale)
}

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
  var source by remember { mutableStateOf<Triple<School, SchoolAdapter, String?>?>(null) }
  var panel by remember { mutableStateOf<TimetablePanel?>(null) }
  val chosen = source
  when {
    chosen != null ->
      TimetableImportScreen(
        app = app,
        school = chosen.first,
        adapter = chosen.second,
        initialUrl = chosen.third,
        onBack = { source = null },
        onDone = { needsSetup ->
          source = null
          choosing = false
          panel = if (needsSetup) TimetablePanel.Setup else null
        },
      )
    choosing -> SchoolsScreen(app = app, onBack = { choosing = false }, onPick = { school, adapter, initialUrl -> source = Triple(school, adapter, initialUrl) })
    else ->
      WeekScreen(app = app, panel = panel, onPanel = { panel = it }, onImport = { choosing = true }, onClose = onClose, onReview = {
        // Straight to the school the change came from.
        val last = app.schools.last
        val found =
          SchoolScripts(app.assets).schools().firstOrNull { it.id == last?.id }?.let { school ->
            school.adapters.firstOrNull { it.script == last?.script }?.let { Triple(school, it, null as String?) }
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

  // What was tapped: a panel grows out of it and goes back into it.
  var from by remember { mutableStateOf<GrowFrom?>(null) }
  var moreAt by remember { mutableStateOf(Rect.Zero) }
  val open = { lesson: Lesson, at: GrowFrom ->
    from = at
    onPanel(TimetablePanel.Details(lesson))
  }

  val school by app.schoolWatch.status.collectAsState()
  var head by remember { mutableStateOf(80.dp) }
  val density = LocalDensity.current
  LaunchedEffect(Unit) {
    app.resumeTimetable()
    app.schoolWatch.check()
  }

  BackHandler(onBack = onClose)
  if (saved.courses.isNotEmpty()) AskForReminders()
  Box(modifier = Modifier.fillMaxSize()) {
    Backdrop(modifier = Modifier.hazeSource(behind), charm = false) {
      Column(modifier = Modifier.fillMaxSize().statusBarsPadding().padding(top = head)) {
        if (saved.courses.isEmpty()) {
          // Low on the page: the middle belongs to the picture.
          Column(modifier = Modifier.fillMaxSize().navigationBarsPadding().padding(start = 28.dp, end = 28.dp, bottom = 72.dp), verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.Bottom)) {
            if (school.checking) {
              Text(
                "正在找课表…",
                style = MaterialTheme.typography.bodyMedium,
                color = LocalGlass.current.inkSoft,
                modifier =
                  Modifier
                    .fillMaxWidth()
                    .clip(Radii.cell)
                    .background(LocalGlass.current.cell)
                    .padding(horizontal = 16.dp, vertical = 12.dp),
              )
            }
            MainPill(text = "从学校导入", modifier = Modifier.fillMaxWidth(), onClick = onImport)
          }
        } else {
          BoxWithConstraints(Modifier.fillMaxSize()) {
            val viewport = maxHeight
            var above by remember { mutableStateOf(0.dp) }
            Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(Space.M)) {
              Column(
                modifier = Modifier.onSizeChanged { above = with(density) { it.height.toDp() } },
                verticalArrangement = Arrangement.spacedBy(Space.M),
              ) {
                saved.next(now)?.let { lesson -> NextLessonCard(lesson, now) { at -> open(lesson, at) } }
                WeekSwitch(week = week, thisWeek = thisWeek, last = timetable.totalWeeks) { week = it }
              }
              WeekGrid(timetable = timetable, week = week, today = today, room = viewport - above - Space.M, onOpen = open)
            }
          }
        }
      }
    }
    Row(
      modifier =
        Modifier
          .fillMaxWidth()
          .safeDrawingPadding()
          .onSizeChanged { head = with(density) { it.height.toDp() } }
          .padding(horizontal = 16.dp)
          .heightIn(min = 72.dp)
          .padding(vertical = Space.XS),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
      RoundButton(PocketGlyph.KeyboardArrowLeft, "返回", behind, onClick = onClose)
      Column(modifier = Modifier.weight(1f)) {
        PageTitle("课表", "Classes")
        val setup = !school.lostSignIn && !school.changed && saved.courses.isNotEmpty() && (saved.semesterStart == null || saved.needsSlots())
        val subtitle = if (setup) "补全上课时间" else school.line(empty = saved.courses.isEmpty())
        subtitle?.let { line ->
          Text(
            line,
            style = MaterialTheme.typography.labelMedium,
            color = if (setup || school.lostSignIn || school.changed) MaterialTheme.colorScheme.primary else LocalGlass.current.inkSoft,
            modifier =
              Modifier.clickable(enabled = setup || school.lostSignIn || school.changed) {
                when {
                  setup -> onPanel(TimetablePanel.Setup)
                  school.lostSignIn -> onImport()
                  else -> onReview()
                }
              },
          )
        }
      }
      Box(Modifier.onGloballyPositioned { moreAt = it.boundsInWindow() }) {
        RoundButton(PocketGlyph.MoreHoriz, "更多", behind) {
          from = GrowFrom(moreAt, moreAt.height / 2f)
          onPanel(TimetablePanel.More)
        }
      }
    }
    CompositionLocalProvider(LocalGrowFrom provides from) {
      TimetablePanels(store = app.timetable, panel = panel, today = today, behind = behind, onPanel = onPanel, onImport = onImport)
    }
  }
}

private fun SchoolStatus.line(empty: Boolean = false): String? =
  when {
    lostSignIn -> "教务系统要重新登录"
    changed -> "课表有变动，点这里核对"
    checking -> if (empty) "后台正在自动找课表…" else "正在更新…"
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
  onClick: (GrowFrom) -> Unit,
) {
  val colors = LocalGlass.current
  val underWay = lesson.startsAt?.isAfter(now) == false
  val day =
    when (lesson.date) {
      now.toLocalDate() -> "今天"
      now.toLocalDate().plusDays(1) -> "明天"
      else -> dayName(lesson.date)
    }
  val gold = stationeryGold()
  val wine = MaterialTheme.colorScheme.primary
  Row(
    modifier =
      Modifier
        .fillMaxWidth()
        .height(IntrinsicSize.Min)
        .letterEntry(onClick)
        .letterPaper(),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Column(modifier = Modifier.weight(1f).padding(horizontal = 20.dp, vertical = Space.L), verticalArrangement = Arrangement.spacedBy(Space.XS)) {
      Text(if (underWay) "正在上课" else "下一节 · $day ${lesson.start ?: ""}", fontFamily = songti, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge, letterSpacing = 1.sp, color = wine)
      Text(lesson.room.ifBlank { lesson.course.name }, fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 24.sp, lineHeight = 32.sp, color = colors.ink)
      val who = listOf(if (lesson.room.isNotBlank()) lesson.course.name else "", lesson.course.teacher).filter { it.isNotBlank() }.joinToString(" · ")
      if (who.isNotEmpty()) Text(who, style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
    }
    Column(
      Modifier
        .fillMaxHeight()
        .width(76.dp)
        .drawBehind {
          val dash = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 4.dp.toPx()))
          drawLine(gold.copy(alpha = 0.55f), Offset(0f, Space.S.toPx()), Offset(0f, size.height - Space.S.toPx()), 1.dp.toPx(), pathEffect = dash)
        },
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.Center,
    ) {
      Text("${lesson.date.dayOfMonth}", fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 28.sp, lineHeight = 34.sp, color = wine)
      Text(dayName(lesson.date), style = MaterialTheme.typography.labelMedium, color = colors.inkSoft)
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
    val wine = MaterialTheme.colorScheme.primary
    IconButton(onClick = { onWeek(week - 1) }, enabled = week > 1) {
      Icon(PocketGlyph.KeyboardArrowLeft, contentDescription = "上一周", tint = wine.copy(alpha = if (week > 1) 1f else 0.32f))
    }
    Text(
      if (week == thisWeek) "第 $week 周 · 本周" else "第 $week 周",
      style = MaterialTheme.typography.titleMedium,
      fontFamily = songti,
      fontWeight = FontWeight.Bold,
      textAlign = TextAlign.Center,
      modifier =
        Modifier
          .clip(CircleShape)
          .clickable(onClickLabel = "回到本周") { onWeek(thisWeek) }
          .width(148.dp)
          .padding(vertical = 8.dp),
    )
    IconButton(onClick = { onWeek(week + 1) }, enabled = week < last) {
      Icon(PocketGlyph.KeyboardArrowRight, contentDescription = "下一周", tint = wine.copy(alpha = if (week < last) 1f else 0.32f))
    }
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
  room: Dp,
  onOpen: (Lesson, GrowFrom) -> Unit,
) {
  val dates = timetable.datesOf(week).orEmpty()
  val lessons = dates.associateWith { date -> timetable.lessonsOn(date).map { it to rowsOf(it, timetable) } }
  val off = dates.associateWith { date -> timetable.cancelledOn(date).map { it to rowsOf(it, timetable) } }
  // The weekend takes room only when something happens on it.
  val shown = dates.filter { date -> date.dayOfWeek.value <= 5 || timetable.courses.any { it.day >= 6 } || lessons[date].orEmpty().isNotEmpty() }
  val slots = timetable.slotsOn(dates.firstOrNull() ?: today)
  val names = timetable.courses.map { it.name }.distinct()
  // Evenings with no class anywhere in the term are left off, so eight sections close the sheet on one screen.
  val used = (lessons.values + off.values).flatten().map { it.second.last } + timetable.courses.mapNotNull { it.to ?: it.from }
  val rows = maxOf(used.maxOrNull() ?: 0, (slots.maxOfOrNull { it.number } ?: 0).coerceAtMost(SECTIONS_A_SCREEN), 1)
  val band = MaterialTheme.colorScheme.primary.copy(alpha = 0.12f)
  val density = LocalDensity.current
  var heads by remember { mutableStateOf(44.dp) }
  // Wide enough for "10:00" when the text is set large.
  val side = numbers * density.fontScale.coerceIn(1f, 1.3f)
  val below = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding() + Space.L
  // What is left for the sections once the day names and the sheet's own margins are taken off.
  val section = sectionHeightFor(room - below - heads - Space.S * 2, rows, density.fontScale)
  val sheet =
    Modifier
      .fillMaxWidth()
      .padding(bottom = below)
      .letterPaper()
      .padding(horizontal = Space.XS, vertical = Space.S)
  Column(modifier = sheet) {
    Row(modifier = Modifier.fillMaxWidth().onSizeChanged { heads = with(density) { it.height.toDp() } }.padding(bottom = Space.XS)) {
      Box(Modifier.width(side))
      shown.forEach { date -> DayHead(date, date == today) }
    }
    Row(modifier = Modifier.fillMaxWidth().height(section * rows)) {
      Column(modifier = Modifier.width(side)) {
        (1..rows).forEach { row -> SectionHead(row, slots.firstOrNull { it.number == row }?.start, section) }
      }
      shown.forEach { date ->
        val column = Modifier.weight(1f).fillMaxHeight().padding(horizontal = 1.5.dp)
        Box(modifier = if (date == today) column.background(band, Radii.paper) else column) {
          sideBySide(lessons[date].orEmpty() + off[date].orEmpty()).forEach { group ->
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
              group.forEach { (lesson, covers) -> LessonCell(lesson, covers, section, tint = names.indexOf(lesson.course.name), off = off[date].orEmpty().any { it.first == lesson }) { at -> onOpen(lesson, at) } }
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
  val ink = if (today) LocalGlass.current.onPrimary else LocalGlass.current.inkSoft
  val face = Modifier.weight(1f).padding(horizontal = 1.5.dp)
  Column(
    modifier = (if (today) face.background(MaterialTheme.colorScheme.primary, Radii.paper) else face).padding(vertical = Space.XS),
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    Text(dayName(date).removePrefix("周"), style = MaterialTheme.typography.labelMedium, fontFamily = songti, fontWeight = FontWeight.Bold, color = ink)
    Text("${date.monthValue}/${date.dayOfMonth}", fontSize = 11.sp, lineHeight = 14.sp, color = ink)
  }
}

@Composable
private fun SectionHead(
  row: Int,
  start: String?,
  section: Dp,
) {
  Column(modifier = Modifier.fillMaxWidth().height(section), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
    Text("$row", style = MaterialTheme.typography.labelMedium, color = LocalGlass.current.ink)
    if (start != null) Text(start, fontSize = 9.sp, lineHeight = 12.sp, color = LocalGlass.current.inkSoft, maxLines = 1)
  }
}

private val numbers = 30.dp

// Blue, rose, leaf, lilac, sand and sea: the cell, the edge along its top, and the cell after dark.
private val dayTints = listOf(0xFFD6E1EE, 0xFFEED6DB, 0xFFDBEDD4, 0xFFDFD6EF, 0xFFECDFD3, 0xFFD5E9EE).map(::Color)
private val tintEdges = listOf(0xFF7FA3C8, 0xFFC4808F, 0xFF8FBF7E, 0xFF9A84C9, 0xFFBE9B80, 0xFF7FB5C2).map(::Color)
private val nightTints = listOf(0xFF3E4F63, 0xFF63404A, 0xFF46603F, 0xFF4E4068, 0xFF5E4D41, 0xFF385863).map(::Color)

@Composable
private fun RowScope.LessonCell(
  lesson: Lesson,
  covers: IntRange,
  section: Dp,
  tint: Int,
  off: Boolean,
  onClick: (GrowFrom) -> Unit,
) {
  val tints = if (isSystemInDarkTheme()) nightTints else dayTints
  val first =
    when (PinkieSkin.light) {
      Light.Folio -> 0
      Light.Mist -> 3
      Light.Pine -> 5
      Light.Iris -> 1
    }
  val at = (tint.coerceAtLeast(0) + first) % tints.size
  val ink = LocalGlass.current.ink
  val line = if (off) TextDecoration.LineThrough else null
  Column(
    modifier =
      Modifier
        .weight(1f)
        .offset(y = section * (covers.first - 1))
        .height(section * (covers.last - covers.first + 1))
        .padding(vertical = 1.5.dp)
        .alpha(if (off) 0.45f else 1f)
        .letterEntry(onClick)
        .clip(RoundedCornerShape(3.dp))
        .background(tints[at])
        .drawBehind { drawRect(tintEdges[at], size = size.copy(height = 2.dp.toPx())) }
        .padding(horizontal = 5.dp, vertical = 6.dp),
    verticalArrangement = Arrangement.spacedBy(2.dp),
  ) {
    Text(lesson.course.name, color = ink, fontFamily = songti, fontSize = 12.sp, lineHeight = 15.sp, fontWeight = FontWeight.Bold, textDecoration = line, maxLines = if (covers.first == covers.last) 2 else 4, overflow = TextOverflow.Ellipsis)
    // With large text a column is narrower than "教三-201", and line breaking keeps "-201" with the
    // character before it: let it break after the hyphen instead of inside the number.
    val room = if (LocalDensity.current.fontScale > 1.1f) lesson.room.replace("-", "-\u200B") else lesson.room
    Text(room, color = ink.copy(alpha = 0.82f), fontSize = 11.sp, lineHeight = 14.sp, textDecoration = line, maxLines = if (covers.first == covers.last) 1 else 3, overflow = TextOverflow.Ellipsis)
  }
}
