package ai.openclaw.app.pinkie

import ai.openclaw.app.pinkie.timetable.Course
import ai.openclaw.app.pinkie.timetable.Timetable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.File
import java.time.LocalDate
import java.time.ZoneOffset

class LocalNoticeTest {
  @Test
  fun relativeTimesRollOverButAmbiguousNoticesStayBlank() {
    val today = LocalDate.of(2027, 12, 31)
    assertEquals("2028-01-01 15:30", LocalNotice.suggest("明天下午三点半到场", today))
    assertEquals("2028-01-02 14:05", LocalNotice.suggest("后天下午两点05分", today))
    assertEquals("2027-12-31 09:00", LocalNotice.suggest("今天上午9点", today))
    for (ambiguous in listOf("今天或明天上午9点", "明天上午十点或十一点", "明天 2027-12-31 10:00", "大后天15:00", "明天3点一刻")) {
      assertEquals("", LocalNotice.suggest(ambiguous, today))
    }
  }

  @Test
  fun aReplyIsNotProofThatAFileWasDelivered() {
    assertEquals(ComputerResult.FAILED, ComputerResult.forReply(" 文档未确认：没有提交。"))
    assertEquals(ComputerResult.REPLIED, ComputerResult.forReply("请先核对。"))
  }

  @Test
  fun limitsBeforeDecodingAndRejectsBinaryData() {
    assertEquals("通知", LocalNotice.read("\uFEFF通知\n".byteInputStream()))
    assertEquals(LocalNotice.LIMIT, LocalNotice.read("a".repeat(LocalNotice.LIMIT).byteInputStream()).length)
    for (bytes in listOf(ByteArray(LocalNotice.LIMIT + 1), byteArrayOf(0), byteArrayOf(-1), byteArrayOf())) {
      assertThrows(PinkieException::class.java) { LocalNotice.read(ByteArrayInputStream(bytes)) }
    }
  }

  @Test
  fun guessesOnlyOneExplicitTimeAndRequiresReview() {
    assertEquals("2027-09-08 15:00", LocalNotice.suggest("通知\n2027年9月8日 下午3：00"))
    assertEquals("2027-09-08 15:00", LocalNotice.suggest("2027-09-08 15:00"))
    assertEquals("", LocalNotice.suggest("本周三 15:00"))
    assertEquals("", LocalNotice.suggest("2027-02-29 15:00"))
    assertEquals("", LocalNotice.suggest("2027-09-08 15:00 或 16:00"))
    assertEquals("", LocalNotice.suggest("2027-09-08 或 2027-09-09 15:00"))
    assertNull(LocalNotice.review(Timetable(), "2027-09-08"))
  }

  @Test
  fun comparesStartAgainstTheActualSemesterAndLessonBoundaries() {
    val course = Course(id = "art", name = "设计史", day = 3, start = "13:00", end = "14:00")
    val table = Timetable(semesterStart = "2027-09-06", courses = listOf(course))

    fun check(at: String): String = requireNotNull(LocalNotice.review(table, at, ZoneOffset.UTC)).check
    assertEquals("开始时有课：设计史", check("2027-09-08 13:00"))
    assertEquals("活动开始时没有排课。", check("2027-09-08 14:00"))
    assertTrue(check("2027-01-01 12:00").contains("自行核对"))
    val empty = requireNotNull(LocalNotice.review(Timetable(), "2027-09-08 14:00"))
    assertTrue(empty.check.contains("无法核对"))
  }

  @Test
  fun reminderNeedsAFutureInstantEvenAfterReview() {
    val review = NoticeReview(3_600_000, "")
    assertEquals(listOf(1_800_000L), review.reminder(30, 0))
    assertTrue(review.reminder(0, 0).isEmpty())
    assertThrows(PinkieException::class.java) { review.reminder(30, 1_800_000) }
    assertThrows(PinkieException::class.java) { review.reminder(0, 3_600_000) }
  }

  @Test
  fun onlyApprovedFieldsCanReachAnIdleComputerWithoutCallingTheModel() {
    val calls = mutableListOf<ComputerTaskRequest>()
    val chat = PinkieDirectChat(File("unused"), { _, _ -> error("no model") })
    var state = DirectComputer.OFFLINE
    chat.setComputerBridge(availability = { state }, onDispatch = { calls.add(it) })
    val time = "2027-09-08 15:00"
    val text = LocalNotice.read("读书会\n$time\n仅本地可见".byteInputStream())
    val title = text.substringBefore('\n')
    assertEquals(DirectComputer.OFFLINE.blocked, chat.sendNotice(title, time))
    state = DirectComputer.BUSY
    assertEquals(DirectComputer.BUSY.blocked, chat.sendNotice(title, time))
    state = DirectComputer.READY
    assertTrue(chat.sendNotice("<computer_task>", time) != null)
    assertTrue(calls.isEmpty())
    assertNull(chat.sendNotice(title, time))
    val prompt = calls.single().prompt
    assertTrue(prompt.contains(title))
    assertTrue(prompt.contains(time))
    assertFalse(prompt.contains("仅本地可见"))
    assertTrue(
      chat.state.value.messages
        .isEmpty(),
    )
  }
}
