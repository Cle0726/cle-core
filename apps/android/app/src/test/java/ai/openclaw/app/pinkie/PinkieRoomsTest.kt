package ai.openclaw.app.pinkie

import ai.openclaw.app.gateway.GatewayRequestRejected
import ai.openclaw.app.gateway.GatewaySession
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId

class PinkieRoomsTest {
  private val asked = mutableListOf<String>()

  private fun rooms(answer: (String) -> String) =
    PinkieRooms { method, params, _ ->
      val line = "$method $params"
      asked += line
      answer(line)
    }

  private fun refusal(message: String): Nothing = throw GatewayRequestRejected(GatewaySession.ErrorShape("INVALID_REQUEST", message))

  private fun listed(vararg rows: String) = """{"rooms":[${rows.joinToString(",")}]}"""

  private fun row(
    key: String,
    title: String,
    at: Long = 1,
    extra: String = "",
  ) = """{"key":"$key","title":"$title","updatedAt":$at$extra}"""

  @Test
  fun currentAndArchivedAreBothListedNewestFirst() =
    runTest {
      val rooms =
        rooms { line ->
          if ("archived" in line) {
            listed(row("c", "旧", 5, ""","archived":true"""))
          } else {
            listed(row("a", "港赛", 1), row("b", "作业", 9, ""","state":"working","unread":true"""))
          }
        }
      rooms.refresh()
      assertEquals(listOf("b", "c", "a"), rooms.rooms.value.map { it.key })
      assertEquals(RoomSupport.Yes, rooms.support.value)
      assertEquals("在干活", roomStateLabel(rooms.rooms.value.first()))
    }

