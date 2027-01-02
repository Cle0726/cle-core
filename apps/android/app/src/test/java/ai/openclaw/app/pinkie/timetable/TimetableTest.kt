package ai.openclaw.app.pinkie.timetable

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime

class TimetableTest {
  private val maths = Course(id = "maths", name = "高等数学", teacher = "张老师", room = "教三 201", day = 1, from = 1, to = 2, weeks = (1..16).toList())
  private val lab = Course(id = "lab", name = "物理实验", room = "实验楼 5", day = 3, start = "18:30", end = "20:55", weeks = listOf(2, 4))
  private val timetable = Timetable(semesterStart = "2027-03-01", totalWeeks = 16, slots = usualSlots, courses = listOf(maths, lab))

  private fun at(text: String) = LocalDateTime.parse(text)

  @Test
  fun countsWeeksFromTheFirst() {
    assertEquals(1, timetable.weekOf(LocalDate.of(2027, 3, 1)))
    assertEquals(1, timetable.weekOf(LocalDate.of(2027, 3, 7)))
    assertEquals(2, timetable.weekOf(LocalDate.of(2027, 3, 8)))
    assertEquals(0, timetable.weekOf(LocalDate.of(2027, 2, 28)))
    // Given a Wednesday, the week still begins on Monday.
    assertEquals(2, timetable.copy(semesterStart = "2027/3/3").weekOf(LocalDate.of(2027, 3, 8)))
    assertEquals(2, timetable.copy(semesterStart = "2027-02-28", firstDay = 7).weekOf(LocalDate.of(2027, 3, 7)))
    assertNull(Timetable().weekOf(LocalDate.of(2027, 3, 1)))
  }

  @Test
  fun choosingTheWeekSetsTheFirstDay() {
    val today = LocalDate.of(2027, 4, 22)
    assertEquals(8, Timetable().startingSo(8, today).weekOf(today))
    assertEquals("2027-03-01", Timetable().startingSo(8, today).semesterStart)
  }

  @Test
  fun givesTheLessonsOfADate() {
    val monday = timetable.lessonsOn(LocalDate.of(2027, 3, 1)).single()
    assertEquals(LocalTime.of(8, 0), monday.start)
    assertEquals(LocalTime.of(9, 40), monday.end)
    assertTrue(timetable.lessonsOn(LocalDate.of(2027, 3, 3)).isEmpty())
    assertEquals(LocalTime.of(18, 30), timetable.lessonsOn(LocalDate.of(2027, 3, 10)).single().start)
    assertTrue(timetable.lessonsOn(LocalDate.of(2027, 6, 28)).isEmpty())
  }

  @Test
  fun summerTimesApplyOnlyInSummer() {
    val summer = SeasonSlots("2027-05-01", "2027-09-30", listOf(TimeSlot(1, "7:30", "8:15"), TimeSlot(2, "8:25", "9:10")))
    val both = timetable.copy(seasons = listOf(summer))
    assertEquals(LocalTime.of(8, 0), both.lessonsOn(LocalDate.of(2027, 4, 26)).single().start)
    assertEquals(LocalTime.of(7, 30), both.lessonsOn(LocalDate.of(2027, 5, 3)).single().start)
  }

  @Test
  fun oneDayCanBeOffOrMoved() {
    val off = timetable.changing(DayChange("maths", "2027-03-08"))
    assertTrue(off.lessonsOn(LocalDate.of(2027, 3, 8)).isEmpty())
    assertEquals(listOf(maths), off.cancelledOn(LocalDate.of(2027, 3, 8)).map { it.course })
    assertEquals(1, off.lessonsOn(LocalDate.of(2027, 3, 15)).size)

    val moved = timetable.changing(DayChange("maths", "2027-03-08", newDate = "2027-03-11", from = 3, to = 4, room = "教一 105"))
    assertTrue(moved.lessonsOn(LocalDate.of(2027, 3, 8)).isEmpty())
    val lesson = moved.lessonsOn(LocalDate.of(2027, 3, 11)).single()
    assertEquals(LocalTime.of(10, 0), lesson.start)
    assertEquals("教一 105", lesson.room)
    assertEquals(LocalDate.of(2027, 3, 8), lesson.planned)
    assertEquals(timetable, moved.restoring("maths", "2027-03-08"))
  }

