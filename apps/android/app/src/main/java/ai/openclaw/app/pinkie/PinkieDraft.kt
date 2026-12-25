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

/** What the composer holds: the words and pictures not yet with the computer. */
class PinkieDraft {
  var text by mutableStateOf("")
  val files = mutableStateListOf<PendingAttachment>()

  /** Why the last send left its words here. */
  var notice by mutableStateOf<String?>(null)
    private set

  suspend fun send(
    session: String,
    post: suspend (message: String, attachments: List<OutgoingAttachment>, key: String) -> ChatSendOutcome,
  ) {
    val words = text.trim()
    val pictures = files.toList()
    if (words.isEmpty() && pictures.isEmpty()) return
    text = ""
    files.clear()
    val outcome = post(words, pictures.map { it.toOutgoingAttachment() }, UUID.randomUUID().toString())
    // Refused: give the text back unless something new was typed meanwhile.
    if (outcome != ChatSendOutcome.Sent) {
      if (text.isEmpty()) text = words
      if (files.isEmpty()) files.addAll(pictures)
    }
  }

  /** The conversation as the computer has it now. */
  fun confirm(messages: List<ChatMessage>) = Unit

  fun clear() {
    text = ""
    files.clear()
    notice = null
  }
}
