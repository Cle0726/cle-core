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
private const val FILE_REFUSED = "没发出去，去掉文件再试。"
private const val TOO_MUCH = "一次最多发 10 MB，请去掉一个文件。"

/** What the composer holds: the words and files the computer does not have yet. */
class PinkieDraft {
  internal val posts = PhonePosts()
  var text by mutableStateOf("")
  val files = mutableStateListOf<PendingAttachment>()

  /** Why the last send left its words here. */
  var notice by mutableStateOf<String?>(null)
    private set

  /** A send is waiting for the computer's answer. */
  var sending by mutableStateOf(false)
    private set

  /** Which picked file is not here, and why. Goes with the next change to the composer. */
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
    refusal = null
  }

  fun remove(file: PendingAttachment) {
    files.remove(file)
    refusal = null
  }

  /** Takes in what was picked or shared, as far as one message can carry it. */
  internal fun add(picked: List<PickedFile>) {
    val refused = mutableListOf<PickedFile.Refused>()
    for (one in picked) {
      when (one) {
        is PickedFile.Refused -> refused += one
        is PickedFile.Ready ->
          if (weight() + one.file.byteCount() > MAX_MESSAGE_FILE_BYTES) {
            refused += PickedFile.Refused(one.file.fileName, FileProblem.TooBig)
          } else {
            files.add(one.file)
          }
      }
    }
    refusal = refusalLine(refused)
  }

  private fun weight(): Long = files.sumOf { it.byteCount().toLong() }

  suspend fun send(
    session: String,
    post: suspend (message: String, attachments: List<OutgoingAttachment>, key: String) -> ChatSendOutcome,
  ) {
    val words = text.trim()
    val carried = files.toList()
    if (sending || (words.isEmpty() && carried.isEmpty())) return
    // Files picked while a failing send waited end up next to those it gave back.
    if (weight() > MAX_MESSAGE_FILE_BYTES) {
      refusal = TOO_MUCH
      return
    }
    // Unchanged since it got no answer: the same message, under the same key, so it cannot post twice.
    val again = held?.takeIf { it.session == session && it.words == words && it.files == carried }
    val key = again?.key ?: UUID.randomUUID().toString()
    sending = true
    held = null
    notice = null
    refusal = null
    text = ""
    files.clear()
    var outcome = ChatSendOutcome.Unconfirmed
    try {
      outcome = post(words, carried.map { it.toOutgoingAttachment() }, key)
    } finally {
      sending = false
      if (outcome != ChatSendOutcome.Sent) {
        // Back into the composer, ahead of anything typed while it waited.
        text = listOf(words, text).filter { it.isNotEmpty() }.joinToString("\n")
        files.addAll(0, carried)
        held =
          when (outcome) {
            ChatSendOutcome.Unconfirmed -> Held(key, session, words, carried)
            // Nothing left the phone this time; an earlier try may still have arrived.
            ChatSendOutcome.Offline -> again
            else -> null
          }
        notice =
          when {
            outcome != ChatSendOutcome.Refused -> NOT_CONNECTED
            // The computer may take less than usual, e.g. 5 MB a file when it works in a sandbox.
            carried.any { !it.mimeType.startsWith("image/") } -> FILE_REFUSED
            else -> REFUSED
          }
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
    posts.clear()
    text = ""
    files.clear()
    notice = null
    refusal = null
    held = null
  }
}
