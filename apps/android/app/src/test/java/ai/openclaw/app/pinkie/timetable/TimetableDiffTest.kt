package ai.openclaw.app.pinkie.timetable

import ai.openclaw.app.pinkie.PinkieException
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.LocalDate

class TimetableDiffTest {
  private val monday = LocalDate.of(2027, 3, 1)

  private fun course(
    name: String,
    day: Int,
    from: Int,
    room: String,
    weeks: IntRange = 1..16,
    mine: Boolean = false,
  ) = Course(id = "$name|$day|$from|$weeks", name = name, room = room, day = day, from = from, to = from + 1, weeks = weeks.toList(), mine = mine)

  private fun table(vararg courses: Course) = Timetable(school = "测试大学", semesterStart = "$monday", totalWeeks = 16, slots = usualSlots, courses = courses.toList())

  private fun said(
    old: Timetable,
    new: Timetable,
    today: LocalDate = monday,
  ) = changesBetween(old, new, today).map { "${it.title} | ${it.text}" }

  private val english = course("大学英语", 2, 3, "外语楼302")

  @Test
  fun sameTimetableSaysNothing() = assertEquals(emptyList<String>(), said(table(english), table(english)))

  @Test
  fun oneClassMovedForOneWeek() =
    assertEquals(
      listOf("调课 · 大学英语 | 改到 3月4日 周四 14:00 · 实验楼105（原 3月2日 周二 10:00）"),
      said(table(english), table(english.copy(id = "a", weeks = (2..16).toList()), course("大学英语", 4, 5, "实验楼105", 1..1))),
    )

  @Test
  fun anotherRoomOnOneDay() =
    assertEquals(
      listOf("换教室 · 大学英语 | 3月9日 周二 10:00 · 外语楼302 → 教二-105"),
      said(table(english), table(english.copy(id = "a", weeks = listOf(1) + (3..16)), course("大学英语", 2, 3, "教二-105", 2..2))),
    )

  @Test
  fun calledOffAndAdded() {
    assertEquals(listOf("停课 · 大学英语 | 3月2日 周二 10:00"), said(table(english), table(english.copy(id = "a", weeks = (2..16).toList()))))
    assertEquals(listOf("加课 · 讲座 | 3月5日 周五 14:00 · 礼堂"), said(table(english), table(english, course("讲座", 5, 5, "礼堂", 1..1))))
  }

  @Test
  fun quietAboutThePastTheUsersOwnAndAnotherSemester() {
    val moved = table(english.copy(id = "a", weeks = (2..16).toList()))
    assertEquals(emptyList<String>(), said(table(english), moved, today = monday.plusDays(7)))
    assertEquals(emptyList<String>(), said(table(english), table(english, course("自习", 5, 5, "图书馆", mine = true))))
    assertEquals(emptyList<String>(), said(table(english), moved.copy(semesterStart = "2027-08-30")))
    assertEquals(emptyList<String>(), said(Timetable(), table(english)))
  }

  /** The user had already moved it by hand; the school catching up is no news. */
  @Test
  fun schoolCatchesUpWithTheUser() {
    val old = table(english).changing(DayChange(english.id, "2027-03-02", "2027-03-04", 5, 6, "实验楼105"))
    val new = table(english.copy(id = "a", weeks = (2..16).toList()), course("大学英语", 4, 5, "实验楼105", 1..1))
    assertEquals(emptyList<String>(), said(old, new))
  }

  @Test
  fun noticesAreReadByTheModelAndNeverLost() =
    runTest {
      val notices = listOf("考试安排:高等数学期中考试定于第9周星期六上午9点在教一-301")
      val asIs = listOf(SchoolNotice("教务通知", notices[0]))
      assertEquals(
        listOf(SchoolNotice("高等数学 考试", "第9周周六 9:00 教一-301")),
        NoticeReader { _, _ -> "```json\n[{\"title\":\"高等数学 考试\",\"text\":\"第9周周六 9:00 教一-301\"}]\n```" }.read(notices, listOf("高等数学")),
      )
      assertEquals(emptyList<SchoolNotice>(), NoticeReader { _, _ -> "[]" }.read(notices, emptyList()))
      assertEquals(asIs, NoticeReader { _, _ -> "抱歉" }.read(notices, emptyList()))
      assertEquals(asIs, NoticeReader { _, _ -> throw PinkieException("断网") }.read(notices, emptyList()))
    }
}
