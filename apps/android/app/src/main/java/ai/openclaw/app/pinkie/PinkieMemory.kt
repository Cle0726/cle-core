package ai.openclaw.app.pinkie

import ai.openclaw.app.gateway.GatewayRequestRejected
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** One isolated memory record kept on the connected computer solely for the phone. */
@Serializable
data class PhoneMemoryRecord(
  val id: String,
  val kind: String = "fact",
  val text: String = "",
  val tags: List<String> = emptyList(),
  val pinned: Boolean = false,
  val updatedAt: Long = 0,
  val createdAt: Long = 0,
)

/** One built-in or computer-saved reusable computer operation playbook. */
@Serializable
data class PhonePlaybook(
  val id: String,
  val kind: String = "builtin",
  val title: String = "",
  val subtitle: String = "",
  val icon: String = "bolt",
  val draft: String = "",
  val vars: List<String> = emptyList(),
  val runs: Int = 0,
)

@Serializable
data class UsageHistory(
  val turns: Int = 0,
  val calls: Int = 0,
  val errors: Int = 0,
  val computerTurns: Int = 0,
  val computerCalls: Int = 0,
)

@Serializable
data class TaskPart(
  val phase: String = "",
  val totalTokens: Long? = null,
  val knownTokens: Long? = null,
)

@Serializable
data class TaskUsage(
  val complete: Boolean = false,
  val totalTokens: Long? = null,
  val knownTokens: Long? = null,
  val missing: Int? = null,
  val parts: List<TaskPart> = emptyList(),
)

internal fun TaskUsage.caption(): String =
  when {
    complete && totalTokens != null -> "$totalTokens tokens"
    knownTokens != null -> "已记录 $knownTokens tokens（部分统计）"
    missing == 0 -> "暂无记录"
    else -> "用量待补齐"
  }

internal fun TaskPart.caption(): String {
  val title =
    when (phase) {
      "phone" -> "手机处理"
      "consult" -> "专业咨询"
      "project" -> "电脑执行"
      "retry" -> "重试"
      "summary" -> "整理结果"
      else -> "其他步骤"
    }
  val amount = totalTokens?.let { "$it tokens" } ?: knownTokens?.let { "已记录 $it tokens（部分统计）" } ?: "用量待补齐"
  return "$title · $amount"
}

@Serializable
data class PhoneUsage(
  val calls: Int = 0,
  val peak60s: Int = 0,
  val errors: Int = 0,
  val unfinished: Int = 0,
  val tools: Int = 0,
  val computer: Int = 0,
  val reads: Int = 0,
  val repeats: Int = 0,
  val commands: Int = 0,
  val batchSteps: Int = 0,
  val batches: Int = 0,
  val unconfirmed: Int = 0,
  val toolErrors: Int = 0,
  val inputTokens: Long? = null,
  val outputTokens: Long? = null,
  val cachedTokens: Long? = null,
  val totalTokens: Long? = null,
  val tokenSource: String? = null,
  val recent: UsageHistory? = null,
  val taskUsage: TaskUsage? = null,
  val today: TaskUsage? = null,
  val last7Days: TaskUsage? = null,
)

/** Formats reported token counts without ever inventing zeros for unreported fields. */
internal fun formatTokenUsage(usage: PhoneUsage): String? {
  val details =
    listOfNotNull(
      usage.inputTokens?.let { "输入 $it" },
      usage.outputTokens?.let { "输出 $it" },
      usage.cachedTokens?.takeIf { it > 0 }?.let { "缓存 $it" },
    )
  val total = usage.totalTokens
  if (total != null) {
    return if (details.isEmpty()) {
      "模型报告用量 · $total tokens"
    } else {
      "模型报告用量 · $total tokens（${details.joinToString(" · ")}）"
    }
  }
  if (details.isEmpty()) return null
  return "模型报告用量 · ${details.joinToString(" · ")}"
}

