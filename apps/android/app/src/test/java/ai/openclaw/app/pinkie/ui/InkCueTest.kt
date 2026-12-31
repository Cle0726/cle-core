package ai.openclaw.app.pinkie.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class InkCueTest {
  @Test
  fun actionsRouteByToolNotCaptionOrRawArguments() {
    val actions =
      mapOf(
        "pinkie_search" to InkCue.Web,
        "web_search" to InkCue.Web,
        "code_search" to InkCue.Code,
        "memory_search" to InkCue.Recall,
        "memory_get" to InkCue.Recall,
        "read" to InkCue.File,
        "web_fetch" to InkCue.Page,
        "browser" to InkCue.Page,
        "school_timetable" to InkCue.Schedule,
        "image_generate" to InkCue.Draw,
        "imagegen" to InkCue.Draw,
        "image_generation" to InkCue.Draw,
        "computer" to InkCue.Computer,
        "computer_flow" to InkCue.Computer,
        "app_browser" to InkCue.Computer,
        "exec" to InkCue.Terminal,
        "process" to InkCue.Terminal,
        "bash" to InkCue.Terminal,
        "write" to InkCue.Compose,
        "edit" to InkCue.Compose,
        "apply_patch" to InkCue.Compose,
        "code_edit" to InkCue.Compose,
        "clekk_memory" to InkCue.Organize,
        "phone_card" to InkCue.Card,
        "ask_user" to InkCue.Ask,
        "daily_briefing" to InkCue.Brief,
        "cron" to InkCue.Timer,
        "pinkie_session_start" to InkCue.Start,
        "pinkie_mode_ask" to InkCue.Consult,
        "pinkie_session_message" to InkCue.Send,
        "pinkie_session_list" to InkCue.Sessions,
        "phone_todo" to InkCue.Todo,
        "phone_room" to InkCue.Room,
        "watch_changes" to InkCue.Watch,
      )
    assertEquals(34, actions.size)
    for ((tool, expected) in actions) {
      val state = signature(true, true, false, tool = tool, replying = true)
      assertEquals(expected, inkCue(state, tool))
      assertNotEquals(Signature.Thinking, state)
      assertTrue(state.caption("手机记忆", tool).length in 1..8)
      assertEquals(InkCue.Confirm, inkCue(signature(true, false, false, waiting = true, tool = tool), tool))
      assertEquals(InkCue.Idle, inkCue(signature(false, true, false, tool = tool), tool))
    }
    assertEquals(InkCue.Recall, inkCue(signature(true, false, false, tool = "clekk_memory", action = "search"), "clekk_memory"))
  }

  @Test
  fun everyMarkIsUniqueAndCyclesHaveNoSeamOrReducedMotionFlash() {
    val marks = InkCue.entries.map { it.mark }.toSet()
    assertEquals(31, marks.size)
    for (cue in InkCue.entries) {
      for (stroke in cue.mark.split(' ')) assertTrue(stroke.length >= 4 && stroke.length % 2 == 0 && stroke.all { it.isDigit() })
      for (index in 0..20) {
        val x = index / 20f
        assertEquals(0f, cue.light(x, 0f), 0f)
        assertEquals(0f, cue.light(x, 1f), 0f)
      }
      if (cue.periodMs > 0) assertTrue((0..40).any { cue.light(0.3f, it / 40f) > 0.8f })
    }
  }
}
