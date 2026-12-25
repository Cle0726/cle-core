package ai.openclaw.app.pinkie

import ai.openclaw.app.chat.ChatMessage
import ai.openclaw.app.chat.ChatSendOutcome
import ai.openclaw.app.chat.OutgoingAttachment
import ai.openclaw.app.ui.chat.PendingAttachment
import ai.openclaw.app.ui.chat.toOutgoingAttachment
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.util.UUID

private const val NOT_CONNECTED = "没发出去，连上电脑后再发。"
private const val REFUSED = "没发出去，请重试。"

/** What the composer holds: the words and pictures the computer does not have yet. */
class PinkieDraft {
  var text by mutableStateOf("")
  val files = mutableStateListOf<PendingAttachment>()

  /** Why the last send left its words here. */
  var notice by mutableStateOf<String?>(null)
    private set

  /** A send is waiting for the computer's answer. */
  var sending by mutableStateOf(false)
    private set

  /** Which picked file is not here, and why. */
  var refusal by mutableStateOf<String?>(null)
    private set

  // The last send that got no answer: it may have arrived.
  private var held: Held? = null

  private class Held(
    val key: String,
    val session: String,
    val words: String,
    val files: List<PendingAttachment>,
  )

  /** The user changed the words. */
  fun type(words: String) {
    text = words
  }

  /** Takes in what was picked or shared. */
  internal fun add(picked: List<PickedFile>) {
    picked.filterIsInstance<PickedFile.Ready>().forEach { files.add(it.file) }
  }

  suspend fun send(
    session: String,
    post: suspend (message: String, attachments: List<OutgoingAttachment>, key: String) -> ChatSendOutcome,
  ) {
    val words = text.trim()
    val pictures = files.toList()
    if (sending || (words.isEmpty() && pictures.isEmpty())) return
    // Unchanged since it got no answer: the same message, under the same key, so it cannot post twice.
    val again = held?.takeIf { it.session == session && it.words == words && it.files == pictures }
    val key = again?.key ?: UUID.randomUUID().toString()
    sending = true
    held = null
    notice = null
    text = ""
    files.clear()
    var outcome = ChatSendOutcome.Unconfirmed
    try {
      outcome = post(words, pictures.map { it.toOutgoingAttachment() }, key)
    } finally {
      sending = false
      if (outcome != ChatSendOutcome.Sent) {
        // Back into the composer, ahead of anything typed while it waited.
        text = listOf(words, text).filter { it.isNotEmpty() }.joinToString("\n")
        files.addAll(0, pictures)
        held =
          when (outcome) {
            ChatSendOutcome.Unconfirmed -> Held(key, session, words, pictures)
            // Nothing left the phone this time; an earlier try may still have arrived.
            ChatSendOutcome.Offline -> again
            else -> null
          }
        notice = if (outcome == ChatSendOutcome.Refused) REFUSED else NOT_CONNECTED
      }
    }
  }

  /** The conversation as the computer has it now. A message found there did arrive, so it leaves the composer. */
  fun confirm(messages: List<ChatMessage>) {
    val sent = held ?: return
    if (messages.none { it.role.equals("user", ignoreCase = true) && it.idempotencyKey == "${sent.key}:user" }) return
    held = null
    notice = null
    text =
      when {
        sent.words.isEmpty() -> text
        text == sent.words -> ""
        text.startsWith(sent.words + "\n") -> text.removePrefix(sent.words + "\n")
        // Changed by hand since: it is the user's to keep.
        else -> return
      }
    files.removeAll(sent.files.toSet())
  }

  fun clear() {
    text = ""
    files.clear()
    notice = null
    held = null
  }
}
