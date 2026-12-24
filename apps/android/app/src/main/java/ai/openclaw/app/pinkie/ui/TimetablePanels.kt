package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.pinkie.timetable.Course
import ai.openclaw.app.pinkie.timetable.DayChange
import ai.openclaw.app.pinkie.timetable.Lesson
import ai.openclaw.app.pinkie.timetable.TimeSlot
import ai.openclaw.app.pinkie.timetable.Timetable
import ai.openclaw.app.pinkie.timetable.TimetableStore
import ai.openclaw.app.pinkie.timetable.parseTime
import ai.openclaw.app.pinkie.timetable.parseWeeks
import ai.openclaw.app.pinkie.timetable.usualSlots
import ai.openclaw.app.pinkie.timetable.weeksText
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState
import java.time.LocalDate
import java.util.UUID

@Composable
internal fun TimetablePanels(
  store: TimetableStore,
  panel: TimetablePanel?,
  today: LocalDate,
  behind: HazeState,
  onPanel: (TimetablePanel?) -> Unit,
  onImport: () -> Unit,
) {
  val timetable by store.state.collectAsState()
  val close = { onPanel(null) }

  fun save(change: (Timetable) -> Timetable) {
    store.update(change)
    close()
  }

  when (panel) {
    null -> Unit
    TimetablePanel.More ->
      GlassSheet(behind = behind, onClose = close, title = "课表") {
        GlassGroup {
          PanelRow("从学校导入") {
            close()
            onImport()
          }
          GroupLine()
          PanelRow("手动加课") { onPanel(TimetablePanel.NewCourse) }
          GroupLine()
          PanelRow("时间和提醒") { onPanel(TimetablePanel.Setup) }
        }
      }
    TimetablePanel.Setup -> SetupPanel(timetable, today, behind, close) { changed -> save { changed } }
    TimetablePanel.NewCourse ->
      CoursePanel(timetable, null, behind, close, onDelete = null) { course ->
        save { it.copy(courses = it.courses + course, slots = it.slots.ifEmpty { usualSlots }) }
      }
    is TimetablePanel.Edit ->
      CoursePanel(
        timetable = timetable,
        course = panel.lesson.course,
        behind = behind,
        onClose = close,
        onDelete = {
          val id = panel.lesson.course.id
          save { old -> old.copy(courses = old.courses.filterNot { it.id == id }, changes = old.changes.filterNot { it.course == id }) }
        },
      ) { course -> save { old -> old.copy(courses = old.courses.map { if (it.id == course.id) course else it }) } }
    is TimetablePanel.Move -> MovePanel(timetable, panel.lesson, behind, close) { change -> save { it.changing(change) } }
    is TimetablePanel.Details ->
      DetailsPanel(
        timetable = timetable,
        lesson = panel.lesson,
        behind = behind,
        onClose = close,
        onEdit = { onPanel(TimetablePanel.Edit(panel.lesson)) },
        onMove = { onPanel(TimetablePanel.Move(panel.lesson)) },
        onOff = { save { it.changing(DayChange(panel.lesson.course.id, panel.lesson.planned.toString())) } },
        onRestore = { save { it.restoring(panel.lesson.course.id, panel.lesson.planned.toString()) } },
      )
  }
}

