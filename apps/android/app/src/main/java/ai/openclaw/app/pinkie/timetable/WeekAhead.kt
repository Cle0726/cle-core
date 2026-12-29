package ai.openclaw.app.pinkie.timetable

import kotlinx.serialization.Serializable
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime

/** A class the school moved, added or called off, kept to be said again the week before. */
@Serializable
data class Move(
  val date: String,
  val line: String,
)

/** What to say about the coming week, and from when. [week] is that week's first day: one reminder for each. */
data class WeekAhead(
  val week: String,
  val at: LocalDateTime,
  val title: String,
  val text: String,
) {
  /** [sent] is the last week the user was told about: a clock set back, or another time zone, says nothing twice. */
  fun due(
    now: LocalDateTime,
    sent: String,
  ): Boolean = !at.isAfter(now) && week > sent
}

private fun weekday(date: LocalDate): String = "周${"一二三四五六日"[date.dayOfWeek.value - 1]}"

/**
 * The reminder for the week after the one that holds [today]. It is due once this week's last class is over; a week
 * without classes, on its last day at noon. Null when the coming week has nothing to say.
 */
fun Timetable.weekAhead(
  today: LocalDate,
  moves: List<Move> = emptyList(),
  exams: List<String> = emptyList(),
): WeekAhead? {
  val week = weekOf(today) ?: return null
  val now = datesOf(week) ?: return null
  val next = datesOf(week + 1) ?: return null
  val lessons = next.flatMap(::lessonsOn)
  val off = next.flatMap(::cancelledOn)
  val days = next.map(LocalDate::toString).toSet()
  val moved = moves.filter { it.date in days }.map { it.line }.distinct()
  val tested = exams.filter { speaksOf(it, week + 1, next) }
  if (lessons.isEmpty() && off.isEmpty() && moved.isEmpty() && tested.isEmpty()) return null
  val over = now.flatMap(::lessonsOn).mapNotNull { it.endsAt ?: it.startsAt }.maxOrNull() ?: now.last().atTime(LocalTime.NOON)
  val first =
    lessons.firstOrNull()?.let { lesson ->
      listOf(weekday(lesson.date), lesson.start?.toString().orEmpty(), lesson.course.name, lesson.room).filter { it.isNotBlank() }.joinToString(" ") + "，共 ${lessons.size} 节"
    } ?: "没有课"
  val lines =
    listOf(first) +
      moved +
      off.map { "停课：${it.course.name} ${weekday(it.date)}" } +
      tested.map { "考试：${it.take(60)}" }
  return WeekAhead(next.first().toString(), over, "下周课表 · 第 ${week + 1} 周", lines.take(6).joinToString("\n"))
}

/** A message of the school that names that week, or a day in it. */
private fun speaksOf(
  text: String,
  week: Int,
  dates: List<LocalDate>,
): Boolean =
  Regex("""第\s*$week\s*周""").containsMatchIn(text) ||
    dates.any { date -> Regex("""(?<!\d)${date.monthValue}月${date.dayOfMonth}日""").containsMatchIn(text) }
