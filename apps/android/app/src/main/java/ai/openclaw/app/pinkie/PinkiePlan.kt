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

internal const val DEFAULT_PLAN_TITLE = "工作计划"
private const val PLAN_TIMEOUT_MS = 12_000L

internal fun normalizePlanStatus(raw: String?): String =
  when (raw?.trim()) {
    "completed" -> "completed"
    "in_progress" -> "in_progress"
    else -> "pending"
  }

@Serializable
data class PinkieWorkPlanItem(
  val id: String = "",
  val text: String = "",
  val status: String = "pending",
)

@Serializable
data class PinkieWorkPlan(
  val title: String = DEFAULT_PLAN_TITLE,
  val explanation: String = "",
  val items: List<PinkieWorkPlanItem> = emptyList(),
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
      val named = cleanTitle.takeIf { it.isNotEmpty() && it != DEFAULT_PLAN_TITLE }.orEmpty()
      return if (isFinished) {
        if (named.isEmpty()) "$totalCount 项都完成了" else "$named · $totalCount 项都完成了"
      } else {
        if (named.isEmpty()) "这次要做的 $totalCount 件事" else named
      }
    }
}

@Serializable
private data class PlanReply(
  val plan: PinkieWorkPlan? = null,
)

internal fun normalizePlan(raw: PinkieWorkPlan?): PinkieWorkPlan? {
  if (raw == null) return null
  val items =
    raw.items.mapIndexedNotNull { index, item ->
      val text = item.text.trim()
      if (text.isEmpty()) return@mapIndexedNotNull null
      PinkieWorkPlanItem(
        id = item.id.trim().ifEmpty { "${index + 1}" },
        text = text,
        status = normalizePlanStatus(item.status),
      )
    }
  if (items.isEmpty()) return null
  return PinkieWorkPlan(
    title = raw.title.trim().ifEmpty { DEFAULT_PLAN_TITLE },
    explanation = raw.explanation.trim(),
    items = items,
    sessionKey = raw.sessionKey,
    runId = raw.runId,
    updatedAt = raw.updatedAt,
  )
}

/** Projects live `plan_update` tool arguments directly before `pinkie.plan.get` completes. */
internal fun planFromToolArgs(
  args: JsonObject?,
  sessionKey: String,
): PinkieWorkPlan? {
  if (args == null) return null
  val array = args["items"] as? JsonArray ?: return null
  val items =
    array.mapIndexedNotNull { index, element ->
      val obj = element as? JsonObject ?: return@mapIndexedNotNull null
      val text =
        (obj["text"] as? JsonPrimitive)
          ?.contentOrNull
          ?.trim()
          .orEmpty()
      if (text.isEmpty()) return@mapIndexedNotNull null
      val rawId =
        (obj["id"] as? JsonPrimitive)
          ?.contentOrNull
          ?.trim()
          .orEmpty()
      val id = rawId.ifEmpty { "${index + 1}" }
      val status = normalizePlanStatus((obj["status"] as? JsonPrimitive)?.contentOrNull)
      PinkieWorkPlanItem(id = id, text = text, status = status)
    }
  if (items.isEmpty()) return null
  val rawTitle =
    (args["title"] as? JsonPrimitive)
      ?.contentOrNull
      ?.trim()
      .orEmpty()
  val title = rawTitle.ifEmpty { DEFAULT_PLAN_TITLE }
  val explanation =
    (args["explanation"] as? JsonPrimitive)
      ?.contentOrNull
      ?.trim()
      .orEmpty()
  return PinkieWorkPlan(title = title, explanation = explanation, items = items, sessionKey = sessionKey)
}

/** Tracks the active conversation's work plan (`pinkie.plan.get` + live `plan_update` tool calls). */
class PinkieWorkPlanStore(
  private val request: suspend (method: String, paramsJson: String, timeoutMs: Long) -> String,
) {
  private val json =
    Json {
      ignoreUnknownKeys = true
      coerceInputValues = true
    }

  private val _plan = MutableStateFlow<PinkieWorkPlan?>(null)
  val plan: StateFlow<PinkieWorkPlan?> = _plan.asStateFlow()

  @Volatile
  private var currentSession = ""

  @Volatile
  private var supported = true

  @Volatile
  private var epoch = 0L

  // The gateway persists one plan per room, not per request. A new task can have no plan.
  private data class Dispatch(
    val id: String,
    val startedAt: Long,
    val previous: PinkieWorkPlan?,
  )

  private var dispatch: Dispatch? = null

  @Synchronized
  fun beginDirectTask(
    sessionKey: String,
    id: String,
    startedAt: Long,
  ) {
    select(sessionKey)
    epoch++
    dispatch = Dispatch(id, startedAt, _plan.value)
  }

  @Synchronized
  fun directPlan(
    plan: PinkieWorkPlan?,
    taskKey: String?,
    settledAt: Long? = null,
  ): PinkieWorkPlan? {
    val task = dispatch ?: return null
    if (taskKey?.substringBefore(':') != task.id || plan == null || plan == task.previous || plan != _plan.value) return null
    if (plan.sessionKey != null && canonicalSessionKey(plan.sessionKey) != currentSession) return null
    if (plan.runId == task.id) return plan
    val stamp = plan.updatedAt ?: return null
    return plan.takeIf { stamp >= task.startedAt && (settledAt == null || stamp <= settledAt) }
  }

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
    dispatch = null
    _plan.value = null
  }

  @Synchronized
  fun clear() {
    epoch++
    currentSession = ""
    dispatch = null
    supported = true
    _plan.value = null
  }

  @Synchronized
  fun applyLiveToolCalls(
    calls: List<ChatPendingToolCall>,
    sessionKey: String,
  ) {
    val canonical = canonicalSessionKey(sessionKey)
    if (canonical.isEmpty()) return
    if (canonical != currentSession) select(canonical)
    val latest = calls.lastOrNull { it.name == "plan_update" } ?: return
    val parsed = planFromToolArgs(latest.args, canonical)?.copy(updatedAt = latest.startedAtMs) ?: return
    epoch++ // An older in-flight snapshot must not rewind this live update.
    if (_plan.value != parsed) _plan.value = parsed
  }

  suspend fun refresh(sessionKey: String) {
    val canonical = canonicalSessionKey(sessionKey)
    if (canonical.isEmpty()) return
    val askedEpoch =
      synchronized(this) {
        if (canonical != currentSession) select(canonical)
        if (!supported) return
        ++epoch
      }
    try {
      val params = buildJsonObject { put("sessionKey", canonical) }.toString()
      val payload = request("pinkie.plan.get", params, PLAN_TIMEOUT_MS).ifBlank { "{}" }
      val decoded = normalizePlan(json.decodeFromString<PlanReply>(payload).plan)
      synchronized(this) {
        if (epoch != askedEpoch || currentSession != canonical) return
        if (decoded?.sessionKey != null && canonicalSessionKey(decoded.sessionKey) != canonical) return
        if (decoded?.updatedAt != null && decoded.updatedAt < (_plan.value?.updatedAt ?: 0)) return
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
