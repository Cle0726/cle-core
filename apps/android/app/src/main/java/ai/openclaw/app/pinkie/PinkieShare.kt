package ai.openclaw.app.pinkie

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import androidx.core.content.IntentCompat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.concurrent.atomic.AtomicLong

private const val MAX_SHARED_IMAGES = 8

/** Text or pictures sent to Pinkie from another app's Share menu. */
data class PinkieSharedDraft(
  val text: String = "",
  val images: List<Uri> = emptyList(),
  val id: Long = 0L,
)

/** Combines an optional share subject and body without repeating the title. */
fun parseSharedText(
  subject: String?,
  text: String?,
): String {
  val title = subject?.trim().orEmpty()
  val body = text?.trim().orEmpty()
  return when {
    title.isEmpty() -> body
    body.isEmpty() -> title
    body.contains(title) -> body
    else -> "$title\n$body"
  }
}

/** Parses Android SEND / SEND_MULTIPLE intents into a composer draft, or null if unsupported. */
fun parseShareIntent(intent: Intent?): PinkieSharedDraft? {
  val action = intent?.action ?: return null
  if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return null
  val text =
    parseSharedText(
      subject = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString(),
      text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString(),
    )
  val mime = intent.type
  val acceptsImages = mime == null || mime.startsWith("image/") || mime == "*/*"
  val images =
    if (!acceptsImages) {
      emptyList()
    } else {
      val stream =
        if (action == Intent.ACTION_SEND) {
          IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.let(::listOf).orEmpty()
        } else {
          IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
        }
      // A file:// address would be opened with Pinkie's own rights, so only accept addresses the sender may share.
      stream
        .ifEmpty { clipDataUris(intent) }
        .filter { it.scheme == ContentResolver.SCHEME_CONTENT }
        .distinct()
        .take(MAX_SHARED_IMAGES)
    }
  if (text.isEmpty() && images.isEmpty()) return null
  return PinkieSharedDraft(text = text, images = images)
}

private fun clipDataUris(intent: Intent): List<Uri> {
  val clip = intent.clipData ?: return emptyList()
  return buildList {
    for (index in 0 until clip.itemCount) {
      clip.getItemAt(index).uri?.let(::add)
    }
  }
}

/** Holds one incoming share until the chat composer picks it up. */
class PinkieShareInbox {
  private val nextId = AtomicLong(1L)
  private val _pending = MutableStateFlow<PinkieSharedDraft?>(null)
  val pending: StateFlow<PinkieSharedDraft?> = _pending.asStateFlow()

  fun offer(draft: PinkieSharedDraft) {
    _pending.value = draft.copy(id = nextId.getAndIncrement())
  }

  fun accept(intent: Intent?): Boolean {
    // Reopening from Recents delivers the old share again.
    if (intent != null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return false
    val draft = parseShareIntent(intent) ?: return false
    offer(draft)
    return true
  }

  fun consume(draft: PinkieSharedDraft) {
    _pending.compareAndSet(draft, null)
  }
}
