package ai.openclaw.app.pinkie

import ai.openclaw.app.gateway.GatewayRequestRejected
import ai.openclaw.app.pinkie.timetable.Timetable
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.concurrent.ConcurrentHashMap

/** Something Pinkie wants a yes for before doing it, wants to ask, or wants the user to know. Lives on the computer. */
@Serializable
data class PinkieCard(
  val id: String,
  val kind: String = "confirm",
  val title: String = "",
  val body: String = "",
  val details: List<Detail> = emptyList(),
  /** The user may change [body] before agreeing. */
  val editable: Boolean = false,
  /** Label of the agree button, e.g. "发送". */
  val action: String = "",
  /** Choices of a question; the user may also write an answer of their own. */
  val options: List<Option> = emptyList(),
  val multiSelect: Boolean = false,
  val session: String = "",
  val at: Long = 0,
  val state: String = "waiting",
) {
  @Serializable
  data class Detail(
    val label: String,
    val value: String,
  )

  @Serializable
  data class Option(
    val label: String,
    val description: String = "",
  )

  val isWaiting: Boolean get() = state == "waiting"
  val isNotice: Boolean get() = kind == "notice"
  val isQuestion: Boolean get() = kind == "ask"
}

/** [request] sends an operator RPC to the connected computer and returns its JSON payload. */
class PinkieCards(
  private val request: suspend (method: String, paramsJson: String, timeoutMs: Long) -> String,
) {
  private companion object {
    const val TIMEOUT_MS = 20_000L
  }

  @Serializable
  private data class Listed(
    val cards: List<PinkieCard> = emptyList(),
  )

  @Serializable
  private data class Trust(
    val full: Boolean,
  )

  @Serializable
  private data class Briefing(
    val enabled: Boolean = false,
  )

  private val json =
    Json {
      ignoreUnknownKeys = true
      coerceInputValues = true
    }
  private val timetableJson = Json { encodeDefaults = true }
  private val _waiting = MutableStateFlow<List<PinkieCard>>(emptyList())
  val waiting: StateFlow<List<PinkieCard>> = _waiting.asStateFlow()
  private var trustEpoch = 0L
  private val _fullTrust = MutableStateFlow<Boolean?>(null)

  /** Pinkie finishes things without asking. Null until the computer has said. */
  val fullTrust: StateFlow<Boolean?> = _fullTrust.asStateFlow()
  private val _briefing = MutableStateFlow<Boolean?>(null)

  /** The daily morning and evening report. Null until the computer has said. */
  val briefing: StateFlow<Boolean?> = _briefing.asStateFlow()
  private var pushedTimetable: Timetable? = null
  private var hadClasses = false

  // Answered from this phone. A list that was already on its way must not bring one back.
  private val answered = ConcurrentHashMap.newKeySet<String>()

  internal var filterNotice: (PinkieCard) -> PinkieCard? = { it }

  suspend fun refresh() {
    val payload = call("pinkie.cards.list", "{}").ifBlank { "{}" }
    val listed =
      try {
        json.decodeFromString<Listed>(payload)
      } catch (_: SerializationException) {
        throw PinkieException("电脑返回的卡片格式不完整。")
      }
    _waiting.value =
      listed
        .cards
        .filter { it.isWaiting && it.id !in answered }
        .mapNotNull { if (it.isNotice) filterNotice(it) else it }
  }

  // Forget the display, not the setting on the host. An old response must not cross devices.
  @Synchronized
  fun invalidateTrust() {
    _waiting.value = emptyList()
    trustEpoch++
    _fullTrust.value = null
  }

  suspend fun refreshTrust() = readTrust(null)

  suspend fun setFullTrust(on: Boolean) = readTrust(on)

  private suspend fun readTrust(wanted: Boolean?) {
    val epoch = synchronized(this) { ++trustEpoch }
    val full =
      try {
        val reply =
          if (wanted == null) {
            call("pinkie.trust.status", "{}")
          } else {
            call("pinkie.trust.set", buildJsonObject { put("full", wanted) }.toString())
          }
        json.decodeFromString<Trust>(reply).full
      } catch (e: CancellationException) {
        throw e
      } catch (_: Exception) {
        synchronized(this) { if (epoch == trustEpoch) _fullTrust.value = null }
        throw PinkieException("未能确认这台电脑的访问设置，请重新读取。")
      }
    synchronized(this) {
      if (epoch != trustEpoch) return
      _fullTrust.value = full
      if (wanted != null && full != wanted) throw PinkieException("电脑没有应用这次更改，请重试。")
    }
  }

  @Volatile private var localBriefing: PhoneBriefing? = null

  internal fun bindBriefing(local: PhoneBriefing) {
    localBriefing = local
    _briefing.value = local.enabled
  }

  internal fun localStatus(
    local: PhoneBriefing,
    on: Boolean,
  ) {
    if (localBriefing === local) _briefing.value = on
  }

  suspend fun refreshBriefing() {
    localBriefing?.let {
      localStatus(it, it.enabled)
      return
    }
    _briefing.value = json.decodeFromString<Briefing>(call("pinkie.briefing.status", "{}")).enabled
  }

  suspend fun setBriefing(on: Boolean) {
    localBriefing?.let {
      it.set(on)
      localStatus(it, on)
      return
    }
    _briefing.value = json.decodeFromString<Briefing>(call("pinkie.briefing.set", buildJsonObject { put("enabled", on) }.toString())).enabled
  }

  /** Sends the phone's timetable to the computer, or null once the user clears it. */
  suspend fun syncTimetable(timetable: Timetable) {
    if (timetable == pushedTimetable) return
    if (timetable.courses.isEmpty() && !hadClasses) return
    val params =
      if (timetable.courses.isEmpty()) {
        """{"timetable":null}"""
      } else {
        """{"timetable":${timetableJson.encodeToString(Timetable.serializer(), timetable)}}"""
      }
    call("pinkie.timetable.set", params)
    pushedTimetable = timetable
    if (timetable.courses.isNotEmpty()) hadClasses = true
  }

  fun resetTimetableSync() {
    pushedTimetable = null
  }

  suspend fun agree(
    card: PinkieCard,
    body: String = card.body,
  ) = decide(card, "approve", body = body.takeIf { card.editable && it != card.body })

  suspend fun refuse(
    card: PinkieCard,
    note: String = "",
  ) = decide(card, "reject", note = note)

  suspend fun seen(card: PinkieCard) = decide(card, "seen")

  /** Answers a question with the labels picked, the user's own words, or both. */
  suspend fun answer(
    card: PinkieCard,
    picks: List<String>,
    note: String = "",
  ) = decide(card, "answer", note = note, picks = picks)

  private suspend fun decide(
    card: PinkieCard,
    decision: String,
    body: String? = null,
    note: String = "",
    picks: List<String>? = null,
  ) {
    call(
      "pinkie.cards.decide",
      buildJsonObject {
        put("id", card.id)
        put("decision", decision)
        body?.let { put("body", it) }
        if (note.isNotBlank()) put("note", note)
        picks?.let { labels -> put("picks", JsonArray(labels.map(::JsonPrimitive))) }
      }.toString(),
    )
    answered += card.id
    _waiting.value = _waiting.value.filter { it.id != card.id }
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
