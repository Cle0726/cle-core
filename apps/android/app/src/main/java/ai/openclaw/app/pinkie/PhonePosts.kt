package ai.openclaw.app.pinkie

import ai.openclaw.app.chat.ChatMessage
import ai.openclaw.app.chat.ChatMessageContent
import ai.openclaw.app.chat.ChatSendOutcome
import ai.openclaw.app.chat.OutgoingAttachment
import ai.openclaw.app.ui.chat.toOutgoingAttachment
import androidx.compose.runtime.mutableStateMapOf
import kotlinx.coroutines.CancellationException
import java.util.UUID

// The transport removes its optimistic echo on rejection. Keep the same row and
// idempotency key until an echo is confirmed, even if the user has typed again.
internal data class PhonePost(
  val session: String,
  val gateway: String?,
  val key: String,
  val words: String,
  val files: List<OutgoingAttachment>,
  val time: Long,
  val after: String?,
  val outcome: ChatSendOutcome? = null,
) {
  val userKey get() = "$key:user"
  val failed get() = outcome != null && outcome != ChatSendOutcome.Sent

  fun echo() =
    ChatMessage(
      id = key,
      role = "user",
      timestampMs = time,
      idempotencyKey = userKey,
      content =
        buildList {
          if (words.isNotEmpty()) add(ChatMessageContent(text = words))
          files.forEach { add(ChatMessageContent(type = it.type, mimeType = it.mimeType, fileName = it.fileName, base64 = it.base64)) }
        },
    )
}

internal class PhonePosts {
  private val pending = mutableStateMapOf<String, PhonePost>()

  // History may replace an image with a path and inline extracted file text.
  // Keep the exact local presentation by message key, never as a second row.
  private val previews = mutableStateMapOf<String, PhonePost>()

  fun clear() {
    pending.clear()
    previews.clear()
  }

  fun previews(
    session: String,
    gateway: String?,
  ) = previews.values.filter { it.session == session && it.gateway == gateway }

  private fun keepPreview(post: PhonePost) {
    if (post.files.isEmpty()) return
    // File chips only need the filename. Bound the retained image data to one
    // full message in total, even after a long session sharing photos.
    val files = post.files.map { if (it.type == "image") it else it.copy(base64 = "") }
    previews[post.userKey] = post.copy(files = files)
    val newest = previews.values.sortedByDescending { it.time }
    var remaining = (MAX_MESSAGE_FILE_BYTES + 2L) / 3L * 4L
    for ((index, item) in newest.withIndex()) {
      remaining -= item.files.sumOf { it.base64.length.toLong() }
      if (index >= 24 || remaining < 0L) previews.remove(item.userKey)
    }
  }

  fun visible(
    session: String,
    gateway: String?,
  ) = pending.values.filter { it.session == session && it.gateway == gateway }.sortedBy { it.time }

  fun take(
    draft: PinkieDraft,
    session: String,
    gateway: String?,
    after: String?,
  ): PhonePost? {
    val words = draft.text.trim()
    val files = draft.files.toList()
    if ((words.isEmpty() && files.isEmpty()) || files.sumOf { it.byteCount().toLong() } > MAX_MESSAGE_FILE_BYTES) return null
    val post = PhonePost(session, gateway, UUID.randomUUID().toString(), words, files.map { it.toOutgoingAttachment() }, System.currentTimeMillis(), after)
    draft.type("")
    draft.files.clear()
    pending[post.userKey] = post
    return post
  }

  /** The same words once more, after their answer broke off. The composer is left as it is. */
  fun again(
    words: String,
    session: String,
    gateway: String?,
    after: String?,
  ): PhonePost? {
    if (words.isBlank()) return null
    val post = PhonePost(session, gateway, UUID.randomUUID().toString(), words, emptyList(), System.currentTimeMillis(), after)
    pending[post.userKey] = post
    return post
  }

  fun retry(post: PhonePost): PhonePost? {
    if (!post.failed || pending[post.userKey] != post) return null
    return post.copy(outcome = null).also { pending[it.userKey] = it }
  }

  suspend fun deliver(
    post: PhonePost,
    send: suspend (String, List<OutgoingAttachment>, String) -> ChatSendOutcome,
  ): Boolean {
    var result = ChatSendOutcome.Unconfirmed
    try {
      result = send(post.words, post.files, post.key)
    } catch (e: CancellationException) {
      throw e
    } catch (_: Exception) {
      // The reply may have been lost. Retrying must use the original key.
    } finally {
      if (pending[post.userKey] === post) pending[post.userKey] = post.copy(outcome = result)
    }
    return result == ChatSendOutcome.Sent
  }

  fun reconcile(
    posts: List<PhonePost>,
    messages: List<ChatMessage>,
  ) {
    val confirmed = messages.mapNotNullTo(hashSetOf()) { it.idempotencyKey }
    for (post in posts) {
      if (post.outcome != null && post.userKey in confirmed && pending[post.userKey] == post) {
        keepPreview(post)
        pending.remove(post.userKey)
      }
    }
  }
}

internal fun mergePhonePosts(
  messages: List<ChatMessage>,
  posts: List<PhonePost>,
  previews: List<PhonePost> = emptyList(),
): List<ChatMessage> {
  if (posts.isEmpty() && previews.isEmpty()) return messages
  val local = (previews + posts.filter { it.files.isNotEmpty() }).associateBy { it.userKey }
  val rows =
    messages.mapTo(mutableListOf()) { message ->
      val preview = local[message.idempotencyKey]
      if (preview != null && message.role == "user") message.copy(content = preview.echo().content) else message
    }
  for (post in posts) {
    if (rows.any { it.idempotencyKey == post.userKey }) continue
    val anchor = rows.indexOfLast { (it.idempotencyKey ?: it.id) == post.after }
    val following = posts.firstOrNull { it.after == post.userKey }
    val next = rows.indexOfFirst { following != null && it.idempotencyKey == following.userKey }
    val index =
      when {
        next >= 0 -> next
        anchor >= 0 -> anchor + 1
        else -> rows.indexOfFirst { (it.timestampMs ?: 0L) > post.time }.takeIf { it >= 0 } ?: rows.size
      }
    rows.add(index, post.echo())
  }
  return rows
}
