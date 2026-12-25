package ai.openclaw.app.pinkie

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Renames and deletes conversations on the connected computer. [request] is the same operator RPC [PinkieCards] uses. */
class PinkieChats(
  private val request: suspend (method: String, paramsJson: String, timeoutMs: Long) -> String,
) {
  private companion object {
    const val TIMEOUT_MS = 20_000L
  }

  @Suppress("UNUSED_PARAMETER")
  suspend fun rename(
    key: String,
    name: String,
  ) = Unit

  suspend fun delete(
    key: String,
    onDeleted: () -> Unit = {},
  ) {
    val params =
      buildJsonObject {
        put("key", key)
        put("deleteTranscript", true)
        put("archivedOnly", true)
      }
    request("sessions.delete", params.toString(), TIMEOUT_MS)
    onDeleted()
  }
}
