package ai.openclaw.app.pinkie

import ai.openclaw.app.gateway.GatewayRequestDefinitiveFailure
import ai.openclaw.app.gateway.GatewayRequestOutcomeUnknown
import ai.openclaw.app.gateway.GatewayRequestRejected
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Renames and deletes conversations on the connected computer. [request] is the same operator RPC [PinkieCards] uses. */
class PinkieChats(
  private val request: suspend (method: String, paramsJson: String, timeoutMs: Long) -> String,
) {
  private companion object {
    const val TIMEOUT_MS = 20_000L
  }

  suspend fun rename(
    key: String,
    name: String,
  ) {
    val params =
      buildJsonObject {
        put("key", key)
        put("label", name.trim())
      }
    try {
      send("sessions.patch", params)
    } catch (err: GatewayRequestRejected) {
      throw PinkieException(if ("already in use" in err.gatewayError.message) "已经有同名的对话了。" else "没有改成，请再试一次。")
    }
  }

  /**
   * A phone may only delete archived chats, so it archives first. Once begun it runs to the end, even
   * when the list is closed: a chat left archived would be gone from the list without being deleted.
   */
  suspend fun delete(
    key: String,
    onDeleted: () -> Unit = {},
  ) {
    withContext(NonCancellable) {
      try {
        archive(key)
        remove(key)
      } catch (err: GatewayRequestRejected) {
        val working = err.gatewayError.message.let { "active run" in it || "still active" in it }
        throw PinkieException(if (working) "它正在干活，停下来再删。" else "没有删掉，请再试一次。")
      }
      onDeleted()
    }
  }

  private suspend fun archive(key: String) {
    try {
      setArchived(key, true)
    } catch (err: GatewayRequestOutcomeUnknown) {
      putBack(key)
      throw err
    }
  }

  private suspend fun remove(key: String) {
    val params =
      buildJsonObject {
        put("key", key)
        put("deleteTranscript", true)
        put("archivedOnly", true)
      }
    try {
      send("sessions.delete", params)
    } catch (err: GatewayRequestDefinitiveFailure) {
      // Without an answer it may well be deleted, and putting it back would make an empty chat of it.
      putBack(key)
      throw err
    }
  }

  private suspend fun putBack(key: String) {
    try {
      setArchived(key, false)
    } catch (_: IllegalStateException) {
      // The first problem is the one to tell the user about.
    }
  }

  private suspend fun setArchived(
    key: String,
    archived: Boolean,
  ) {
    val params =
      buildJsonObject {
        put("key", key)
        put("archived", archived)
      }
    send("sessions.patch", params)
  }

  private suspend fun send(
    method: String,
    params: JsonObject,
  ) {
    request(method, params.toString(), TIMEOUT_MS)
  }
}
