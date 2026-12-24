package ai.openclaw.app.pinkie

import android.content.ClipData
import android.content.Intent
import android.net.Uri
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PinkieShareTest {
  @Test
  fun combinesSubjectAndTextWithoutDuplicatingTitle() {
    assertEquals("https://example.com", parseSharedText(null, "  https://example.com  "))
    assertEquals("文章标题\nhttps://example.com", parseSharedText("文章标题", "https://example.com"))
    assertEquals("文章标题：详情", parseSharedText("文章标题", "文章标题：详情"))
    assertEquals("仅标题", parseSharedText("仅标题", "   "))
    assertEquals("", parseSharedText(" ", null))
  }

  @Test
  fun parsesPlainTextShareIntent() {
    val intent =
      Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_SUBJECT, "周报链接")
        putExtra(Intent.EXTRA_TEXT, "https://example.com/report")
      }
    val draft = parseShareIntent(intent)

    requireNotNull(draft)
    assertEquals("周报链接\nhttps://example.com/report", draft.text)
    assertTrue(draft.images.isEmpty())
  }

  @Test
  fun parsesSingleAndMultipleImageShares() {
    val first = Uri.parse("content://media/external/images/1")
    val second = Uri.parse("content://media/external/images/2")
    val single =
      Intent(Intent.ACTION_SEND).apply {
        type = "image/jpeg"
        putExtra(Intent.EXTRA_STREAM, first)
        putExtra(Intent.EXTRA_TEXT, "帮我看这张图")
      }
    val singleDraft = parseShareIntent(single)
    requireNotNull(singleDraft)
    assertEquals("帮我看这张图", singleDraft.text)
    assertEquals(listOf(first), singleDraft.images)

    val multiple =
      Intent(Intent.ACTION_SEND_MULTIPLE).apply {
        type = "image/*"
        putParcelableArrayListExtra(Intent.EXTRA_STREAM, arrayListOf(first, second, first))
      }
    val multiDraft = parseShareIntent(multiple)
    requireNotNull(multiDraft)
    assertEquals("", multiDraft.text)
    assertEquals(listOf(first, second), multiDraft.images)
  }

  @Test
  fun fallsBackToClipDataWhenStreamExtraIsAbsent() {
    val uri = Uri.parse("content://media/external/images/9")
    val intent =
      Intent(Intent.ACTION_SEND).apply {
        type = "image/png"
        clipData = ClipData.newRawUri("photo", uri)
      }
    val draft = parseShareIntent(intent)

    requireNotNull(draft)
    assertEquals(listOf(uri), draft.images)
  }

  @Test
  fun ignoresUnrelatedOrEmptyIntents() {
    assertNull(parseShareIntent(null))
    assertNull(parseShareIntent(Intent(Intent.ACTION_VIEW)))
    assertNull(parseShareIntent(Intent(Intent.ACTION_SEND).apply { type = "text/plain" }))
  }

  @Test
  fun inboxAssignsFreshIdsAndConsumesSafely() {
    val inbox = PinkieShareInbox()
    assertFalse(inbox.accept(Intent(Intent.ACTION_MAIN)))
    assertNull(inbox.pending.value)

    val intent =
      Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_TEXT, "同一条链接")
      }
    assertTrue(inbox.accept(intent))
    val first = requireNotNull(inbox.pending.value)
    assertTrue(inbox.accept(intent))
    val second = requireNotNull(inbox.pending.value)
    assertNotEquals(first.id, second.id)

    inbox.consume(first)
    assertEquals(second, inbox.pending.value)
    inbox.consume(second)
    assertNull(inbox.pending.value)
  }

  @Test
  fun ignoresPrivateFilesAndSharesReplayedFromRecents() {
    val file =
      Intent(Intent.ACTION_SEND).apply {
        type = "image/png"
        putExtra(Intent.EXTRA_STREAM, Uri.parse("file:///data/data/ai.openclaw.app/files/secret.png"))
      }
    assertNull(parseShareIntent(file))
    val replayed =
      Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_TEXT, "old")
        addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
      }
    val inbox = PinkieShareInbox()
    assertFalse(inbox.accept(replayed))
    assertNull(inbox.pending.value)
  }
}