@Serializable
data class DesktopProfile(
  val displayName: String,
  val avatar: String = "",
  val style: String = "auto",
  val revision: String = "",
  val latestUsage: PhoneUsage? = null,
  val callName: String = "",
  val bio: String = "",
  val accent: String = "rose",
  val updatedAt: Long? = null,
)

enum class MemoryLoadState { IDLE, LOADING, READY, UNSUPPORTED, FAILED }

/**
 * Manages the phone's own isolated memory store and saved playbooks on the connected computer.
 * Switching computers invalidates in-flight responses so data never crosses hosts.
 */
class PinkieMemory(
  private val request: suspend (method: String, paramsJson: String, timeoutMs: Long) -> String,
) {
  private companion object {
    const val LITE_MAIN = "agent:phone:pinkie-phone"
    const val TIMEOUT_MS = 20_000L
    const val CLEAR_CONFIRM = "CLEAR_PHONE_MEMORY"
  }

  @Serializable
  private data class ListedMemory(
    val records: List<PhoneMemoryRecord> = emptyList(),
    val count: Int = 0,
  )

  @Serializable
  private data class SavedMemory(
    val record: PhoneMemoryRecord,
  )

  @Serializable
  private data class ListedPlaybooks(
    val playbooks: List<PhonePlaybook> = emptyList(),
  )

  private val json =
    Json {
      ignoreUnknownKeys = true
      coerceInputValues = true
    }
  private var epoch = 0L
  private var hostGeneration = 0L
  private val _profile = MutableStateFlow<DesktopProfile?>(null)
  val profile: StateFlow<DesktopProfile?> = _profile.asStateFlow()
  private var profileEpoch = 0L

  suspend fun syncProfile(change: DesktopProfile? = null) {
    val ticket =
      synchronized(this) {
        if (change != null && _profile.value?.revision != change.revision) throw PinkieException("资料已变更，请重新读取")
        ++profileEpoch
      }
    val result =
      if (change == null) {
        call("pinkie.official.profile", "{}")
      } else {
        call("pinkie.official.profile.save", json.encodeToString(DesktopProfile.serializer(), change.copy(latestUsage = null)))
      }
    val value = json.decodeFromString<DesktopProfile>(result)
    synchronized(this) {
      if (ticket != profileEpoch) throw CancellationException("Profile changed")
      _profile.value = value
    }
  }

  /**
   * Cloud-backed account profile sync that works even when no computer is connected, while keeping
   * a connected computer (and its usage telemetry) in sync best-effort.
   */
  suspend fun syncCloudProfile(
    change: DesktopProfile? = null,
    connected: Boolean,
    fetchCloud: suspend () -> DesktopProfile,
    saveCloud: suspend (DesktopProfile) -> DesktopProfile,
  ) {
    val (ticket, previousUsage) =
      synchronized(this) {
        val current = _profile.value
        if (change != null && current != null && current.revision.isNotBlank() && current.revision != change.revision) {
          throw PinkieException("资料已在其他设备上更新，请刷新后再保存。")
        }
        (++profileEpoch) to (if (connected) current?.latestUsage else null)
      }
    val value =
      if (change != null) {
        val saved = saveCloud(change.copy(latestUsage = null))
        if (connected) {
          val push =
            buildJsonObject {
              put("displayName", saved.displayName)
              put("callName", saved.callName)
              put("bio", saved.bio)
              put("avatar", saved.avatar)
              put("accent", saved.accent)
              put("style", saved.style)
              put("revision", saved.revision)
              put("force", true)
            }.toString()
          runCatching { call("pinkie.official.profile.save", push) }
        }
        saved.copy(latestUsage = previousUsage)
      } else {
        val cloud = runCatching { fetchCloud() }
        val desktop =
          if (connected) {
            runCatching { json.decodeFromString<DesktopProfile>(call("pinkie.official.profile", "{}")) }.getOrNull()
          } else {
            null
          }
        val cloudProfile = cloud.getOrNull()
        when {
          cloudProfile != null && desktop != null -> {
            val base = if ((desktop.updatedAt ?: 0L) > (cloudProfile.updatedAt ?: 0L)) desktop else cloudProfile
            base.copy(latestUsage = desktop.latestUsage)
          }
          cloudProfile != null -> cloudProfile
          desktop != null -> desktop
          else -> throw cloud.exceptionOrNull() ?: PinkieException("没读到资料")
        }
      }
    synchronized(this) {
      if (ticket != profileEpoch) throw CancellationException("Profile changed")
      _profile.value = value
    }
  }

  private val _routing = MutableStateFlow(MemoryLoadState.IDLE)
  val routing: StateFlow<MemoryLoadState> = _routing.asStateFlow()

  // Consult only when starting a chat. Never rewrite an existing key or a draft.
  private var liteReady = false

  @Synchronized
  fun newPhoneMain(fallback: String): String = if (liteReady && _routing.value == MemoryLoadState.READY) LITE_MAIN else fallback

  @Serializable
  private data class Summary(
    val routing: String = "",
    val liteSession: String? = null,
  )

  suspend fun checkRouting() {
    val host =
      synchronized(this) {
        liteReady = false
        _routing.value = MemoryLoadState.LOADING
        ++hostGeneration
      }
    var lite = false
    val result =
      try {
        val params = buildJsonObject { put("summaryOnly", true) }.toString()
        val reply = json.decodeFromString<Summary>(call("pinkie.phone.memory.list", params))
        lite = reply.liteSession == LITE_MAIN
        if (reply.routing == "pinkie-phone") MemoryLoadState.READY else MemoryLoadState.UNSUPPORTED
      } catch (e: CancellationException) {
        synchronized(this) {
          if (host == hostGeneration) _routing.value = MemoryLoadState.FAILED
        }
        throw e
      } catch (e: Exception) {
        if (isUnsupported(e.message)) MemoryLoadState.UNSUPPORTED else MemoryLoadState.FAILED
      }
    synchronized(this) {
      if (host == hostGeneration) {
        liteReady = lite && result == MemoryLoadState.READY
        _routing.value = result
      }
    }
  }

  private val _records = MutableStateFlow<List<PhoneMemoryRecord>>(emptyList())
  val records: StateFlow<List<PhoneMemoryRecord>> = _records.asStateFlow()
  private val _state = MutableStateFlow(MemoryLoadState.IDLE)
  val state: StateFlow<MemoryLoadState> = _state.asStateFlow()
  private val _playbooks = MutableStateFlow<List<PhonePlaybook>>(emptyList())
  val playbooks: StateFlow<List<PhonePlaybook>> = _playbooks.asStateFlow()

  /** Clears computer-scoped data when the desktop link drops, preserving the account's cloud profile. */
  @Synchronized
  fun invalidateComputer() {
    epoch++
    hostGeneration++
    _profile.value = _profile.value?.copy(latestUsage = null)
    liteReady = false
    _routing.value = MemoryLoadState.IDLE
    _records.value = emptyList()
    _playbooks.value = emptyList()
    _state.value = MemoryLoadState.IDLE
  }

  @Synchronized
  fun invalidate() {
    invalidateComputer()
    profileEpoch++
    _profile.value = null
  }

  suspend fun refresh(query: String = "") {
    val current =
      synchronized(this) {
        _state.value = MemoryLoadState.LOADING
        ++epoch
      }
    val params =
      buildJsonObject {
        if (query.isNotBlank()) put("query", query.trim())
        put("limit", 200)
      }.toString()
    val rows =
      try {
        json.decodeFromString<ListedMemory>(call("pinkie.phone.memory.list", params)).records
      } catch (e: CancellationException) {
        throw e
      } catch (e: PinkieException) {
        synchronized(this) {
          if (current != epoch) return
          _state.value = if (isUnsupported(e.message)) MemoryLoadState.UNSUPPORTED else MemoryLoadState.FAILED
        }
        throw if (isUnsupported(e.message)) {
          PinkieException("这台电脑还没有升级独立手机记忆功能，升级电脑端后即可使用。")
        } else {
          e
        }
      } catch (_: Exception) {
        synchronized(this) {
          if (current != epoch) return
          _state.value = MemoryLoadState.FAILED
        }
        throw PinkieException("未能读取手机记忆，请重试。")
      }
    synchronized(this) {
      if (current != epoch) return
      _records.value = sortRecords(rows)
      _state.value = MemoryLoadState.READY
    }
  }

  suspend fun save(
    text: String,
    kind: String = "fact",
    pinned: Boolean = false,
    id: String? = null,
  ): PhoneMemoryRecord {
    val clean = text.trim()
    if (clean.isEmpty()) throw PinkieException("记忆内容不能为空。")
    val current = synchronized(this) { epoch }
    val params =
      buildJsonObject {
        id?.takeIf { it.isNotBlank() }?.let { put("id", it) }
        put("text", clean)
        put("kind", kind)
        put("pinned", pinned)
      }.toString()
    val saved =
      try {
        json.decodeFromString<SavedMemory>(call("pinkie.phone.memory.remember", params)).record
      } catch (e: CancellationException) {
        throw e
      } catch (e: PinkieException) {
        throw if (isUnsupported(e.message)) {
          PinkieException("这台电脑还没有升级独立手机记忆功能，升级电脑端后即可使用。")
        } else {
          e
        }
      } catch (_: Exception) {
        throw PinkieException("没有保存这条手机记忆，请重试。")
      }
    synchronized(this) {
      if (current != epoch) return saved
      val without = _records.value.filterNot { it.id == saved.id }
      _records.value = sortRecords(without + saved)
      _state.value = MemoryLoadState.READY
    }
    return saved
  }

  suspend fun forget(id: String) {
    val current = synchronized(this) { epoch }
    val params = buildJsonObject { put("id", id) }.toString()
    try {
      call("pinkie.phone.memory.forget", params)
    } catch (e: CancellationException) {
      throw e
    } catch (e: PinkieException) {
      throw e
    } catch (_: Exception) {
      throw PinkieException("没有删掉这条手机记忆，请重试。")
    }
    synchronized(this) {
      if (current != epoch) return
      _records.value = _records.value.filterNot { it.id == id }
    }
  }

  suspend fun clearAll() {
    val current = synchronized(this) { epoch }
    val params = buildJsonObject { put("confirm", CLEAR_CONFIRM) }.toString()
    try {
      call("pinkie.phone.memory.clear", params)
    } catch (e: CancellationException) {
      throw e
    } catch (e: PinkieException) {
      throw e
    } catch (_: Exception) {
      throw PinkieException("未能清空手机记忆，请重试。")
    }
    synchronized(this) {
      if (current != epoch) return
      _records.value = emptyList()
      _state.value = MemoryLoadState.READY
    }
  }

  suspend fun refreshPlaybooks() {
    val current = synchronized(this) { epoch }
    val rows =
      try {
        json.decodeFromString<ListedPlaybooks>(call("pinkie.phone.playbooks.list", "{}")).playbooks
      } catch (e: CancellationException) {
        throw e
      } catch (_: Exception) {
        return
      }
    synchronized(this) {
      if (current != epoch) return
      _playbooks.value = rows
    }
  }

  private fun sortRecords(rows: List<PhoneMemoryRecord>): List<PhoneMemoryRecord> = rows.sortedWith(compareByDescending<PhoneMemoryRecord> { it.pinned }.thenByDescending { it.updatedAt })

  private fun isUnsupported(message: String?): Boolean {
    val low = message.orEmpty().lowercase()
    return "unknown method" in low || "not found" in low || "unsupported" in low
  }

  private suspend fun call(
    method: String,
    params: String,
  ): String =
    try {
      request(method, params, TIMEOUT_MS)
    } catch (err: GatewayRequestRejected) {
      throw PinkieException(err.gatewayError.message)
    }
}