  @Test
  fun remindsBeforeEachClassOnce() {
    assertEquals(30, timetable.remindBefore)
    assertEquals(at("2027-03-01T07:30"), timetable.nextReminder(at("2027-01-10T12:00")))
    assertEquals(at("2027-03-08T07:30"), timetable.nextReminder(at("2027-03-01T07:30")))
    assertEquals(at("2027-03-10T18:00"), timetable.nextReminder(at("2027-03-08T07:30")))
    assertNull(timetable.copy(remindBefore = 0).nextReminder(at("2027-03-01T00:00")))
    assertNull(timetable.nextReminder(at("2027-08-01T00:00")))

    assertEquals(listOf(maths), timetable.due(null, at("2027-03-01T07:30")).map { it.course })
    assertTrue(timetable.due(at("2027-03-01T07:30"), at("2027-03-01T07:31")).isEmpty())
    // The phone was off at 7:30 and starts at 7:55: late, but still in time.
    assertEquals(1, timetable.due(at("2027-02-28T20:00"), at("2027-03-01T07:55")).size)
    assertTrue(timetable.due(at("2027-02-28T20:00"), at("2027-03-01T08:00")).isEmpty())
  }

  @Test
  fun remindsOfAnEarlyClassTheNightBefore() {
    val early = timetable.copy(courses = listOf(maths.copy(start = "0:10", end = "1:00")))
    assertEquals(1, early.due(null, at("2027-02-28T23:41")).size)
  }

  @Test
  fun findsTheNextClass() {
    assertEquals("maths", timetable.next(at("2027-03-01T08:30"))?.course?.id)
    assertEquals(LocalDate.of(2027, 3, 8), timetable.next(at("2027-03-01T09:40"))?.date)
  }

  @Test
  fun readsAndWritesWeeks() {
    assertEquals(listOf(1, 2, 3, 5), parseWeeks("1-3,5"))
    assertEquals(listOf(1, 3, 5), parseWeeks("1-6单"))
    assertEquals(listOf(2, 4, 6), parseWeeks("1-6周(双)"))
    assertNull(parseWeeks("每周"))
    assertNull(parseWeeks(""))
    assertEquals("1-3,5", weeksText(listOf(5, 1, 2, 3)))
    assertEquals("1-15单", weeksText((1..15 step 2).toList()))
    assertEquals(listOf(2, 4, 6), parseWeeks(weeksText(listOf(2, 4, 6))))
  }

  @Test
  fun reminderNamesTheRoomFirst() {
    val lesson = timetable.lessonsOn(LocalDate.of(2027, 3, 1)).single()
    assertEquals("08:00 · 教三 201", lesson.reminderTitle())
    assertEquals("高等数学 · 张老师", lesson.reminderText())
  }

  @Test
  fun matchesSchoolByRootDomainAndDetectsSsoLandings() {
    assertEquals("demo.edu.cn", rootDomainOf("authserver.demo.edu.cn"))
    assertEquals("demo.net", rootDomainOf("zfjw.demo.net"))
    assertNull(rootDomainOf("127.0.0.1"))
    assertNull(rootDomainOf("cn.bing.com"))
    assertNull(rootDomainOf("edu.cn"))

    assertTrue(isSsoLandingUrl("https://authserver.demo.net/personalInfo/personCenter/index.html"))
    assertTrue(isSsoLandingUrl("https://ids.demo.edu.cn/authserver/login"))
    assertTrue(!isSsoLandingUrl("http://zfjw.demo.net/xtgl/index_initMenu.html"))
    assertTrue(!isSsoLandingUrl("http://127.0.0.1:28765/jwglxt/xtgl/index_initMenu.html"))

    val candidates = portalCandidatesFor("https://authserver.demo.edu.cn/personalInfo/personCenter/index.html")
    assertTrue("https://jwxt.demo.edu.cn/" in candidates)
    assertTrue("https://zfjw.demo.edu.cn/" in candidates)
    assertTrue("https://authserver.demo.edu.cn/" !in candidates)

    assertTrue(looksLikeSchoolUrl("jwxt.demo.edu.cn"))
    assertTrue(!looksLikeSchoolUrl("清华大学"))
    assertTrue(isSearchEngineUrl("https://cn.bing.com/search?q=demo"))
    assertTrue(resolveSchoolInput("清华大学")?.first?.startsWith("https://cn.bing.com/search?q=") == true)

    val demoNet =
      School(
        id = "demo_net",
        name = "测试理工学院",
        initial = "C",
        adapters = listOf(SchoolAdapter(name = "教务系统", script = "PINKIE-zhengfang.js", url = "http://zfjw.demo.net/xtgl/index_initMenu.html")),
      )
    val matched = listOf(demoNet).matchAdapter("https://authserver.demo.net/personalInfo/personCenter/index.html")
    assertEquals("demo_net", matched?.first?.id)
    assertEquals("http://zfjw.demo.net/xtgl/index_initMenu.html", matched?.second?.url)

    val dupA = School(id = "a", name = "甲校", initial = "J", adapters = listOf(SchoolAdapter(name = "教务", script = "a.js", url = "https://a.shared.edu.cn/")))
    val dupB = School(id = "b", name = "乙校", initial = "Y", adapters = listOf(SchoolAdapter(name = "教务", script = "b.js", url = "https://b.shared.edu.cn/")))
    assertNull(listOf(dupA, dupB).matchAdapter("https://authserver.shared.edu.cn/"))
  }
}
