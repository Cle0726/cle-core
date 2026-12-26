package ai.openclaw.app.chat

import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/** Only the last owned run may signal an ending. There is deliberately no replay on navigation. */
internal class ChatRunSignals(
  private val pending: Set<String>,
  private val session: StateFlow<String>,
) {
  data class Ending(
    val session: String,
    val state: String,
  )

  private val events = MutableSharedFlow<Ending>(extraBufferCapacity = 4)
  val endings = events.asSharedFlow()

  fun finish(
    runId: String?,
    state: String,
    stop: String? = null,
  ) {
    if (runId == null) return
    val terminal = if (state == "final" && (stop == "error" || stop == "aborted")) stop else state
    synchronized(pending) {
      if (pending.singleOrNull() == runId) events.tryEmit(Ending(session.value, terminal))
    }
  }
}

internal fun parseAssistantDeltaText(payload: JsonObject): String? {
  val message = payload["message"] as? JsonObject ?: return null
  if ((message["role"] as? JsonPrimitive)?.contentOrNull != "assistant") return null
  val content = message["content"] as? JsonArray ?: return null
  for (item in content) {
    val obj = item as? JsonObject ?: continue
    if ((obj["type"] as? JsonPrimitive)?.contentOrNull != "text") continue
    val text = (obj["text"] as? JsonPrimitive)?.contentOrNull
    if (!text.isNullOrEmpty()) return text
  }
  return null
}