@Composable
private fun DetailsPanel(
  timetable: Timetable,
  lesson: Lesson,
  behind: HazeState,
  onClose: () -> Unit,
  onEdit: () -> Unit,
  onMove: () -> Unit,
  onOff: () -> Unit,
  onRestore: () -> Unit,
) {
  val changed = timetable.changes.any { it.course == lesson.course.id && it.date == lesson.planned.toString() }
  val sections = lesson.from?.let { from -> if (lesson.to == null || lesson.to == from) "$from" else "$from-${lesson.to}" }
  val hours = lesson.start?.let { start -> listOfNotNull(start, lesson.end).joinToString("–") }
  GlassSheet(behind = behind, onClose = onClose, title = lesson.course.name) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
      GlassGroup {
        Fact("时间", listOfNotNull("${dateText(lesson.date)} ${dayName(lesson.date)}", hours).joinToString(" · "))
        if (sections != null) {
          GroupLine()
          Fact("节次", sections)
        }
        if (lesson.room.isNotBlank()) {
          GroupLine()
          Fact("教室", lesson.room)
        }
        if (lesson.course.teacher.isNotBlank()) {
          GroupLine()
          Fact("老师", lesson.course.teacher)
        }
        if (lesson.course.weeks.isNotEmpty()) {
          GroupLine()
          Fact("周次", "${weeksText(lesson.course.weeks)} 周")
        }
      }
      Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (changed) {
          QuietPill("恢复这天的课", modifier = Modifier.weight(1f), onClick = onRestore)
        } else {
          QuietPill("这天停课", modifier = Modifier.weight(1f), onClick = onOff)
          QuietPill("这天调课", modifier = Modifier.weight(1f), onClick = onMove)
        }
        QuietPill("修改", modifier = Modifier.weight(0.7f), onClick = onEdit)
      }
    }
  }
}

@Composable
private fun Fact(
  name: String,
  value: String,
) {
  Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 13.dp), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
    Text(name, style = MaterialTheme.typography.bodyLarge, color = LocalGlass.current.inkSoft)
    Text(value, style = MaterialTheme.typography.bodyLarge, textAlign = TextAlign.End, modifier = Modifier.weight(1f))
  }
}

@Composable
internal fun PanelRow(
  title: String,
  onClick: () -> Unit,
) {
  Text(title, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.fillMaxWidth().clickable(onClick = onClick).padding(16.dp))
}

/** Fields that may be taller than the screen, above a button that always stays in reach. */
@Composable
private fun PanelForm(content: @Composable ColumnScope.() -> Unit) {
  Column(modifier = Modifier.fillMaxWidth().heightIn(max = 430.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp), content = content)
}

@Composable
private fun FormLabel(text: String) {
  Text(text, style = MaterialTheme.typography.labelLarge, color = LocalGlass.current.inkSoft, modifier = Modifier.padding(start = 4.dp, top = 4.dp))
}

@Composable
private fun Stepper(
  name: String,
  value: String,
  less: Boolean,
  more: Boolean,
  onStep: (Int) -> Unit,
) {
  Row(modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
    Text(name, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
    IconButton(onClick = { onStep(-1) }, enabled = less) { Icon(Icons.Default.Remove, contentDescription = "$name 减") }
    Text(value, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center, modifier = Modifier.width(118.dp))
    IconButton(onClick = { onStep(1) }, enabled = more) { Icon(Icons.Default.Add, contentDescription = "$name 加") }
  }
}

@Composable
private fun Choices(
  names: List<String>,
  selected: Int,
  onSelect: (Int) -> Unit,
) {
  val colors = LocalGlass.current
  Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
    names.forEachIndexed { index, name ->
      Text(
        name,
        style = MaterialTheme.typography.labelLarge,
        textAlign = TextAlign.Center,
        maxLines = 1,
        color = if (index == selected) colors.onPrimary else colors.ink,
        modifier =
          Modifier
            .weight(1f)
            .clip(CircleShape)
            .background(if (index == selected) colors.primary else colors.cell)
            .clickable { onSelect(index) }
            .padding(vertical = 12.dp),
      )
    }
  }
}

/** First and last section, or the hours of a class that keeps its own. */
@Composable
private fun SectionSteppers(
  from: Int,
  to: Int,
  last: Int,
  onChange: (Int, Int) -> Unit,
) {
  Stepper("从第几节", "$from", less = from > 1, more = from < last) { step -> onChange(from + step, maxOf(to, from + step)) }
  GroupLine()
  Stepper("到第几节", "$to", less = to > from, more = to < last) { step -> onChange(from, to + step) }
}

