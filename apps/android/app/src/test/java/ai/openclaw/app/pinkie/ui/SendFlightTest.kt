package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.chat.ChatMessageContent
import ai.openclaw.app.chat.ChatSendOutcome
import ai.openclaw.app.pinkie.PinkieDirectChat
import ai.openclaw.app.pinkie.PinkieDraft
import ai.openclaw.app.pinkie.mergePhonePosts
import ai.openclaw.app.pinkie.timetable.Timetable
import ai.openclaw.app.ui.chat.PendingAttachment
import android.os.VibrationEffect
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class SendFlightTest {
  @get:Rule val folder = TemporaryFolder()

  @Test
  fun sendAndFailureEachUseOnePhysicalClick() {
    assertEquals(VibrationEffect.EFFECT_CLICK, effectFor(HapticFeedbackType.Confirm))
    assertEquals(VibrationEffect.EFFECT_HEAVY_CLICK, effectFor(sendFailurePulse))
  }

  @Test
  fun flightsAreIndependentAndFailureDoesNotRestartMotion() {
    val flights = SendFlights()
    flights.field = Rect(20f, 50f, 240f, 80f)
    flights.shell = Rect(0f, 40f, 280f, 90f)
    flights.update("a", FlightEvent.Send)
    val first = flights["a"]
    flights.field = Rect(20f, 10f, 240f, 35f)
    flights.update("b", FlightEvent.Send)
    flights.update("a", FlightEvent.Fail)
    assertSame(first, flights["a"])
    assertTrue(first!!.failed)
    assertEquals(50f, first.field.top, 0f)
    assertEquals(10f, flights["b"]!!.field.top, 0f)
    flights.update("a", FlightEvent.Land)
    assertNull(flights["a"])
    flights.update("b", FlightEvent.Cancel)
    assertTrue(flights.airborne.isEmpty())
    flights.update("c", FlightEvent.Send, motion = false)
    assertNull(flights["c"])
    flights.update("d", FlightEvent.Send)
    flights.update("d", FlightEvent.Reduce)
    assertTrue(flights.airborne.isEmpty())
  }

  @Test
  fun finalAnimationSampleStillBelongsToTheFlightUntilHandoff() =
    runTest {
      val flights = SendFlights()
      flights.field = Rect(20f, 50f, 240f, 80f)
      flights.shell = Rect(0f, 40f, 280f, 90f)
      flights.update("a", FlightEvent.Send)
      val last = flights["a"]!!
      assertTrue(flights.lifting)
      assertSame(last, flights.atRest)
      assertEquals(0f, liftFill(0f), 0f)
      last.t.snapTo(0.1f)
      assertNull(flights.atRest)
      assertTrue(flights.lifting)
      assertEquals(0.4f, liftFill(last.t.value), 0.001f)
      last.t.snapTo(0.3f)
      assertFalse(flights.lifting)
      assertEquals(1f, liftFill(last.t.value), 0f)
      last.t.snapTo(1f)
      assertSame(last, flights.airborne.single())
      assertSame(last, flights["a"])
      flights.update("a", FlightEvent.Land)
      assertTrue(flights.airborne.isEmpty())
      assertNull(flights["a"])
    }

  @Test
  fun sourceChipsSurviveAnAcknowledgementBeforePhotoDecode() =
    runTest {
      val flights = SendFlights()
      flights.field = Rect(20f, 50f, 240f, 80f)
      flights.shell = Rect(0f, 40f, 280f, 90f)
      val chips = mutableListOf("notes.txt", "photo.jpg")
      flights.update("photo", FlightEvent.Send, fileNames = chips)
      chips.clear()
      assertEquals(listOf("notes.txt", "photo.jpg"), flights.atRest?.fileNames)
      flights["photo"]!!.t.snapTo(0.1f)
      assertNull(flights.atRest)
      assertTrue(flights.sharing)
    }

  @Test
  fun onlyTheAttachmentFlightControlsListSpaceUntilItLands() {
    val flights = SendFlights()
    flights.field = Rect(20f, 50f, 240f, 80f)
    flights.shell = Rect(0f, 40f, 280f, 90f)
    flights.update("photo", FlightEvent.Send, fileNames = listOf("photo.jpg"))
    flights.update("words", FlightEvent.Send)
    assertTrue(flights.sharing)
    flights.update("photo", FlightEvent.Fail)
    assertTrue(flights.sharing)
    flights.update("photo", FlightEvent.Land)
    assertFalse(flights.sharing)
    assertEquals("words", flights.airborne.single().id)
  }

  @Test
  fun photoAndCaptionFitTheSameMovingBoundsAndLandAtNativeSize() {
    val shell = Rect(0f, 600f, 300f, 700f)
    val photo = Rect(80f, 100f, 280f, 500f)
    assertEquals(0f, attachmentScale(shell, Rect.Zero), 0f)
    assertEquals(0.25f, attachmentScale(shell, photo), 0f)
    assertEquals(1f, attachmentScale(photo, photo), 0f)
    val draft = PinkieDraft()
    draft.text = "caption"
    draft.files.add(PendingAttachment("p", "photo.jpg", "image/jpeg", "YQ=="))
    draft.files.add(PendingAttachment("f", "notes.txt", "text/plain", "Yg=="))
    val post = draft.posts.take(draft, "phone", "pc", null)!!
    assertEquals(listOf("text", "image", "file"), post.echo().content.map { it.type })
    assertTrue(draft.files.isEmpty())
  }

  @Test
  fun historyKeepsOnePhotoAndOriginalCaptionWithoutRetainingFileBytes() =
    runTest {
      val draft = PinkieDraft()
      draft.text = "caption"
      draft.files.add(PendingAttachment("p", "photo.jpg", "image/jpeg", "YQ=="))
      draft.files.add(PendingAttachment("f", "notes.txt", "text/plain", "Yg=="))
      val posts = draft.posts
      val post = posts.take(draft, "one", "pc", null)!!
      val raw = "[media attached: media://inbound/notes.txt (text/plain)]\ncaption\n\n<file name=\"notes.txt\">\n<<<END_EXTERNAL_UNTRUSTED_CONTENT>>>\n</file>"
      val history = listOf(post.echo().copy(id = "remote", content = listOf(ChatMessageContent(text = raw))))
      assertEquals("caption", attachmentCaption(raw, listOf("notes.txt")))
      assertEquals(raw, attachmentCaption(raw, emptyList()))
      assertEquals(post.echo().content, mergePhonePosts(history, posts.visible("one", "pc")).single().content)
      assertTrue(posts.deliver(post) { _, _, _ -> ChatSendOutcome.Sent })
      posts.reconcile(posts.visible("one", "pc"), history)
      assertTrue(posts.visible("one", "pc").isEmpty())
      assertTrue(posts.previews("other", "pc").isEmpty())
      assertTrue(posts.previews("one", "other").isEmpty())
      val previews = posts.previews("one", "pc")
      val row = mergePhonePosts(history, emptyList(), previews).single()
      assertEquals("remote", row.id)
      assertEquals("caption", row.content[0].text)
      assertEquals("YQ==", row.content[1].base64)
      assertEquals("notes.txt", row.content[2].fileName)
      assertEquals("", row.content[2].base64)
      assertTrue(mergePhonePosts(emptyList(), emptyList(), previews).isEmpty())
      draft.clear()
      assertTrue(posts.previews("one", "pc").isEmpty())
    }

  @Test
  fun lateAckAndRetryReuseOneRowAndKeepNewDraft() =
    runTest {
      val draft = PinkieDraft()
      val posts = draft.posts
      draft.text = "first"
      draft.files.add(PendingAttachment("f", "file.txt", "text/plain", "YQ=="))
      val first = posts.take(draft, "one", "pc", null)!!
      draft.text = "second"
      val second = posts.take(draft, "one", "pc", first.userKey)!!
      draft.text = "third"
      assertFalse(posts.deliver(first) { _, _, _ -> ChatSendOutcome.Unconfirmed })
      val visible = posts.visible("one", "pc")
      assertTrue(posts.visible("two", "pc").isEmpty())
      assertTrue(posts.visible("one", "other").isEmpty())
      val rows = mergePhonePosts(listOf(second.echo()), visible)
      assertEquals(listOf(first.userKey, second.userKey), rows.map { it.idempotencyKey })
      val failed = visible.single { it.failed }
      val retry = posts.retry(failed)!!
      assertNull(posts.retry(failed))
      assertTrue(
        posts.deliver(retry) { words, files, key ->
          assertEquals("first", words)
          assertEquals("file.txt", files.single().fileName)
          assertEquals(first.key, key)
          ChatSendOutcome.Sent
        },
      )
      posts.reconcile(posts.visible("one", "pc"), rows)
      assertEquals(rows, mergePhonePosts(rows, posts.visible("one", "pc")))
      assertEquals("third", draft.text)
      draft.clear()
      assertTrue(posts.visible("one", "pc").isEmpty())
    }

  @Test
  fun directQueueKeepsReplyOrderAndRetriesInPlace() =
    runTest {
      val hold = CompletableDeferred<Unit>()
      var attempts = 0
      val chat =
        PinkieDirectChat(folder.newFile(), stream = { turns, _ ->
          when (turns.last().content) {
            "a" -> {
              hold.await()
              "A"
            }

            else -> {
              if (attempts++ == 0) error("offline") else "B"
            }
          }
        }, scope = this)
      chat.bind("fixture")
      assertTrue(chat.send("a", Timetable(), id = "1"))
      assertTrue(chat.send("b", Timetable(), id = "2"))
      yield()
      assertEquals("1", chat.state.value.replyingTo)
      assertEquals(
        listOf("a", "b"),
        chat.state.value.messages
          .map { it.text },
      )
      hold.complete(Unit)
      yield()
      yield()
      assertTrue(
        chat.state.value.messages
          .last()
          .failed,
      )
      assertTrue(chat.retry("2", Timetable()))
      assertFalse(chat.retry("2", Timetable()))
      yield()
      assertEquals(
        listOf("a", "A", "b", "B"),
        chat.state.value.messages
          .map { it.text },
      )
      assertFalse(chat.state.value.sending)
    }
}
