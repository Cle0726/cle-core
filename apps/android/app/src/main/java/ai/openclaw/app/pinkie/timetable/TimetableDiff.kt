package ai.openclaw.app.pinkie.timetable

import java.time.LocalDate
import java.time.temporal.ChronoUnit
import kotlin.math.abs

/** What the school did to one class on one date. */
data class LessonChange(
  val before: Lesson?,
  val after: Lesson?,
) {
  val course: String get() = (after ?: before)?.course?.name.orEmpty()

  val title: String
    get() =
      when {
        after == null -> "停课 · $course"
        before == null -> "加课 · $course"
        before.date == after.date && before.start == after.start -> "换教室 · $course"
        else -> "调课 · $course"
      }

  val text: String
    get() =
      when {
        after == null -> before?.whenText().orEmpty()
        before == null -> after.whereText()
        before.date == after.date && before.start == after.start -> "${after.whenText()} · ${before.room.ifBlank { "未定" }} → ${after.room.ifBlank { "未定" }}"
        else -> "改到 ${after.whereText()}（原 ${before.whenText()}）"
      }
}

private fun Lesson.whenText(): String = "${date.monthValue}月${date.dayOfMonth}日 周${"一二三四五六日"[date.dayOfWeek.value - 1]} ${start ?: ""}".trim()

private fun Lesson.whereText(): String = listOf(whenText(), room).filter { it.isNotBlank() }.joinToString(" · ")

/**
 * Compares date by date, from [today] to the end of the semester: a class moved for one week shows up as that one
 * class, however the school wrote it down. Empty when the two do not speak of the same semester.
 */
fun changesBetween(
  old: Timetable,
  new: Timetable,
  today: LocalDate,
): List<LessonChange> {
  if (old.courses.none { !it.mine } || old.weekOf(today) == null || old.weekOf(today) != new.weekOf(today)) return emptyList()
  val last = listOfNotNull(old.datesOf(old.totalWeeks)?.last(), new.datesOf(new.totalWeeks)?.last()).max()

  fun lessons(table: Timetable) =
    generateSequence(today) { it.plusDays(1) }
      .takeWhile { !it.isAfter(last) }
      .flatMap(table::lessonsOn)
      .filter { !it.course.mine }
      .associateBy { listOf(it.course.name, it.date, it.start ?: it.from, it.end ?: it.to, it.room) }

  val before = lessons(old)
  val after = lessons(new)
  val gone = before.filterKeys { it !in after }.values.toList()
  val come = after.filterKeys { it !in before }.values.toMutableList()
  // The same hour first (another room), then the nearest day.
  val sure =
    gone.associateWith { lesson -> come.firstOrNull { it.course.name == lesson.course.name && it.date == lesson.date && it.start == lesson.start }?.also(come::remove) }
  val pairs =
    gone.map { lesson ->
      val found =
        sure[lesson] ?: come
          .filter { it.course.name == lesson.course.name }
          .minByOrNull { abs(ChronoUnit.DAYS.between(lesson.date, it.date)) }
          ?.also(come::remove)
      LessonChange(lesson, found)
    }
  return (pairs + come.map { LessonChange(null, it) }).sortedBy { listOfNotNull(it.before?.date, it.after?.date).min() }
}
