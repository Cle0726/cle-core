package ai.openclaw.app.pinkie

import ai.openclaw.app.pinkie.timetable.Course
import ai.openclaw.app.pinkie.timetable.Timetable
import ai.openclaw.app.pinkie.todo.Todo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

class PhoneBriefingTest {
  private val zone = ZoneId.of("America/Los_Angeles")
  private val day = LocalDate.parse("2026-12-31")

  @Test
  fun morningAndEveningUseDifferentDays() {
    val table = Timetable(semesterStart = day.toString(), courses = listOf(Course("c", "数学", room = "A", day = 5, start = "09:00", end = "10:00")))

    fun due(days: Long) =
      day
        .plusDays(days)
        .atTime(8, 0)
        .atZone(zone)
        .toInstant()
        .toEpochMilli()
    val rows = listOf(Todo("1", "过期", due = due(-1)), Todo("2", "明日到期", due = due(1)), Todo("3", "已做", due = due(0), doneAt = 1), Todo("4", "已删", due = due(0), deleted = true))
    val morning = briefingText("morning", day, table, rows, zone)
    val evening = briefingText("evening", day, table, rows, zone)
    assertTrue("过期" in morning)
    assertFalse("明日到期" in morning || "数学" in morning)
    assertTrue("明日到期" in evening && "09:00 数学 A" in evening)
    assertFalse("已做" in evening || "已删" in evening)
  }

  @Test
  fun sentSlotDoesNotRepeatAndDstUsesWallClock() {
    assertTrue(BriefingPlan().upcoming(day, zone).isEmpty())
    val plan = BriefingPlan(enabled = true, sent = mapOf("morning" to day.toString()))
    assertEquals(listOf("evening"), plan.upcoming(day, zone).map { it.first })
    assertEquals(2, plan.upcoming(day.plusDays(1), zone).size)
    val spring = LocalDate.parse("2027-03-14")
    assertEquals(23 * 3600000L, plan.upcoming(spring, zone).first().second - plan.upcoming(spring.minusDays(1), zone).first().second)
    assertTrue(plan.copy(evening = "").upcoming(day, zone).isEmpty())
  }
}
