package ai.openclaw.app.pinkie.timetable

import kotlinx.serialization.Serializable
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.temporal.TemporalAdjusters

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

/** Morning wake-up summary for a day that has classes, arriving before the student heads out. */
data class MorningClass(
  val date: String,
  val at: LocalDateTime,
  val title: String,
  val text: String,
) {
  fun due(
    now: LocalDateTime,
    sent: String,
  ): Boolean = !at.isAfter(now) && date > sent
}

private fun weekday(date: LocalDate): String = "周${"一二三四五六日"[date.dayOfWeek.value - 1]}"

/**
 * Morning wake-up reminder for [today]: arrives 45 minutes before the first class (capped at 07:30, no earlier
 * than 06:30) so the student sees their upcoming class right after waking up.
 */
fun Timetable.morningClass(today: LocalDate): MorningClass? {
  if (remindBefore <= 0) return null
  val lessons = lessonsOn(today).filter { it.start != null }
  val first = lessons.firstOrNull() ?: return null
  val startTime = first.start ?: return null
  val startsAt = first.startsAt ?: return null
  val earliest = today.atTime(6, 30)
  if (!startsAt.isAfter(earliest)) return null
  val leadMinutes = maxOf(45L, remindBefore.toLong() + 15L)
  val target = minOf(startsAt.minusMinutes(leadMinutes), today.atTime(7, 30)).coerceAtLeast(earliest)
  if (!target.isBefore(startsAt)) return null
  val firstClock = startTime.toString()
  val title = listOfNotNull("今日首课", firstClock, first.room.takeIf { it.isNotBlank() }).joinToString(" · ")
  val intro =
    if (startTime.hour >= 12) {
      "上午没课，第一节 ${first.course.name}，今天共 ${lessons.size} 节"
    } else {
      "马上要上 ${first.course.name}，今天共 ${lessons.size} 节"
    }
  val rest =
    lessons
      .drop(1)
      .take(3)
      .joinToString("、") { lesson ->
        listOfNotNull(lesson.start?.toString(), lesson.course.name, lesson.room.takeIf { it.isNotBlank() }).joinToString(" ")
      }
  val text = if (rest.isBlank()) intro else "$intro\n随后：$rest"
  return MorningClass(today.toString(), target, title, text)
}

/** Next upcoming morning wake-up class reminder strictly after [now]. */
fun Timetable.nextMorning(now: LocalDateTime): MorningClass? {
  if (remindBefore <= 0 || courses.isEmpty()) return null
  val last = datesOf(totalWeeks)?.last()?.plusWeeks(2) ?: return null
  val first = maxOf(now.toLocalDate(), datesOf(1)?.first() ?: return null)
  return generateSequence(first) { it.plusDays(1) }
    .takeWhile { !it.isAfter(last) }
    .firstNotNullOfOrNull { date -> morningClass(date)?.takeIf { it.at.isAfter(now) } }
}

/**
 * Which week number a weekly background refresh should ask a week-by-week school portal for.
 * Targets the current week if it has no local classes yet, or next week once this week's classes end
 * (or during the last 3 days of the week) so next week's timetable is pre-fetched ahead of time.
 */
fun Timetable.weeklyRefreshTarget(now: LocalDateTime): Int? {
  val today = now.toLocalDate()
  val week = weekOf(today) ?: return null
  if (week !in 1..totalWeeks) return null
  val thisDates = datesOf(week) ?: return null
  if (thisDates.all { lessonsOn(it).isEmpty() }) return week
  val nextWeek = week + 1
  if (nextWeek > totalWeeks) return week
  val lastClassEnd = thisDates.flatMap(::lessonsOn).mapNotNull { it.endsAt ?: it.startsAt }.maxOrNull()
  val afterClasses = lastClassEnd != null && !now.isBefore(lastClassEnd)
  val dayIndex = thisDates.indexOf(today)
  return if (afterClasses || dayIndex >= 4) nextWeek else week
}

/**
 * Daily proactive school-check times (07:00 before morning classes and 20:00 in the evening) so sudden
 * mid-week timetable releases or schedule changes are caught every day, even when future weeks are empty.
 */
fun Timetable.nextDailyCheck(now: LocalDateTime): LocalDateTime {
  val today = now.toLocalDate()
  val morning = today.atTime(7, 0)
  if (morning.isAfter(now)) return morning
  val evening = today.atTime(20, 0)
  if (evening.isAfter(now)) return evening
  return today.plusDays(1).atTime(7, 0)
}

/**
 * Weekly proactive pre-fetch time ahead of the coming week (last day of the current week at 20:00, e.g. Sunday
 * evening), so Pinkie refreshes next week's timetable from the school even on week-by-week portals.
 */
fun Timetable.nextWeekPrefetch(now: LocalDateTime): LocalDateTime? {
  val today = now.toLocalDate()
  val week = weekOf(today)
  if (week != null) {
    if (week >= totalWeeks) return null
    val weekEnd = datesOf(week)?.last() ?: return null
    val candidate = weekEnd.atTime(20, 0)
    if (candidate.isAfter(now)) return candidate
    if (week + 1 >= totalWeeks) return null
    return datesOf(week + 1)?.last()?.atTime(20, 0)
  }
  val endDay = if (firstDay == 7) DayOfWeek.SATURDAY else DayOfWeek.SUNDAY
  val candidate = today.with(TemporalAdjusters.nextOrSame(endDay)).atTime(20, 0)
  return if (candidate.isAfter(now)) candidate else candidate.plusWeeks(1)
}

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