private fun Timetable.lastSection(): Int = slots.ifEmpty { usualSlots }.maxOf { it.number }.coerceAtLeast(courses.maxOfOrNull { it.to ?: 0 } ?: 0)

@Composable
private fun CoursePanel(
  timetable: Timetable,
  course: Course?,
  behind: HazeState,
  onClose: () -> Unit,
  onDelete: (() -> Unit)?,
  onSave: (Course) -> Unit,
) {
  var name by remember { mutableStateOf(course?.name.orEmpty()) }
  var room by remember { mutableStateOf(course?.room.orEmpty()) }
  var teacher by remember { mutableStateOf(course?.teacher.orEmpty()) }
  var day by remember { mutableStateOf(course?.day ?: 1) }
  var from by remember { mutableStateOf(course?.from ?: 1) }
  var to by remember { mutableStateOf(course?.to ?: course?.from ?: 2) }
  var start by remember { mutableStateOf(course?.start) }
  var end by remember { mutableStateOf(course?.end.orEmpty()) }
  var weeks by remember { mutableStateOf(weeksText(course?.weeks?.ifEmpty { null } ?: (1..timetable.totalWeeks).toList())) }
  var problem by remember { mutableStateOf<String?>(null) }

  fun save() {
    val read = parseWeeks(weeks)
    val ownStart = start
    problem =
      when {
        name.isBlank() -> "请填课名"
        read == null -> "周次请写成 1-16 或 1-8,10"
        ownStart != null && (parseTime(ownStart) == null || parseTime(end) == null) -> "时间请写成 8:00"
        else -> null
      }
    if (problem != null || read == null) return
    val own = ownStart != null
    onSave(
      (course ?: Course(id = UUID.randomUUID().toString(), name = "", day = day, mine = true)).copy(
        name = name.trim(),
        room = room.trim(),
        teacher = teacher.trim(),
        day = day,
        from = if (own) course?.from else from,
        to = if (own) course?.to else to,
        end = end.takeIf { own },
        start = ownStart,
        weeks = read,
      ),
    )
  }

  GlassSheet(behind = behind, onClose = onClose, title = if (course == null) "加课" else "修改课程") {
    PanelForm {
      GlassField(value = name, onValueChange = { name = it }, label = "课名")
      GlassField(value = room, onValueChange = { room = it }, label = "教室")
      GlassField(value = teacher, onValueChange = { teacher = it }, label = "老师")
      Choices(dayNames.map { it.drop(1) }, selected = day - 1) { day = it + 1 }
      if (start == null) {
        GlassGroup {
          SectionSteppers(from, to, timetable.lastSection()) { first, last ->
            from = first
            to = last
          }
        }
      } else {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          GlassField(value = start.orEmpty(), onValueChange = { start = it }, label = "8:00", modifier = Modifier.weight(1f))
          GlassField(value = end, onValueChange = { end = it }, label = "9:40", modifier = Modifier.weight(1f))
        }
      }
      FormLabel("周次")
      GlassField(value = weeks, onValueChange = { weeks = it }, label = "1-16")
    }
    Problem(problem, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
    Row(modifier = Modifier.padding(top = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      if (onDelete != null) QuietPill("删除", modifier = Modifier.weight(0.6f), onClick = onDelete)
      MainPill("保存", modifier = Modifier.weight(1f), onClick = ::save)
    }
  }
}

@Composable
private fun MovePanel(
  timetable: Timetable,
  lesson: Lesson,
  behind: HazeState,
  onClose: () -> Unit,
  onSave: (DayChange) -> Unit,
) {
  var date by remember { mutableStateOf(lesson.date) }
  var from by remember { mutableStateOf(lesson.from ?: 1) }
  var to by remember { mutableStateOf(lesson.to ?: lesson.from ?: 1) }
  var room by remember { mutableStateOf(lesson.room) }
  GlassSheet(behind = behind, onClose = onClose, title = "${lesson.course.name} 调到") {
    PanelForm {
      GlassGroup {
        Stepper("日期", "${date.monthValue}/${date.dayOfMonth} ${dayName(date)}", less = true, more = true) { step -> date = date.plusDays(step.toLong()) }
        GroupLine()
        SectionSteppers(from, to, timetable.lastSection()) { first, last ->
          from = first
          to = last
        }
      }
      GlassField(value = room, onValueChange = { room = it }, label = "教室")
    }
    MainPill("保存", modifier = Modifier.fillMaxWidth().padding(top = 14.dp)) {
      onSave(DayChange(course = lesson.course.id, date = lesson.planned.toString(), newDate = date.toString(), from = from, to = to, room = room.trim()))
    }
  }
}

private val leads = listOf(0, 10, 20, 30, 60)

@Composable
private fun SetupPanel(
  timetable: Timetable,
  today: LocalDate,
  behind: HazeState,
  onClose: () -> Unit,
  onSave: (Timetable) -> Unit,
) {
  val known = timetable.weekOf(today)
  // Before the semester the week is negative; leave the date alone unless the user changes it.
  var week by remember { mutableStateOf(known?.takeIf { it <= timetable.totalWeeks } ?: 1) }
  var total by remember { mutableStateOf(timetable.totalWeeks) }
  var lead by remember { mutableStateOf(timetable.remindBefore) }
  var slots by remember { mutableStateOf(timetable.slots.ifEmpty { usualSlots }) }
  var problem by remember { mutableStateOf<String?>(null) }

  fun save() {
    val wrong = slots.firstOrNull { slot -> parseTime(slot.start)?.let { start -> parseTime(slot.end)?.isAfter(start) } != true }
    if (wrong != null) {
      problem = "第 ${wrong.number} 节的时间请写成 8:00"
      return
    }
    val dated = if (week == known) timetable else timetable.startingSo(week, today)
    onSave(dated.copy(totalWeeks = total, remindBefore = lead, slots = slots))
  }

  GlassSheet(behind = behind, onClose = onClose, title = "时间和提醒") {
    PanelForm {
      GlassGroup {
        Stepper("这周是", if (week >= 1) "第 $week 周" else "还有 ${1 - week} 周开学", less = week > -20, more = week < total) { week += it }
        GroupLine()
        Stepper("学期共", "$total 周", less = total > maxOf(week, 1), more = total < 60) { total += it }
      }
      FormLabel("上课前几分钟提醒")
      Choices(leads.map { if (it == 0) "不提醒" else "$it" }, selected = leads.indexOf(lead)) { lead = leads[it] }
      FormLabel("每节课的时间")
      slots.forEachIndexed { index, slot ->
        SlotRow(slot) { changed -> slots = slots.mapIndexed { at, old -> if (at == index) changed else old } }
      }
      Row {
        TextButton(onClick = { slots = slots + TimeSlot((slots.maxOfOrNull { it.number } ?: 0) + 1, "", "") }) { Text("加一节", fontWeight = FontWeight.SemiBold) }
        if (slots.size > 1) TextButton(onClick = { slots = slots.dropLast(1) }) { Text("去掉最后一节") }
      }
    }
    Problem(problem, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
    MainPill("保存", modifier = Modifier.fillMaxWidth().padding(top = 14.dp), onClick = ::save)
  }
}

@Composable
private fun SlotRow(
  slot: TimeSlot,
  onChange: (TimeSlot) -> Unit,
) {
  Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    Text("${slot.number}", style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center, modifier = Modifier.width(28.dp))
    GlassField(value = slot.start, onValueChange = { onChange(slot.copy(start = it)) }, label = "8:00", modifier = Modifier.weight(1f))
    GlassField(value = slot.end, onValueChange = { onChange(slot.copy(end = it)) }, label = "8:45", modifier = Modifier.weight(1f))
  }
}
