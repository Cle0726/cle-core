package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.chat.ChatMessage
import ai.openclaw.app.chat.ChatMessageContent
import ai.openclaw.app.pinkie.PinkieDraft
import ai.openclaw.app.pinkie.PinkieRoom
import ai.openclaw.app.pinkie.RoomSupport
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class RoomStateTest {
  private val main = "agent:main:main"
  private val side = "agent:main:pinkie-phone-1"

  @Test
  fun onlyChatsThisPhoneStartedCountAsSideChatsBeforeTheyAreListed() {
    assertTrue(isRoomKey(side, main))
    assertFalse(isRoomKey("agent:main:pinkie-phone", main))
    assertFalse(isRoomKey(main, main))
    assertTrue(inRoom(side, main, emptyList(), RoomSupport.Yes))
    assertFalse(inRoom(side, main, emptyList(), RoomSupport.No))
    assertFalse(inRoom("agent:main:pinkie-phone", main, emptyList(), RoomSupport.Yes))
  }

  @Test
  fun rowsSplitByArchivedAndNarrowBySearch() {
    val rooms = listOf(PinkieRoom(key = "a", title = "港赛"), PinkieRoom(key = "b", title = "作业", last = "周五交"), PinkieRoom(key = "c", title = "旧", archived = true))
    assertEquals(listOf("a", "b"), roomRows(rooms, false, "", PinkieRoom::title).map { it.key })
    assertEquals(listOf("b"), roomRows(rooms, false, " 周五 ", PinkieRoom::title).map { it.key })
    assertEquals(listOf("c"), roomRows(rooms, true, "", PinkieRoom::title).map { it.key })
  }

  @Test
  fun eachSideChatKeepsItsOwnWords() {
    val kept = PinkieDraft()
    val drafts = RoomDrafts(kept)
    assertSame(kept, drafts.of("agent:main:pinkie-phone", main))
    val one = drafts.of(side, main)
    assertNotSame(kept, one)
    one.type("写一半")
    assertEquals("写一半", drafts.of(side, main).text)
    assertEquals("", drafts.of("agent:main:pinkie-phone-2", main).text)
    drafts.clear()
    assertEquals("", drafts.of(side, main).text)
  }

  @Test
  fun aPlaceFollowsItsLineWhenNewOnesArrive() {
    val place = RoomPlace(index = 1, offset = 8, saidAt = 200)
    assertEquals(3, place.rowIn(listOf(400L, 300L, null, 200L, 100L)))
    assertEquals(1, place.rowIn(listOf(400L, 300L)))
  }

  @Test
  fun theNewestLineNeedsNoPlace() {
    val places = RoomPlaces()
    places.leave(side, 4, 12)
    assertEquals(RoomPlace(4, 12), places.of(side))
    places.leave(side, 0, 0)
    assertNull(places.of(side))
  }

  @Test
  fun thoseThatNeedAnEyeComeFirstAndTheRestKeepTheirOrder() {
    val states = listOf("idle", "failed", "idle", "working", "waiting")
    val rooms = states.mapIndexed { index, state -> PinkieRoom(key = "$index", state = state) }
    assertEquals(listOf("4", "3", "1", "0", "2"), roomOrder(rooms).map { it.key })
  }

  @Test
  fun theOneFirstLineFollowsWhatTheChatWasOpenedFor() {
    assertEquals(RoomOpener("帮我理一下下一步", "帮我理一下下一步"), roomOpener("  "))
    assertEquals("先把这件事拆成几步：周五前分工", roomOpener(" 周五前分工 ").words)
  }

  @Test
  fun theMainCardShowsWhatWasSaidLastOnOneLine() {
    fun said(
      role: String,
      words: String,
      at: Long,
    ) = ChatMessage("$at", role, listOf(ChatMessageContent(type = "text", text = words)), at)
    val messages = listOf(said("assistant", "\n**好的**，看 [港赛](pinkie://room/a)\n第二行", 1), said("user", "嗯", 2))
    assertEquals(RoomLine("好的，看 港赛", 1), lastLine(messages))
    assertNull(lastLine(listOf(said("user", "嗯", 2))))
  }
}