  @Test
  fun remoteLightFollowsOnlyTheCurrentWorkingRoomUntilItStops() =
    runTest {
      var state = "working"
      val rooms =
        rooms { line ->
          if ("archived" in line) {
            listed(row("c", "旧", 5, ""","archived":true,"state":"working""""))
          } else {
            listed(row("a", "作业", 1, ""","state":"$state""""), row("b", "闲聊"))
          }
        }
      rooms.refresh()
      assertTrue(!rooms.confirmWorking("b"))
      assertTrue(!rooms.confirmWorking("c"))
      assertEquals(2, asked.size)
      assertTrue(rooms.confirmWorking("a"))
      state = "waiting"
      assertTrue(!rooms.confirmWorking("a"))
      val current = rooms.rooms.value
      assertTrue(current.single { it.key == "a" }.waiting)
      assertTrue(!rooms.confirmWorking("a"))
      assertEquals(4, asked.size)
      assertTrue(asked.drop(2).all { "archived" !in it })
    }

  @Test
  fun anOldComputerIsNotAnError() =
    runTest {
      val rooms = rooms { refusal("unknown method: pinkie.rooms.list") }
      rooms.refresh()
      assertEquals(RoomSupport.No, rooms.support.value)
      assertEquals(emptyList<PinkieRoom>(), rooms.rooms.value)
    }

  @Test
  fun theComputersOwnWordsAreShown() =
    runTest {
      val rooms = rooms { refusal("子聊天太多了。") }
      val problem = runCatching { rooms.create("港赛") }.exceptionOrNull()
      assertEquals("子聊天太多了。", problem?.message)
    }

  @Test
  fun automaticRoomNeverRegistersThePlaceholderAsAUserTitle() =
    runTest {
      val rooms = rooms { """{"room":${row("k", "新对话")}}""" }
      assertEquals("k", rooms.createForTopic("agent:main:pinkie-phone").key)
      assertEquals("""pinkie.rooms.create {"autoTitle":true}""", asked.single())
      val older = rooms { refusal("给子聊天起个名字。") }
      val one = older.createForTopic("agent:main:pinkie-phone")
      assertTrue(one.key.startsWith("agent:main:pinkie-phone-"))
      assertTrue(one.key != older.createForTopic("agent:main:pinkie-phone").key)
      val failed = rooms { refusal("请求超时") }
      assertEquals("请求超时", runCatching { failed.createForTopic("agent:main:pinkie-phone") }.exceptionOrNull()?.message)
    }

  @Test
  fun lateTopicRefreshStopsAfterTheFirstTitleAndKeepsUnread() =
    runTest {
      val rooms =
        rooms { line ->
          if ("create" in line) """{"room":${row("k", "新对话", extra = ""","unread":true""")}}""" else listed(row("k", "旅行计划"))
        }
      rooms.createForTopic("agent:main:pinkie-phone")
      rooms.refreshTopic("k")
      rooms.refreshTopic("k")
      val refreshed = rooms.rooms.value.single()
      assertEquals("旅行计划", refreshed.title)
      assertTrue(refreshed.unread)
      assertEquals(2, asked.size)
    }

  @Test
  fun creatingTrimsTheTitleAndAddsTheRow() =
    runTest {
      val rooms = rooms { """{"room":${row("k", "港赛")},"existed":false}""" }
      val made = rooms.create("  港赛  ")
      assertEquals("k", made.key)
      assertEquals("""pinkie.rooms.create {"title":"港赛"}""", asked.single())
      assertEquals(listOf("k"), rooms.rooms.value.map { it.key })
    }

  @Test
  fun readingClearsTheDotOnceAndRemovingTakesTheRowAway() =
    runTest {
      val rooms =
        rooms { line ->
          when {
            "list" in line && "archived" !in line -> listed(row("a", "港赛", extra = ""","unread":true"""))
            "list" in line -> listed()
            else -> """{"room":null}"""
          }
        }
      rooms.refresh()
      asked.clear()
      rooms.read("a")
      rooms.read("a")
      assertEquals(listOf("""pinkie.rooms.change {"key":"a","action":"read"}"""), asked)
      rooms.remove("a")
      assertEquals(emptyList<PinkieRoom>(), rooms.rooms.value)
    }

  @Test
  fun anotherComputerStartsEmpty() =
    runTest {
      val rooms = rooms { listed(row("a", "港赛")) }
      rooms.refresh()
      rooms.reset()
      assertEquals(RoomSupport.Unknown, rooms.support.value)
      assertEquals(emptyList<PinkieRoom>(), rooms.rooms.value)
    }

  @Test
  fun onlyKnownChatsStayLinks() {
    val rooms = listOf(PinkieRoom(key = "agent:main:pinkie-phone-1", title = "港赛"))
    val text = "[别的](pinkie://room/gone) 和 [港赛](pinkie://room/agent:main:pinkie-phone-1) 还有 [网页](https://example.com)"
    assertEquals("别的 和 [港赛](pinkie://room/agent:main:pinkie-phone-1) 还有 [网页](https://example.com)", plainUnknownRooms(text, rooms))
    assertNull(roomKeyOf("pinkie://other/1"))
  }

  @Test
  fun aLinkToAChatTheListDoesNotHaveIsReportedSoTheListCanBeAskedAgain() {
    val rooms = listOf(PinkieRoom(key = "agent:main:pinkie-phone-1"))
    val text = "[港赛](pinkie://room/agent:main:pinkie-phone-1) [作业](pinkie://room/agent:main:pinkie-phone-2) [网页](https://example.com)"

    assertEquals(listOf("agent:main:pinkie-phone-2"), unlistedRooms(text, rooms))
    assertEquals(emptyList<String>(), unlistedRooms("没有链接", rooms))
  }

  @Test
  fun timesReadShort() {
    val zone = ZoneId.of("UTC")
    // 2027-01-15 08:00 UTC, a Friday.
    val now = 1_800_000_000_000L
    assertEquals("7:55", roomTime(now - 300_000, now, zone))
    assertEquals("昨天", roomTime(now - 86_400_000, now, zone))
    assertEquals("周六", roomTime(now - 6 * 86_400_000, now, zone))
    assertEquals("1 月 8 日", roomTime(now - 7 * 86_400_000, now, zone))
    assertEquals("", roomTime(0, now, zone))
  }

  @Test
  fun refreshCoercesNullFieldsAndHandlesBlankOrMalformedPayloads() =
    runTest {
      val withNulls =
        """{"rooms":[{"key":"agent:main:pinkie-phone-1","title":null,"about":null,"state":null,"last":null,"archived":false}]}"""
      val rooms = PinkieRooms { _, _, _ -> withNulls }
      rooms.refresh()
      assertEquals(RoomSupport.Yes, rooms.support.value)
      assertEquals(1, rooms.rooms.value.size)
      val room = rooms.rooms.value.single()
      assertEquals("", room.title)
      assertEquals("idle", room.state)

      val blank = PinkieRooms { _, _, _ -> "" }
      blank.refresh()
      assertEquals(RoomSupport.Yes, blank.support.value)
      assertTrue(blank.rooms.value.isEmpty())

      val broken = PinkieRooms { _, _, _ -> "not-json" }
      assertTrue(runCatching { broken.refresh() }.exceptionOrNull() is PinkieException)
    }
}
