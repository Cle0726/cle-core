package ai.openclaw.app.pinkie.timetable

import kotlinx.serialization.Serializable
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.temporal.ChronoUnit
import java.time.temporal.TemporalAdjusters

/** One section of the school day. */
@Serializable
data class TimeSlot(
  val number: Int,
  val start: String,
  val end: String,
)

/** Section times that hold only for part of the year, such as a summer timetable. */
@Serializable
data class SeasonSlots(
  val from: String,
  val to: String,
  val slots: List<TimeSlot>,
)

@Serializable
data class Course(
  val id: String,
  val name: String,
  val teacher: String = "",
  val room: String = "",
  /** 1 is Monday. */
  val day: Int,
  val from: Int? = null,
  val to: Int? = null,
  /** Set when the class does not follow the sections. */
  val start: String? = null,
  val end: String? = null,
  val weeks: List<Int> = emptyList(),
  /** Added by hand, so an import leaves it alone. */
  val mine: Boolean = false,
)

/** One class on one date that is off, or takes place another time. */
@Serializable
data class DayChange(
  val course: String,
  val date: String,
  /** Null when the class is off. */
  val newDate: String? = null,
  val from: Int? = null,
  val to: Int? = null,
  val room: String? = null,
)

/** One class on one date. */
data class Lesson(
  val course: Course,
  val date: LocalDate,
  /** The date it stands on in the timetable; differs from [date] once moved. */
  val planned: LocalDate,
  val start: LocalTime?,
  val end: LocalTime?,
  val room: String,
  val from: Int?,
  val to: Int?,
) {
  val key: String get() = "${course.id}@$planned"
  val startsAt: LocalDateTime? get() = start?.let(date::atTime)
  val endsAt: LocalDateTime? get() = end?.let(date::atTime)
}

@Serializable
data class Timetable(
  val school: String = "",
  /** Any day of the first week. */
  val semesterStart: String? = null,
  val totalWeeks: Int = 20,
  /** 1 when weeks begin on Monday, 7 when they begin on Sunday. */
  val firstDay: Int = 1,
  val slots: List<TimeSlot> = emptyList(),
  val seasons: List<SeasonSlots> = emptyList(),
  val courses: List<Course> = emptyList(),
  val changes: List<DayChange> = emptyList(),
  /** Minutes before class; 0 turns reminders off. */
  val remindBefore: Int = 20,
) {
  private fun weekStart(date: LocalDate): LocalDate = date.with(TemporalAdjusters.previousOrSame(DayOfWeek.of(if (firstDay == 7) 7 else 1)))

  /** 1 is the first week; below 1 before the semester. Null until the first week is known. */
  fun weekOf(date: LocalDate): Int? {
    val first = parseDate(semesterStart) ?: return null
    return (ChronoUnit.DAYS.between(weekStart(first), weekStart(date)) / 7).toInt() + 1
  }

  fun datesOf(week: Int): List<LocalDate>? {
    val first = parseDate(semesterStart) ?: return null
    val start = weekStart(first).plusWeeks(week - 1L)
    return (0L..6L).map(start::plusDays)
  }

  /** The same timetable, with [week] as the week that holds [today]. */
  fun startingSo(
    week: Int,
    today: LocalDate,
  ): Timetable = copy(semesterStart = weekStart(today).minusWeeks(week - 1L).toString())

  fun slotsOn(date: LocalDate): List<TimeSlot> =
    seasons
      .firstOrNull { season ->
        val from = parseDate(season.from)
        val to = parseDate(season.to)
        from != null && to != null && date in from..to
      }?.slots ?: slots

  fun lessonsOn(date: LocalDate): List<Lesson> {
    val week = weekOf(date) ?: return emptyList()
    if (week !in 1..totalWeeks && changes.none { it.newDate == date.toString() }) return emptyList()
    val changed = changes.filter { it.date == date.toString() }.map { it.course }.toSet()
    val planned = courses.filter { week in 1..totalWeeks && it.day == date.dayOfWeek.value && it.isIn(week) && it.id !in changed }.map { lesson(it, date) }
    val moved = changes.filter { it.newDate == date.toString() }.mapNotNull { change -> courses.firstOrNull { it.id == change.course }?.let { lesson(it, date, change) } }
    return (planned + moved).sortedWith(compareBy(nullsLast()) { it.start })
  }

  /** Classes that are off on [date], kept visible so they can be brought back. */
  fun cancelledOn(date: LocalDate): List<Lesson> =
    changes
      .filter { it.newDate == null && it.date == date.toString() }
      .mapNotNull { change -> courses.firstOrNull { it.id == change.course }?.let { lesson(it, date) } }

  private fun lesson(
    course: Course,
    date: LocalDate,
    change: DayChange? = null,
  ): Lesson {
    val slots = slotsOn(date)
    val from = change?.from ?: course.from
    val to = change?.to ?: course.to
    val own = change?.from == null
    return Lesson(
      course = course,
      date = date,
      planned = parseDate(change?.date) ?: date,
      start = parseTime(course.start.takeIf { own } ?: slots.firstOrNull { it.number == from }?.start),
      end = parseTime(course.end.takeIf { own } ?: slots.firstOrNull { it.number == to }?.end),
      room = change?.room ?: course.room,
      from = from,
      to = to,
    )
  }

  /** The class under way, or the next one within a week. */
  fun next(now: LocalDateTime): Lesson? =
    (0L..7L).firstNotNullOfOrNull { ahead ->
      lessonsOn(now.toLocalDate().plusDays(ahead)).firstOrNull { (it.endsAt ?: it.startsAt)?.isAfter(now) == true }
    }

  private fun remindAt(lesson: Lesson): LocalDateTime? = lesson.startsAt?.minusMinutes(remindBefore.toLong())

  /** Classes whose reminder fell due after [last] and that have not begun. */
  fun due(
    last: LocalDateTime?,
    now: LocalDateTime,
  ): List<Lesson> {
    if (remindBefore <= 0) return emptyList()
    return (lessonsOn(now.toLocalDate()) + lessonsOn(now.toLocalDate().plusDays(1))).filter { lesson ->
      val at = remindAt(lesson) ?: return@filter false
      !at.isAfter(now) && (last == null || at.isAfter(last)) && lesson.startsAt?.isAfter(now) == true
    }
  }

  fun nextReminder(now: LocalDateTime): LocalDateTime? {
    if (remindBefore <= 0 || courses.isEmpty()) return null
    val last = datesOf(totalWeeks)?.last()?.plusWeeks(2) ?: return null
    // The semester may begin months from now, after the holidays.
    val first = maxOf(now.toLocalDate(), datesOf(1)?.first() ?: return null)
    return generateSequence(first) { it.plusDays(1) }
      .takeWhile { !it.isAfter(last) }
      .firstNotNullOfOrNull { date -> lessonsOn(date).mapNotNull(::remindAt).filter { it.isAfter(now) }.minOrNull() }
  }

  fun changing(change: DayChange): Timetable = restoring(change.course, change.date).let { it.copy(changes = it.changes + change) }

  fun restoring(
    course: String,
    date: String,
  ): Timetable = copy(changes = changes.filterNot { it.course == course && it.date == date })
}

