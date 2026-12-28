package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.chat.ChatMessage
import ai.openclaw.app.chat.ChatMessageContent
import ai.openclaw.app.pinkie.PhonePost
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.delay

// A completed run and its history arrive separately. Removing Thinking between
// the two moves a bottom-anchored list down a whole row, then straight back up.
internal fun waitingOwner(
  tail: ChatMessage?,
  sending: Boolean,
  failed: Boolean,
  previous: String?,
): String? {
  if (tail == null || tail.role != "user" || failed) return null
  val id = tail.idempotencyKey ?: tail.id
  return id.takeIf { sending || it == previous }
}

@Composable
internal fun rememberWaiting(
  conversation: SendFlights,
  tail: ChatMessage?,
  posts: List<PhonePost>,
  running: Int,
): Boolean {
  var previous by remember(conversation) { mutableStateOf<String?>(null) }
  val post = posts.firstOrNull { it.userKey == tail?.idempotencyKey }
  val sending = running > 0 || (post != null && post.outcome == null)
  val owner = waitingOwner(tail, sending, post?.failed == true, previous)
  LaunchedEffect(owner, sending) {
    previous = owner
    if (owner != null && !sending) {
      // Bound the reservation on stop or when no history is coming.
      delay(1500)
      previous = null
    }
  }
  return owner != null
}

// A cold history read has no local preview. Strip only gateway envelopes on
// actual attachments, leaving quoted examples and ordinary messages alone.
internal fun attachmentCaption(
  text: String,
  files: List<String>,
): String {
  if (files.isEmpty() || !text.startsWith("[media attached: media://inbound/")) return text
  val body = text.substringAfter("]\n", text)
  val suffix = body.lastIndexOf("\n\n<file name=\"")
  if (suffix < 0 || !body.endsWith("</file>") || !body.contains("<<<END_EXTERNAL_UNTRUSTED_CONTENT")) return body
  return body.substringBefore("\n\n<file name=\"").trimEnd()
}

// The transport has one live text slot. Starting another run clears it before
// history catches up. Keep already displayed words with their original prompt.
// This is display state only, never added to history, a request or a retry.
internal data class VisibleReply(
  val prompt: String,
  val text: String,
)

internal data class ReplyRows(
  val messages: List<ChatMessage>,
  val stream: String?,
  val retained: VisibleReply?,
)

internal fun replyRows(
  rows: List<ChatMessage>,
  stream: String?,
  last: VisibleReply?,
): ReplyRows {
  val live = stream?.trim()?.takeIf { it.isNotEmpty() }
  val tail = rows.lastOrNull()?.takeIf { it.role == "user" }
  val current = if (tail != null && live != null) VisibleReply(tail.idempotencyKey ?: tail.id, live) else null
  if (last == null) return ReplyRows(rows, live, current)
  val owner = rows.indexOfLast { it.role == "user" && (it.idempotencyKey ?: it.id) == last.prompt }
  if (owner < 0 || rows.getOrNull(owner + 1)?.role == "assistant") return ReplyRows(rows, live, current)
  if (owner == rows.lastIndex) return ReplyRows(rows, live ?: last.text, current ?: last)

  val continuation = live != null && live.startsWith(last.text)
  val kept = if (continuation) last.copy(text = live.orEmpty()) else last
  val displayed =
    ChatMessage(
      id = "partial:${last.prompt}",
      role = "assistant",
      content = listOf(ChatMessageContent(text = kept.text)),
      timestampMs = rows[owner].timestampMs,
    )
  val visible = rows.toMutableList().apply { add(owner + 1, displayed) }
  return ReplyRows(visible, live.takeUnless { continuation }, kept)
}

@Composable
internal fun rememberReplyRows(
  conversation: SendFlights,
  rows: List<ChatMessage>,
  stream: String?,
  running: Int,
): ReplyRows {
  var last by remember(conversation) { mutableStateOf<VisibleReply?>(null) }
  val result = remember(rows, stream, last) { replyRows(rows, stream, last) }
  LaunchedEffect(conversation, result.retained, running, stream) {
    last = result.retained
    if (running == 0 && stream.isNullOrBlank() && last != null) {
      // A terminal event triggers an asynchronous history read. Bound the gap on abort.
      delay(1500)
      last = null
    }
  }
  return result
}
