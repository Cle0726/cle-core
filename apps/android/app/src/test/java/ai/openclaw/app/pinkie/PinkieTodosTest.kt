package ai.openclaw.app.pinkie

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId

class PinkieTodosTest {
  private val zone = ZoneId.of("Asia/Shanghai")
  private val today = LocalDate.of(2027, 3, 1)

  private fun at(
    day: Int,
    hour: Int = 23,
    minute: Int = 59,
  ): Long {
    val clock = LocalDateTime.of(2027, 3, day, hour, minute)
    val there = clock.atZone(zone)
    return there.toInstant().toEpochMilli()
  }

  @Test
  fun readsTheComputersList() =
    runTest {
      val todos =
        PinkieTodos { _, _, _ ->
          """{"items":[{"id":"a","title":"交高数作业","note":"","due":1,"timed":true,"remind":[1],"doneAt":0,"when":"明天 18:00","overdue":false}],"done":[]}"""
        }
      val item = todos.list().items.single()
      assertEquals("明天 18:00", item.whenText)
    }

  @Test
  fun groupsByWhenItIsDue() {
    val items =
      listOf(
        Todo(id = "late", title = "a", due = at(1, 1), overdue = true),
        Todo(id = "today", title = "b", due = at(1)),
        Todo(id = "tomorrow", title = "c", due = at(2)),
        Todo(id = "week", title = "d", due = at(5)),
        Todo(id = "later", title = "e", due = at(20)),
        Todo(id = "undated", title = "f"),
      )
    assertEquals(listOf("过期了", "今天", "明天", "这几天", "以后", "没定时间"), groupTodos(items, today, zone).map { it.first })
  }

  @Test
  fun writesDueAsTheComputerReadsIt() {
    assertEquals("2027-03-01", TodoDraft("a", date = today).due)
    assertEquals("2027-03-01 08:05", TodoDraft("a", date = today, time = LocalTime.of(8, 5)).due)
    assertEquals("", TodoDraft("a").due)
    assertNull(Todo(id = "d", title = "a", due = at(1)).draft(zone).time)
    assertFalse(Todo(id = "d", title = "a", due = at(1)).draft(zone).remind)
  }

  @Test
  fun editingLeavesUnmovedRemindersAlone() =
    runTest {
      var sent = ""
      val todos =
        PinkieTodos { _, params, _ ->
          sent = params
          "{}"
        }
      val before = TodoDraft("a", date = today)
      todos.edit("id", before, before.copy(title = "b"))
      assertFalse("due" in sent)
      assertFalse("remind" in sent)
      todos.edit("id", before, before.copy(remind = false))
      assertTrue("\"remind\":[]" in sent)
    }

  @Test
  fun findsWhatAReminderIsAbout() {
    val items = listOf(Todo(id = "a", title = "交高数作业"))
    assertEquals("a", todoForNotice("交高数作业", items))
    assertEquals("", todoForNotice("3 件事快到时间了", items))
    assertNull(todoForNotice("早报到了", items))
  }

  @Test
  fun aRowUnderANamedDayOnlySaysTheHour() {
    assertEquals("", todoRowWhen("明天", false))
    assertEquals("10:00", todoRowWhen("明天 10:00", false))
    assertEquals("12 月 31 日", todoRowWhen("12 月 31 日", true))
  }
}
