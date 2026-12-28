package ai.openclaw.app.pinkie.timetable

import ai.openclaw.app.pinkie.ui.rowsOf
import ai.openclaw.app.pinkie.ui.sideBySide
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.time.LocalDate

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class TimetableImportTest {
  @get:Rule val folder = TemporaryFolder()
  private val said = mutableListOf<String>()
  private var saves = 0
  private lateinit var store: TimetableStore
  private lateinit var importing: TimetableImport

  @Before
  fun setUp() {
    store = open()
    importing = TimetableImport("测试大学", store) { said += it }
  }

  private val saved get() = store.state.value

  private fun open() = TimetableStore(File(folder.root, "timetable.json")) { saves++ }

  private fun send(
    action: String,
    json: String = "",
  ) = importing.receive(
    buildJsonObject {
      put("action", action)
      put("id", "p1")
      put("data", buildJsonObject { put("json", json) })
    }.toString(),
  )

  private val classes =
    """[{"name":"高数","teacher":"张","position":"教三 201","day":1,"startSection":1,"endSection":2,"weeks":[1,2,3]},
       {"name":"实验","teacher":null,"position":"楼5","day":2,"isCustomTime":true,"customStartTime":"18:30","customEndTime":"20:55","weeks":[2]}]"""

  @Test
  fun theBrowsersOwnWordsAreNotShown() {
    assertEquals("网络不通，没有读到课表", plainTrouble("没有读到课表：Failed to fetch"))
    assertEquals("网络不通，没有读到课表", plainTrouble("导入出错：Load failed"))
    assertEquals("这一页没读出来，换到课表页再试", plainTrouble("Cannot read properties of null (reading 'x')"))
    assertNull(plainTrouble("请打开 jwgl.xxx.edu.cn 的 Web VPN"))
    assertNull(plainTrouble("教务系统没有回应（500）"))
  }

  @Test
  fun keepsWhatTheSchoolScriptFinds() {
    importing.begin()
    send("courses", classes)
    send("slots", """[{"number":1,"startTime":"08:00","endTime":"08:45"},{"number":2,"startTime":"08:55","endTime":"09:40"}]""")
    send("config", """{"semesterStartDate":"2027-03-01","semesterTotalWeeks":18}""")
    send("done")

    assertEquals(3, said.size)
    assertTrue(said.all { it.contains("\"p1\", true, true") })
    assertTrue(importing.state.value.finished)
    assertFalse(importing.state.value.needsSetup)
    // Another start of the app, with no network involved.
    val again = open().state.value
    assertEquals(saved, again)
    assertEquals(18, again.totalWeeks)
    assertEquals("教三 201", again.lessonsOn(LocalDate.of(2027, 3, 1)).single().room)
    assertEquals(3, saves)
  }

  @Test
  fun asksForWhatThePageDidNotSay() {
    importing.begin()
    send("courses", classes)
    send("done")
    assertTrue(importing.state.value.needsSetup)
  }

  @Test
  fun importingAgainKeepsOwnClassesAndChanges() {
    importing.begin()
    send("courses", classes)
    val maths = saved.courses.first().id
    store.update { it.copy(courses = it.courses + Course(id = "own", name = "自习", day = 5, from = 1, to = 2, mine = true)).changing(DayChange(maths, "2027-03-08")) }
    send("courses", classes)
    assertEquals(listOf("高数", "实验", "自习"), saved.courses.map { it.name })
    assertEquals(1, saved.changes.size)
  }

  @Test
  fun ignoresPagesUnlessImporting() {
    send("courses", classes)
    assertTrue(saved.courses.isEmpty())
    importing.begin()
    importing.receive("not json")
    send("courses", "broken")
    assertTrue(said.single().contains("false"))
    assertTrue(saved.courses.isEmpty())
  }

  @Test
  fun passesQuestionsOnAndAnswersThem() {
    importing.begin()
    importing.receive("""{"action":"select","id":"q","data":{"title":"学期","items":"[\"上\",\"下\"]","selected":1}}""")
    val question = importing.state.value.question as ImportQuestion.Pick
    assertEquals(listOf("上", "下"), question.items)
    importing.reply(question, JsonPrimitive(0))
    assertNull(importing.state.value.question)
    assertEquals("window.pinkieTimetableAnswer(\"q\", true, 0)", said.last())
    importing.receive("""{"action":"prompt","id":"r","data":{"title":"学号"}}""")
    importing.dismiss(importing.state.value.question!!)
    assertEquals("window.pinkieTimetableAnswer(\"r\", true, null)", said.last())
  }

  @Test
  fun everySchoolInTheListHasItsScript() {
    val assets = RuntimeEnvironment.getApplication().assets
    val scripts = SchoolScripts(assets)
    val schools = scripts.schools()
    assertTrue(schools.size > 250)
    assertEquals(schools.size, schools.map { it.id }.toSet().size)
    schools.flatMap { it.adapters }.forEach { assertTrue(it.script, scripts.runnable(it).length > 1000) }
    assertEquals("重庆大学", schools.matching("重庆大学").first().name)
    assertEquals(schools, schools.matching(" "))
  }

  @Test
  fun placesClassesOnTheGrid() {
    val timetable =
      Timetable(
        semesterStart = "2027-03-01",
        slots = usualSlots,
        courses =
          listOf(
            Course(id = "a", name = "a", day = 1, from = 1, to = 2),
            Course(id = "b", name = "b", day = 1, from = 2, to = 3),
            Course(id = "c", name = "c", day = 1, start = "18:30", end = "20:55"),
          ),
      )
    val placed = timetable.lessonsOn(LocalDate.of(2027, 3, 1)).map { it to rowsOf(it, timetable) }
    assertEquals(listOf(1..2, 2..3, 9..11), placed.map { it.second })
    assertEquals(listOf(2, 1), sideBySide(placed).map { it.size })
  }

  private fun choose(items: String) = importing.receive("""{"action":"select","id":"p9","data":{"title":"学期","items":"$items","selected":0}}""")

  @Test
  fun asksOnceThenRemembers() {
    val answers = mutableMapOf<String, String>()
    importing = TimetableImport("测试大学", store, answers) { said += it }
    importing.begin(TimetableImport.Asking.OnlyNew)
    choose("[\\\"春\\\",\\\"秋\\\"]")
    importing.reply(importing.state.value.question!!, JsonPrimitive(1))
    assertEquals(mapOf("学期" to "秋"), answers)

    // In the background: known answers are given, the rest is declined, and nothing waits for the user.
    said.clear()
    importing.begin(TimetableImport.Asking.Nothing)
    choose("[\\\"秋\\\",\\\"春\\\"]")
    choose("[\\\"夏\\\"]")
    importing.receive("""{"action":"alert","id":"p1","data":{"title":"课表","text":"请先登录","confirm":"好"}}""")
    assertNull(importing.state.value.question)
    assertEquals(listOf("0", "null", "true"), said.map { it.substringAfter("true, ").removeSuffix(")") })
    assertEquals("请先登录", importing.state.value.message)
  }
}
