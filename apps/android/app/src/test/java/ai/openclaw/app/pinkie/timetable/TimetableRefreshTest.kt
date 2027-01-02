package ai.openclaw.app.pinkie.timetable

import ai.openclaw.app.pinkie.PinkieException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.time.LocalDate
import java.time.LocalDateTime

/** Next week's reminder, and reading a page with the model: in front of the user and by itself. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class TimetableRefreshTest {
  @get:Rule val folder = TemporaryFolder()
  private val said = mutableListOf<String>()

  private val monday = LocalDate.of(2027, 3, 1)

  private fun course(
    name: String,
    day: Int,
    from: Int,
    room: String = "教三-201",
    weeks: List<Int> = (1..16).toList(),
  ) = Course(id = "$name|$day|$from|$weeks", name = name, room = room, day = day, from = from, to = from + 1, weeks = weeks)

  private fun table(
    vararg courses: Course,
    start: LocalDate = monday,
  ) = Timetable(school = "测试大学", semesterStart = "$start", totalWeeks = 16, slots = usualSlots, courses = courses.toList())

  private val two = table(course("高等数学", 1, 1), course("大学物理", 4, 3))

  @Test
  fun dueWhenTheLastClassIsOverAndOnlyOnce() {
    val ahead = two.weekAhead(monday)!!
    // Thursday's class ends at 11:40.
    assertEquals(LocalDateTime.of(2027, 3, 4, 11, 40), ahead.at)
    assertEquals("2027-03-08", ahead.week)
    assertEquals("下周课表 · 第 2 周", ahead.title)
    assertTrue(ahead.text, ahead.text.startsWith("周一 08:00 高等数学 教三-201，共 2 节"))
    assertFalse(ahead.due(ahead.at.minusMinutes(1), ""))
    assertTrue(ahead.due(ahead.at, ""))
    // Every later look that week, and a clock set back by a time zone, say nothing more.
    assertFalse(ahead.due(ahead.at.plusDays(2), ahead.week))
    assertEquals(ahead.week, two.weekAhead(monday.plusDays(6))!!.week)
    assertTrue(two.weekAhead(monday.plusWeeks(1))!!.week > ahead.week)
  }

  @Test
  fun aWeekWithoutClassesSpeaksOnSundayAndAHolidayAheadNotAtAll() {
    val gap = table(course("高等数学", 1, 1, weeks = listOf(2)))
    assertEquals(LocalDateTime.of(2027, 3, 7, 12, 0), gap.weekAhead(monday)!!.at)
    // Week 3 has nothing, and after the last week there is no next one.
    assertNull(gap.weekAhead(monday.plusWeeks(1)))
    assertNull(two.weekAhead(monday.plusWeeks(15)))
    // The week before the first one.
    assertEquals("2027-03-01", two.weekAhead(monday.minusDays(2))!!.week)
  }

  @Test
  fun weeksRunOnOverTheNewYear() {
    val winter = table(course("高等数学", 1, 1), start = LocalDate.of(2026, 12, 21))
    val last = winter.weekAhead(LocalDate.of(2026, 12, 24))!!
    val next = winter.weekAhead(LocalDate.of(2026, 12, 31))!!
    assertEquals("2026-12-28", last.week)
    assertEquals("2027-01-04", next.week)
    assertTrue(next.due(next.at, last.week))
  }

  @Test
  fun movesAndExamsOfTheComingWeekAreSaid() {
    val moves = listOf(Move("2027-03-10", "调课 · 大学英语 改到周三"), Move("2027-03-20", "下下周的"))
    val exams = listOf("高等数学期中考试定于第2周星期六", "大学物理考试定于3月11日", "英语考试定于第12周", "3月1日考试")
    val text = two.weekAhead(monday, moves, exams)!!.text
    assertTrue(text, "调课 · 大学英语" in text)
    assertTrue(text, "第2周星期六" in text && "3月11日" in text)
    assertFalse(text, "下下周" in text || "第12周" in text || "3月1日考试" in text)
  }

  @Test
  fun signingInAgainIsAskedForOnce() {
    var disk: String? = null
    val memory = SchoolMemory({ disk }) { disk = it }
    assertTrue(memory.signInLost())
    assertFalse(memory.signInLost())
    assertFalse(SchoolMemory({ disk }) { disk = it }.signInLost())
    memory.checked(1)
    assertTrue(memory.signInLost())
  }

  @Test
  fun aPageAlreadyReadIsKnownAndAChangedOneIsTold() {
    var disk: String? = null
    val memory = SchoolMemory({ disk }) { disk = it }
    memory.read("a")
    assertTrue(memory.knows("a"))
    assertTrue(memory.differs("b"))
    assertTrue(memory.knows("b"))
    assertFalse(memory.differs("c"))
    memory.forgetChange()
    assertFalse(memory.changed)
    assertTrue(memory.knows("c"))
  }

  @Test
  fun browserRecallNeverReplaysLoginParameters() {
    val old = LastSchool("LZZY", "PINKIE-zhengfang.js", "http://old.invalid", "http://old.invalid/login")
    assertEquals(LastSchool("LZZY", "PINKIE-any.js", "https://zfjw.lzzy.net/sso/jziotlogin"), old.forRefresh())
    val route = LastSchool("any_jiaowu", "PINKIE-any.js", "https://school.test/login?code=example", "https://teach.school.test/index.html?ticket=example#/kb")
    assertEquals("https://school.test/", route.forRefresh().address)
    assertEquals("https://teach.school.test/index.html#/kb", route.forRefresh().page)
    assertEquals(
      "http://teach.school.test/kbcx/v2/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151&layout=default",
      schoolRoute("http://teach.school.test/kbcx/v2/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151&layout=default&ticket=secret&_t=999"),
    )
    assertEquals("https://school.test/", schoolRoute("https://school.test/sso/login?gnmkdm=N2151&ticket=secret"))
    assertEquals("", schoolRoute("https://user:pass@school.test/"))
    assertEquals("", schoolRoute("https://cn.bing.com/search?q=school"))
  }

  @Test
  fun schoolVisitMarksStuckWhenCaptchaOrSmsSignalsFormAgain() {
    var disk: String? = null
    val memory = SchoolMemory({ disk }) { disk = it }
    memory["https://auth.school.test"] = SchoolSignIn("20250001", "secret", works = true)
    val visit = SchoolVisit(memory)
    val first = visit.receive("https://auth.school.test", """{"action":"form","data":{}}""")
    assertNotNull(first)
    assertTrue(first!!.endsWith(", true)"))
    assertFalse(visit.stuck)
    // Page could not auto-submit (e.g. captcha or SMS tab) and reports "form" again immediately.
    val second = visit.receive("https://auth.school.test", """{"action":"form","data":{}}""")
    assertNotNull(second)
    assertTrue(second!!.endsWith(", false)"))
    assertTrue(visit.stuck)
  }

  @Test
  fun morningWakeUpAndWeeklyPrefetchScheduleAheadOfClass() {
    // 08:00 class on Monday -> wake-up alert at 07:15 (45m before), with room in title.
    val mon = two.morningClass(monday)!!
    assertEquals(LocalDateTime.of(2027, 3, 1, 7, 15), mon.at)
    assertEquals("今日首课 · 08:00 · 教三-201", mon.title)
    assertTrue(mon.text, mon.text.contains("高等数学"))
    assertFalse(mon.due(mon.at.minusMinutes(1), ""))
    assertTrue(mon.due(mon.at, ""))
    assertFalse(mon.due(mon.at.plusMinutes(5), mon.date))
    // 10:00 class on Thursday -> capped at 07:30 wake-up time.
    val thu = two.morningClass(monday.plusDays(3))!!
    assertEquals(LocalDateTime.of(2027, 3, 4, 7, 30), thu.at)
    assertEquals("今日首课 · 10:00 · 教三-201", thu.title)
    // Free day (Tuesday) and reminders off produce no wake-up alert.
    assertNull(two.morningClass(monday.plusDays(1)))
    assertNull(two.copy(remindBefore = 0).morningClass(monday))
    assertEquals(LocalDateTime.of(2027, 3, 4, 7, 30), two.nextMorning(LocalDateTime.of(2027, 3, 1, 7, 16))?.at)
    // Weekly pre-fetch runs Sunday 20:00 before next week starts, even when next week has no classes yet.
    val weekOneOnly = table(course("高等数学", 1, 1, weeks = listOf(1)))
    assertNull(weekOneOnly.weekAhead(monday))
    assertEquals(LocalDateTime.of(2027, 3, 7, 20, 0), weekOneOnly.nextWeekPrefetch(LocalDateTime.of(2027, 3, 5, 18, 0)))
    assertEquals(LocalDateTime.of(2027, 3, 14, 20, 0), weekOneOnly.nextWeekPrefetch(LocalDateTime.of(2027, 3, 7, 20, 1)))
    // Daily checks wake every day at 07:00 and 20:00 even when future weeks are empty.
    assertEquals(LocalDateTime.of(2027, 3, 2, 7, 0), weekOneOnly.nextDailyCheck(LocalDateTime.of(2027, 3, 2, 6, 30)))
    assertEquals(LocalDateTime.of(2027, 3, 2, 20, 0), weekOneOnly.nextDailyCheck(LocalDateTime.of(2027, 3, 2, 7, 0)))
    assertEquals(LocalDateTime.of(2027, 3, 3, 7, 0), weekOneOnly.nextDailyCheck(LocalDateTime.of(2027, 3, 2, 20, 0)))
    // Weekly refresh targets current week mid-week, next week once this week's classes end or on weekends, and missing current week immediately.
    assertEquals(1, two.weeklyRefreshTarget(LocalDateTime.of(2027, 3, 2, 10, 0)))
    assertEquals(2, two.weeklyRefreshTarget(LocalDateTime.of(2027, 3, 4, 11, 45)))
    assertEquals(2, two.weeklyRefreshTarget(LocalDateTime.of(2027, 3, 5, 9, 0)))
    assertEquals(2, weekOneOnly.weeklyRefreshTarget(LocalDateTime.of(2027, 3, 8, 7, 0)))
  }

  @Test
  fun onlyRecognisedChoicesAreReused() =
    runTest {
      var asked = 0
      val importing =
        importing(store()) {
          asked++
          """{"menu":"教学服务"}"""
        }
      importing.begin()
      importing.send("menu", mapOf("text" to "教学服务|https://unrelated.invalid"))
      repeat(2) {
        importing.send("menu", mapOf("text" to "应用中心|教学服务"))
        runCurrent()
        assertEquals("true, \"教学服务\"", answered)
      }
      assertEquals(1, asked)
    }

  @Test
  fun proposalAlreadySchedulesClassesAndNextWeekWithoutWriting() =
    runTest {
      val store = store()
      var proposal: Timetable? = null
      val watch =
        object : TableWatch {
          override fun skip(table: String) = false

          override fun failed() = Unit

          override fun proposed(
            table: String,
            timetable: Timetable,
          ) {
            proposal = timetable
          }
        }
      val importing = importing(store, watch) { "{}" }
      importing.begin(TimetableImport.Asking.Nothing)
      importing.send("read", mapOf("text" to "高数"))
      runCurrent()
      importing.send(
        "check",
        mapOf(
          "courses" to """[{"name":"高数","day":1,"startSection":1,"endSection":1,"weeks":[1,2]}]""",
          "slots" to """[{"number":1,"startTime":"08:00","endTime":"08:45"}]""",
          "semesterStart" to "2027-03-01",
        ),
      )
      assertTrue(store.courses.isEmpty())
      val table = requireNotNull(proposal)
      assertEquals(monday.atTime(7, 30), table.nextReminder(monday.atTime(7, 0)))
      assertEquals("2027-03-08", table.weekAhead(monday.plusDays(5))?.week)
    }

  // Reading with the model.

  private fun store() = TimetableStore(File(folder.root, "timetable.json")) {}

  private val TimetableStore.courses get() = state.value.courses

  private fun TimetableImport.send(
    action: String,
    data: Map<String, String>,
  ) = receive(
    buildJsonObject {
      put("action", action)
      put("id", "p1")
      put("data", buildJsonObject { data.forEach { (name, value) -> put(name, value) } })
    }.toString(),
  )

  private val found = """[{"name":"大学英语","position":"外语楼302","day":2,"startSection":3,"endSection":4,"weeks":[1,2]}]"""

  private fun TestScope.importing(
    store: TimetableStore,
    watch: TableWatch? = null,
    ask: suspend (String) -> String,
  ) = TimetableImport("测试大学", store, model = TableModel(this, ask), watch = watch) { said += it }

  private val answered get() = said.last().substringAfter("p1\", ").removeSuffix(")")

  @Test
  fun theModelReadsAndSavesValidatedCoursesWithoutPrompting() =
    runTest {
      val store = store()
      val importing = importing(store) { text -> "读了 $text" }
      importing.begin(TimetableImport.Asking.OnlyNew)
      importing.send("read", mapOf("text" to "课表"))
      assertTrue(importing.state.value.reading)
      runCurrent()
      assertEquals("true, ${JsonPrimitive("读了 课表")}", answered)
      // A page that skips check keeps nothing.
      importing.send("courses", mapOf("json" to found))
      assertTrue(store.courses.isEmpty())

      // Empty or malformed courses are rejected without saving.
      importing.send("check", mapOf("title" to "读到 0 节课", "text" to "", "courses" to "[]"))
      assertEquals("true, false", answered)
      assertNull(importing.state.value.question)
      importing.send("courses", mapOf("json" to found))
      assertTrue(store.courses.isEmpty())

      // Valid courses save directly end-to-end without requiring a manual confirmation tap.
      importing.send("check", mapOf("title" to "读到 1 节课", "text" to "周二", "courses" to found))
      assertNull(importing.state.value.question)
      assertEquals("true, true", answered)
      importing.send("courses", mapOf("json" to found))
      assertEquals(listOf("大学英语"), store.courses.map { it.name })
      assertNotNull(importing.table)
    }

  @Test
  fun slowRefusedAndCancelledReadsSayWhy() =
    runTest {
      val slow = importing(store()) { awaitCancellation() }
      slow.begin()
      slow.send("read", mapOf("text" to "课表"))
      advanceTimeBy(TimetableImport.READ_MS + 1)
      runCurrent()
      assertEquals("等了太久，没有读出来", slow.state.value.trouble)
      assertEquals("true, null", answered)

      val refused = importing(store()) { throw PinkieException("本周额度已用完") }
      refused.begin()
      refused.send("read", mapOf("text" to "课表"))
      runCurrent()
      assertEquals("本周额度已用完", refused.state.value.trouble)

      said.clear()
      val cancelled = importing(store()) { awaitCancellation() }
      cancelled.begin()
      cancelled.send("read", mapOf("text" to "课表"))
      runCurrent()
      cancelled.cancel("已取消")
      runCurrent()
      assertEquals("已取消", cancelled.state.value.trouble)
      assertEquals(1, said.size)
    }

  @Test
  fun longPagesAndRepeatsDoNotReachTheModel() =
    runTest {
      var asked = 0
      val importing = importing(store()) { "${asked++}" }
      importing.begin()
      importing.send("read", mapOf("text" to "课".repeat(TimetableImport.MOST_TEXT + 1)))
      repeat(TimetableImport.MOST_READS + 2) {
        importing.send("read", mapOf("text" to "课表 $it"))
        runCurrent()
      }
      assertEquals(TimetableImport.MOST_READS, asked)
    }

  @Test
  fun byItselfAKnownPageNeedsNoModelAndAChangedOneIsNotSaved() =
    runTest {
      val store = store()
      store.update { table(course("高等数学", 1, 1)) }
      var asked = 0
      val known = mutableSetOf<String>()
      var proposed: Timetable? = null
      val watch =
        object : TableWatch {
          override fun skip(table: String) = table in known

          override fun failed() = Unit

          override fun proposed(
            table: String,
            timetable: Timetable,
          ) {
            known += table
            proposed = timetable
          }
        }

      suspend fun look() {
        val importing =
          importing(store, watch) {
            asked++
            "{}"
          }
        importing.begin(TimetableImport.Asking.Nothing)
        importing.send("read", mapOf("text" to "课表"))
        runCurrent()
        if (proposed == null) {
          importing.send("check", mapOf("title" to "读到 1 节课", "courses" to found))
          assertNull(importing.state.value.question)
          assertEquals("true, false", answered)
          importing.send("courses", mapOf("json" to found))
        }
      }
      look()
      assertEquals(listOf("大学英语"), proposed!!.courses.map { it.name })
      assertEquals(listOf("高等数学"), store.courses.map { it.name })
      look()
      assertEquals(1, asked)
    }
}
