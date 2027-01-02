package ai.openclaw.app.pinkie.todo

import ai.openclaw.app.pinkie.LocalNotice
import ai.openclaw.app.pinkie.buildDirectSystemPrompt
import ai.openclaw.app.pinkie.phoneDirectory
import ai.openclaw.app.pinkie.timetable.Timetable
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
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
import java.time.ZoneId

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PhoneTodosTest {
  @get:Rule val folder = TemporaryFolder()
  private val zone = ZoneId.systemDefault()
  private val now = parseDue("2027-03-01 09:00", zone)!!.first
  private val tomorrow = parseDue("2027-03-02 15:00", zone)!!.first
  private lateinit var todos: PhoneTodos

  /** The computer: what it holds and what it was asked. */
  private val there = linkedMapOf<String, TodoFields>()
  private val asked = mutableListOf<String>()
  private var next = 0

  @Before
  fun setUp() {
    todos = open()
  }

  private fun open() = PhoneTodos(File(folder.root, "todos.json"), onChange = {}) { now }

  private fun sync(computer: String = "desk") =
    runBlocking {
      todos.sync(computer) { method, params, _ ->
        val sent = Json.decodeFromString<JsonObject>(params)

        fun text(key: String) = (sent[key] as? JsonPrimitive)?.content.orEmpty()
        asked += "$method ${text("action")}".trim()

        fun row(id: String) =
          there.getValue(id).let {
            buildJsonObject {
              put("id", id)
              put("title", it.title)
              put("note", it.note)
              put("due", it.due)
              put("timed", it.timed)
              put("doneAt", if (it.done) 1L else 0L)
            }
          }
        when (method) {
          "pinkie.todos.list" ->
            buildJsonObject {
              put("items", buildJsonArray { there.filterValues { !it.done }.keys.forEach { add(row(it)) } })
              put("done", buildJsonArray { there.filterValues { it.done }.keys.forEach { add(row(it)) } })
            }.toString()
          "pinkie.todos.add" -> {
            val id = "r${++next}"
            val due = parseDue(text("due"), zone)!!
            there[id] = TodoFields(text("title"), text("note"), due.first, due.second)
            buildJsonObject { put("item", row(id)) }.toString()
          }
          else -> {
            val id = text("id")
            when (text("action")) {
              "remove" -> there.remove(id)
              "done" -> there[id] = there.getValue(id).copy(done = true)
              "reopen" -> there[id] = there.getValue(id).copy(done = false)
              else -> there[id] = there.getValue(id).copy(title = text("title"), note = text("note"))
            }
            "{}"
          }
        }
      }
    }

  private val titles get() = todos.items.value.map { it.title }

  @Test
  fun remindsAsTheComputerDoes() {
    assertEquals(listOf(tomorrow - 24 * 3_600_000L, tomorrow - 2 * 3_600_000L), defaultReminders(tomorrow, true, now, zone))
    val dayOnly = parseDue("2027-03-03", zone)!!.first
    assertEquals(listOf(parseDue("2027-03-02 20:00", zone)!!.first, parseDue("2027-03-03 09:00", zone)!!.first), defaultReminders(dayOnly, false, now, zone))
    assertEquals(listOf(now + 30 * 60_000L), defaultReminders(now + 60 * 60_000L, true, now, zone))
    val todo = todos.add("交作业", tomorrow, true).after
    assertEquals(listOf("交作业"), ringing(todos.all(), now, todo.remind.first()).map { it.title })
    assertEquals(todo.remind.first(), nextRing(todos.all(), now))
  }

  @Test
  fun writesDownWhatAReplyMarks() {
    val said = todos.keepFrom("好的，记下了。\n<todo>{\"title\":\"交作业\",\"due\":\"2027-03-02 15:00\"}</todo>")
    assertEquals("好的，记下了。", said)
    assertEquals(
      tomorrow,
      todos.items.value
        .single()
        .due,
    )
    assertTrue(todos.undo(todos.lastSaved.value.single()))
    assertEquals(emptyList<String>(), titles)
  }

  @Test
  fun neverClaimsWhatWasNotWrittenDown() {
    assertTrue("没记上" in todos.keepFrom("记下了。<todo>{\"title\":\"旧事\",\"due\":\"2020-01-01\"}</todo>"))
    assertTrue("没记上" in todos.keepFrom("记下了。<todo>{\"title\":\"半截"))
    assertEquals(emptyList<String>(), titles)
    assertEquals("好。", visibleReply("好。<to"))
    assertEquals("a < b", visibleReply("a < b"))
  }

  @Test
  fun malformedActionKeepsOrdinaryAnswerWithoutClaimingSuccess() {
    val answer = "明天是周二。"
    assertEquals(answer, todos.keepFrom("$answer\n<todo>{}</todo>"))
    assertEquals("$answer\n没记上。", todos.keepFrom("$answer 已记下了。\n<todo>{"))
    assertEquals("可以记下这个公式。", todos.keepFrom("可以记下这个公式。"))
    assertTrue(todos.lastSaved.value.isEmpty())
    assertTrue(titles.isEmpty())
  }

  @Test
  fun oneReplyIsOneDurableChange() {
    var writes = 0
    val store = PhoneTodos(File(folder.root, "todos.json"), onChange = { writes++ }) { now }
    val first = """<todo>{"title":"一"}</todo>"""
    val second = """<todo>{"title":"二"}</todo>"""
    store.keepFrom("$first\n<todo>{}</todo>")
    assertEquals(0, writes)
    store.keepFrom("$first\n$second")
    assertEquals(1, writes)
    assertEquals(2, store.lastSaved.value.size)
    val restored = open().items.value
    assertEquals(setOf("一", "二"), restored.map { it.title }.toSet())
  }

  @Test
  fun removalCanBeTakenBack() {
    val added = todos.add("取快递").after
    val removed = todos.remove(added.id)!!
    assertEquals(emptyList<String>(), titles)
    assertTrue(todos.undo(removed))
    assertEquals(listOf("取快递"), titles)
    assertEquals(listOf("取快递"), open().items.value.map { it.title })
  }

  @Test
  fun bothSidesMeetWithoutCopies() {
    there["r9"] = TodoFields("电脑上的")
    there["r8"] = TodoFields("两边都有")
    todos.add("两边都有")
    todos.add("手机上的", tomorrow, true)
    sync()
    sync()
    assertEquals(setOf("电脑上的", "两边都有", "手机上的"), titles.toSet())
    assertEquals(3, titles.size)
    assertEquals(3, there.size)
    assertEquals(1, asked.count { it == "pinkie.todos.add" })
  }

  @Test
  fun removedStaysRemoved() {
    there["r1"] = TodoFields("电脑删")
    there["r2"] = TodoFields("手机删")
    sync()
    there.remove("r1")
    todos.remove(
      todos.items.value
        .first { it.title == "手机删" }
        .id,
    )
    sync()
    sync()
    assertEquals(emptyList<String>(), titles)
    assertTrue(there.isEmpty())
    assertFalse("pinkie.todos.add" in asked)
  }

  @Test
  fun changesTravelBothWays() {
    there["r1"] = TodoFields("一")
    there["r2"] = TodoFields("二")
    sync()
    there["r1"] = TodoFields("一改")
    todos.setDone(
      todos.items.value
        .first { it.title == "二" }
        .id,
      true,
    )
    sync()
    assertEquals(listOf("一改", "二"), titles)
    assertTrue(there.getValue("r2").done)
  }

  @Test
  fun anotherComputerDeletesNothing() {
    there["r1"] = TodoFields("旧电脑的")
    sync()
    there.clear()
    sync("laptop")
    assertEquals(listOf("旧电脑的"), titles)
    assertTrue(there.isEmpty())
    assertNull(
      todos.items.value
        .single()
        .deleted
        .takeIf { it },
    )
  }

  @Test
  fun strictCalendarAndEveryStreamBoundary() {
    val zone = ZoneId.of("America/Los_Angeles")
    assertNull(parseDue("2027-03-14 02:30", zone))
    assertNull(parseDue("2027-02-29 08:00", zone))
    val prompt = buildDirectSystemPrompt(Timetable(), java.time.LocalDateTime.parse("2026-12-31T23:59"))
    assertTrue("周四" in prompt && "明天是2027-01-01" in prompt)
    val midnight = parseDue("2027-01-01 00:00", zone)!!.first
    assertEquals("2026-12-31 23:59", formatDue(midnight - 60_000, true, zone))
    val day = parseDue("2027-03-14", zone)!!.first
    assertEquals(
      listOf("2027-03-13 20:00", "2027-03-14 09:00"),
      defaultReminders(day, false, 0, zone).map { formatDue(it, true, zone) },
    )
    for (tag in listOf("<todo>", "</todo>", "<remember>", "</remember>")) {
      for (n in 1..tag.length) assertEquals("好", visibleReply("好" + tag.take(n)))
    }
    assertEquals("没记上。", todos.keepFrom("记下了。\n<todo>{}</todo>"))
    assertTrue(titles.isEmpty())
  }

  @Test
  fun interruptedSyncConflictAndUndoAfterRemoval() {
    there["r1"] = TodoFields("原来")
    sync()
    val row = todos.items.value.single()
    todos.edit(row.id, "手机", 0, false, "")
    there["r1"] = TodoFields("电脑", done = true)
    runBlocking { todos.sync("desk") { _, _, _ -> throw java.io.IOException() } }
    todos = open()
    sync()
    assertEquals("手机", there.getValue("r1").title)
    assertTrue(
      todos.items.value
        .single()
        .done,
    )
    val receipt = todos.remove(row.id)!!
    sync()
    assertTrue(todos.undo(receipt))
    assertFalse(todos.undo(receipt))
    assertEquals(listOf("手机"), titles)
  }

  @Test
  fun expiredLocalStaysHereAndMixedCardsKeepOtherLines() {
    val item = todos.add("作业", tomorrow, true).after
    todos = PhoneTodos(File(folder.root, "todos.json"), onChange = {}) { tomorrow + 1 }
    sync()
    assertTrue(there.isEmpty())
    assertEquals(listOf("作业"), titles)
    val card =
      ai.openclaw.app.pinkie
        .PinkieCard("test", "notice", "2 件事快到时间了", "作业：今天 15:00截止\n其他", at = tomorrow)
    assertEquals("其他", filterRung(card, listOf(item)) { tomorrow }?.body)
    assertEquals(card, filterRung(card, listOf(item)) { 0 })
    val different = card.copy(body = "作业：明天 15:00截止")
    assertEquals(different, filterRung(different, listOf(item)) { tomorrow })
  }

  @Test
  fun conflictingNotesAndEditDuringRemoteDeletionLoseNothing() {
    there["r9"] = TodoFields("作业", note = "甲")
    todos.add("作业", note = "乙")
    sync()
    sync()
    assertEquals(
      setOf("甲", "乙"),
      todos.items.value
        .map { it.note }
        .toSet(),
    )
    val pulled = todos.items.value.single { it.remoteId == "r9" }
    todos.edit(pulled.id, "本地改名", 0, false, "甲")
    there.remove("r9")
    sync()
    sync()
    assertTrue("本地改名" in titles)
    assertFalse(there.values.any { it.title == "本地改名" })
  }

  @Test
  fun firstPairingAdoptsOfflineDataButOtherComputersAndAccountsCannotSeeIt() {
    val app = RuntimeEnvironment.getApplication()
    val initial = phoneDirectory(app, "first", null)
    assertEquals(initial, phoneDirectory(app, "first", "desk"))
    val another = phoneDirectory(app, "first", "laptop")
    assertFalse(another == initial)
    assertEquals(another, phoneDirectory(app, "first", null))
    assertFalse(initial == phoneDirectory(app, "second", "desk"))
    assertEquals(initial, phoneDirectory(app, "first", "desk"))
  }

  @Test
  fun noticeReadDoesNotWriteAndDoubleConfirmationKeepsOneReminderAfterRestart() {
    val text = LocalNotice.read("读书会\n2027年3月2日 下午3:00".byteInputStream())
    val review = requireNotNull(LocalNotice.review(Timetable(), LocalNotice.suggest(text), zone))
    assertTrue(open().items.value.isEmpty())
    val reminders = review.reminder(30, now)
    val saved = todos.add("读书会", review.due, timed = true, remind = reminders)
    assertNull(saved.before)
    val repeated = todos.add("读书会", review.due, timed = true, remind = emptyList())
    assertEquals(saved.after.id, repeated.before?.id)
    val restored = open().items.value.single()
    assertEquals(listOf(tomorrow - 30 * 60_000L), restored.remind)
  }
}
