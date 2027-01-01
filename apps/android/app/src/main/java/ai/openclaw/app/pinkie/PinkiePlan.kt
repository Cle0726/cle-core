package ai.openclaw.app.pinkie

import ai.openclaw.app.chat.ChatPendingToolCall
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put

@Serializable
data class PinkiePlanItem(
  val id: String = "",
  val text: String = "",
  val status: String = "pending",
) {
  companion object {
    fun normalizeStatus(raw: String?): String =
      when (raw?.trim()) {
        "completed" -> "completed"
        "in_progress" -> "in_progress"
        else -> "pending"
      }
  }
}

@Serializable
data class PinkiePlan(
  val title: String = DEFAULT_TITLE,
  val explanation: String = "",
  val items: List<PinkiePlanItem> = emptyList(),
  val sessionKey: String? = null,
  val runId: String? = null,
  val updatedAt: Long? = null,
) {
  val doneCount: Int get() = items.count { it.status == "completed" }
  val totalCount: Int get() = items.size
  val isFinished: Boolean get() = items.isNotEmpty() && doneCount == totalCount
  val progressFraction: Float get() = if (totalCount > 0) doneCount.toFloat() / totalCount.toFloat() else 0f

  val headline: String
    get() {
      val cleanTitle = title.trim()
      val named = cleanTitle.takeIf { it.isNotEmpty() && it != DEFAULT_TITLE }.orEmpty()
      return if (isFinished) {
        if (named.isEmpty()) "${totalCount} 项都完成了" else "$named · ${totalCount} 项都完成了"
      } else {
        if (named.isEmpty()) "这次要做的 ${totalCount} 件事" else named
      }
    }

  companion object {
    const val DEFAULT_TITLE = "工作计划"

    fun normalized(raw: PinkiePlan?): PinkiePlan? {
      if (raw == null) return null
      val items =
        raw.items.mapIndexedNotNull { index, item ->
          val text = item.text.trim()
          if (text.isEmpty()) return@mapIndexedNotNull null
          PinkiePlanItem(
            id = item.id.trim().ifEmpty { "${index + 1}" },
            text = text,
            status = PinkiePlanItem.normalizeStatus(item.status),
          )
        }
      if (items.isEmpty()) return null
      return PinkiePlan(
        title = raw.title.trim().ifEmpty { DEFAULT_TITLE },
        explanation = raw.explanation.trim(),
        items = items,
        sessionKey = raw.sessionKey,
        runId = raw.runId,
        updatedAt = raw.updatedAt,
      )
    }

    /** Projects live `plan_update` tool arguments directly before `pinkie.plan.get` completes. */
    fun fromToolArgs(
      args: JsonObject?,
      sessionKey: String,
    ): PinkiePlan? {
      if (args == null) return null
      val array = args["items"] as? JsonArray ?: return null
      val items =
        array.mapIndexedNotNull { index, element ->
          val obj = element as? JsonObject ?: return@mapIndexedNotNull null
          val text = (obj["text"] as? JsonPrimitive)?.contentOrNull?.trim().orEmpty()
          if (text.isEmpty()) return@mapIndexedNotNull null
          val id = (obj["id"] as? JsonPrimitive)?.contentOrNull?.trim().orEmpty().ifEmpty { "${index + 1}" }
          val status = PinkiePlanItem.normalizeStatus((obj["status"] as? JsonPrimitive)?.contentOrNull)
          PinkiePlanItem(id = id, text = text, status = status)
        }
      if (items.isEmpty()) return null
      val title = (args["title"] as? JsonPrimitive)?.contentOrNull?.trim().orEmpty().ifEmpty { DEFAULT_TITLE }
      val explanation = (args["explanation"] as? JsonPrimitive)?.contentOrNull?.trim().orEmpty()
      return PinkiePlan(title = title, explanation = explanation, items = items, sessionKey = sessionKey)
    }
  }
}

/** Tracks the active conversation's work plan (`pinkie.plan.get` + live `plan_update` tool calls). */
class PinkiePlanStore(
  private val request: suspend (method: String, paramsJson: String, timeoutMs: Long) -> String,
) {
  private companion object {
    const val TIMEOUT_MS = 12_000L
  }

  @Serializable
  private data class PlanReply(
    val plan: PinkiePlan? = null,
  )

  private val json =
    Json {
      ignoreUnknownKeys = true
      coerceInputValues = true
    }

  private val _plan = MutableStateFlow<PinkiePlan?>(null)
  val plan: StateFlow<PinkiePlan?> = _plan.asStateFlow()

  @Volatile private var currentSession = ""
  @Volatile private var supported = true
  @Volatile private var epoch = 0L

  fun canonicalSessionKey(key: String): String {
    val trimmed = key.trim()
    return if (trimmed == "main") "agent:main:main" else trimmed
  }

  @Synchronized
  fun select(sessionKey: String) {
    val canonical = canonicalSessionKey(sessionKey)
    if (canonical == currentSession) return
    epoch++
    currentSession = canonical
    _plan.value = null
  }

  @Synchronized
  fun clear() {
    epoch++
    currentSession = ""
    supported = true
    _plan.value = null
  }

  fun applyLiveToolCalls(
    calls: List<ChatPendingToolCall>,
    sessionKey: String,
  ) {
    val canonical = canonicalSessionKey(sessionKey)
    if (canonical.isEmpty()) return
    if (canonical != currentSession) select(canonical)
    val latest = calls.lastOrNull { it.name == "plan_update" } ?: return
    val parsed = PinkiePlan.fromToolArgs(latest.args, canonical) ?: return
    if (_plan.value != parsed) _plan.value = parsed
  }

  suspend fun refresh(sessionKey: String) {
    val canonical = canonicalSessionKey(sessionKey)
    if (canonical.isEmpty()) return
    if (canonical != currentSession) select(canonical)
    if (!supported) return
    val askedEpoch = epoch
    try {
      val params = buildJsonObject { put("sessionKey", canonical) }.toString()
      val payload = request("pinkie.plan.get", params, TIMEOUT_MS).ifBlank { "{}" }
      val decoded = PinkiePlan.normalized(json.decodeFromString<PlanReply>(payload).plan)
      synchronized(this) {
        if (epoch != askedEpoch || currentSession != canonical) return
        if (_plan.value != decoded) _plan.value = decoded
      }
    } catch (e: CancellationException) {
      throw e
    } catch (e: Throwable) {
      if (e.message?.contains("unknown method", ignoreCase = true) == true) {
        synchronized(this) {
          if (epoch == askedEpoch) {
            supported = false
            _plan.value = null
          }
        }
      }
    }
  }
}