/** An empty list means every week. */
fun Course.isIn(week: Int): Boolean = weeks.isEmpty() || week in weeks

fun parseTime(text: String?): LocalTime? {
  val (hour, minute) = Regex("""^\s*(\d{1,2})[:：](\d{2})""").find(text ?: return null)?.destructured ?: return null
  return runCatching { LocalTime.of(hour.toInt(), minute.toInt()) }.getOrNull()
}

/** Accepts 2027-02-22, 2027/2/22 and 2027年2月22日. */
fun parseDate(text: String?): LocalDate? {
  val (year, month, day) = Regex("""(\d{4})\D(\d{1,2})\D(\d{1,2})""").find(text ?: return null)?.destructured ?: return null
  return runCatching { LocalDate.of(year.toInt(), month.toInt(), day.toInt()) }.getOrNull()
}

/** "1-8,10,11-15单" as weeks; null when it cannot be read. */
fun parseWeeks(text: String): List<Int>? =
  text
    .split(',', '，', '、', ' ')
    .filter { it.isNotBlank() }
    .flatMap { part ->
      val (from, to, odd) = Regex("""^(\d{1,2})(?:[-–~～](\d{1,2}))?周?\(?([单双]?)\)?周?$""").find(part.trim())?.destructured ?: return null
      (from.toInt()..(to.toIntOrNull() ?: from.toInt())).filter { odd.isEmpty() || it % 2 == if (odd == "单") 1 else 0 }
    }.distinct()
    .sorted()
    .takeIf { weeks -> weeks.isNotEmpty() && weeks.all { it in 1..60 } }

fun weeksText(weeks: List<Int>): String {
  val sorted = weeks.distinct().sorted()
  if (sorted.size > 2 && sorted.zipWithNext().all { (a, b) -> b - a == 2 }) return "${sorted.first()}-${sorted.last()}${if (sorted.first() % 2 == 1) "单" else "双"}"
  val runs = mutableListOf<IntRange>()
  sorted.forEach { week ->
    val last = runs.lastOrNull()
    if (last != null && last.last + 1 == week) runs[runs.lastIndex] = last.first..week else runs += week..week
  }
  return runs.joinToString(",") { if (it.first == it.last) "${it.first}" else "${it.first}-${it.last}" }
}

/** A common school day, offered for checking when the school's page does not say. */
val usualSlots: List<TimeSlot> =
  listOf("8:00-8:45", "8:55-9:40", "10:00-10:45", "10:55-11:40", "14:00-14:45", "14:55-15:40", "16:00-16:45", "16:55-17:40", "19:00-19:45", "19:55-20:40", "20:50-21:35")
    .mapIndexed { index, text -> TimeSlot(index + 1, text.substringBefore('-'), text.substringAfter('-')) }
