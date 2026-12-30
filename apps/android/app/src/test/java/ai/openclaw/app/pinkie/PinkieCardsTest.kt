package ai.openclaw.app.pinkie

import ai.openclaw.app.pinkie.timetable.Course
import ai.openclaw.app.pinkie.timetable.Timetable
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PinkieCardsTest {
  private val listed =
    """{"cards":[
      {"id":"a","kind":"confirm","title":"发邮件","body":"正文","details":[{"label":"收件人","value":"x@y.z"}],"editable":true,"action":"发送","session":"s","at":1,"state":"waiting","extra":1},
      {"id":"b","kind":"notice","title":"有新比赛","body":"截止 1 月 3 日","state":"waiting"},
      {"id":"c","title":"旧的","body":"x","state":"approve"}]}"""

  @Test
  fun onlyWaitingCardsAreShownAndAnsweredOnesLeave() =
    runTest {
      val asked = mutableListOf<Pair<String, String>>()
      val cards =
        PinkieCards { method, params, _ ->
          asked += method to params
          if (method == "pinkie.cards.list") listed else "{}"
        }
      cards.refresh()
      assertEquals(listOf("a", "b"), cards.waiting.value.map { it.id })
      val (mail, news) = cards.waiting.value
      assertEquals("x@y.z", mail.details.single().value)
      assertTrue(news.isNotice)

      cards.agree(mail, "改过的正文")
      assertEquals("pinkie.cards.decide" to """{"id":"a","decision":"approve","body":"改过的正文"}""", asked.last())
      cards.seen(news)
      assertEquals("""{"id":"b","decision":"seen"}""", asked.last().second)
      assertTrue(cards.waiting.value.isEmpty())
    }

  @Test
  fun unchangedTextIsNotSentBackAndAFailedAnswerKeepsTheCard() =
    runTest {
      val asked = mutableListOf<String>()
      var broken = false
      val cards =
        PinkieCards { method, params, _ ->
          if (broken) throw PinkieException("没有送到")
          asked += params
          if (method == "pinkie.cards.list") listed else "{}"
        }
      cards.refresh()
      val mail = cards.waiting.value.first()
      broken = true
      assertTrue(runCatching { cards.agree(mail) }.isFailure)
      assertEquals(2, cards.waiting.value.size)
      broken = false
      cards.agree(mail)
      assertFalse(asked.last().contains("body"))
      // The fake computer still lists it, as a list asked for before the answer would.
      cards.refresh()
      assertEquals(listOf("b"), cards.waiting.value.map { it.id })
      cards.refuse(cards.waiting.value.first(), "太生硬")
      assertEquals("""{"id":"b","decision":"reject","note":"太生硬"}""", asked.last())
    }

  @Test
  fun aQuestionIsAnsweredWithPicksOrOwnWords() =
    runTest {
      val asked = mutableListOf<String>()
      val question = """{"cards":[{"id":"q","kind":"ask","title":"方案","body":"先做哪个？","options":[{"label":"海报","description":"快"},{"label":"视频"}],"multiSelect":true,"state":"waiting"}]}"""
      val cards =
        PinkieCards { method, params, _ ->
          asked += params
          if (method == "pinkie.cards.list") question else "{}"
        }
      cards.refresh()
      val card = cards.waiting.value.single()
      assertTrue(card.isQuestion && card.multiSelect)
      assertEquals(listOf("海报", "视频"), card.options.map { it.label })
      cards.answer(card, listOf("视频"), "一分钟以内")
      assertEquals("""{"id":"q","decision":"answer","note":"一分钟以内","picks":["视频"]}""", asked.last())
      assertTrue(cards.waiting.value.isEmpty())
    }

  @Test
  fun accessReplyDoesNotCrossComputers() =
    runTest {
      val late = CompletableDeferred<String>()
      val cards = PinkieCards { _, _, _ -> late.await() }
      val read = launch(start = CoroutineStart.UNDISPATCHED) { cards.refreshTrust() }
      cards.invalidateTrust()
      late.complete("""{"full":true}""")
      read.join()
      assertEquals(null, cards.fullTrust.value)
    }

  @Test
  fun accessCannotPretendToSucceedOrRemainOnAfterAnUnknownReply() =
    runTest {
      var reply = """{"full":true}"""
      val cards = PinkieCards { _, _, _ -> reply }
      cards.refreshTrust()
      assertTrue(runCatching { cards.setFullTrust(false) }.exceptionOrNull() is PinkieException)
      assertEquals(true, cards.fullTrust.value)
      reply = "{}"
      assertTrue(runCatching { cards.refreshTrust() }.exceptionOrNull() is PinkieException)
      assertEquals(null, cards.fullTrust.value)
      reply = """{"full":false}"""
      cards.setFullTrust(false)
      assertEquals(false, cards.fullTrust.value)
    }

  @Test
  fun fullTrustIsReadAndChangedOnTheComputer() =
    runTest {
      val asked = mutableListOf<Pair<String, String>>()
      val cards =
        PinkieCards { method, params, _ ->
          asked += method to params
          if (method == "pinkie.trust.set") """{"full":true}""" else """{"full":false}"""
        }
      cards.refreshTrust()
      assertEquals(false, cards.fullTrust.value)
      cards.setFullTrust(true)
      assertEquals(true, cards.fullTrust.value)
      assertEquals("pinkie.trust.set" to """{"full":true}""", asked.last())
    }

  @Test
  fun timetableSyncSkipsInitialEmptySendsFullPayloadAndClearsWithNull() =
    runTest {
      val asked = mutableListOf<Pair<String, String>>()
      val cards =
        PinkieCards { method, params, _ ->
          asked += method to params
          """{"ok":true}"""
        }
      cards.syncTimetable(Timetable())
      assertTrue(asked.isEmpty())

      val table =
        Timetable(
          school = "测试大学",
          semesterStart = "2027-02-22",
          courses =
            listOf(
              Course(
                id = "c1",
                name = "高等数学",
                room = "教三-201",
                day = 1,
                from = 1,
                to = 2,
                weeks = listOf(1),
              ),
            ),
        )
      cards.syncTimetable(table)
      assertEquals(1, asked.size)
      assertEquals("pinkie.timetable.set", asked[0].first)
      assertTrue(asked[0].second.contains("\"courses\":["))
      assertTrue(asked[0].second.contains("\"totalWeeks\":20"))

      // Identical timetable on the same connection is not sent twice.
      cards.syncTimetable(table)
      assertEquals(1, asked.size)

      // Clearing after having classes pushes null instead of an empty object.
      cards.syncTimetable(Timetable())
      assertEquals("pinkie.timetable.set" to """{"timetable":null}""", asked.last())

      // Reconnecting clears the cache so the timetable is pushed again.
      cards.resetTimetableSync()
      cards.syncTimetable(table)
      assertEquals(3, asked.size)
    }

  @Test
  fun refreshCoercesNullDefaultsAndWrapsMalformedJsonInPinkieException() =
    runTest {
      val withNulls =
        """{"cards":[{"id":"q1","kind":"ask","title":null,"body":"选一个","options":[{"label":"A","description":null}],"action":null,"session":null,"state":"waiting"}]}"""
      val cards = PinkieCards { _, _, _ -> withNulls }
      cards.refresh()
      val card = cards.waiting.value.single()
      assertEquals("", card.title)
      assertEquals("", card.options.single().description)

      val blank = PinkieCards { _, _, _ -> "" }
      blank.refresh()
      assertTrue(blank.waiting.value.isEmpty())

      val broken = PinkieCards { _, _, _ -> "not-json" }
      assertTrue(runCatching { broken.refresh() }.exceptionOrNull() is PinkieException)
    }
}
