package ai.openclaw.app.pinkie

import ai.openclaw.app.gateway.GatewayRequestRejected
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Something Pinkie wants a yes for before doing it, or wants the user to know. Lives on the computer. */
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
  val session: String = "",
  val at: Long = 0,
  val state: String = "waiting",
) {
  @Serializable
  data class Detail(
    val label: String,
    val value: String,
  )

  val isWaiting: Boolean get() = state == "waiting"
  val isNotice: Boolean get() = kind == "notice"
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

  private val json = Json { ignoreUnknownKeys = true }
  private val _waiting = MutableStateFlow<List<PinkieCard>>(emptyList())
  val waiting: StateFlow<List<PinkieCard>> = _waiting.asStateFlow()

  suspend fun refresh() {
    _waiting.value = json.decodeFromString<Listed>(call("pinkie.cards.list", "{}")).cards.filter { it.isWaiting }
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

  private suspend fun decide(
    card: PinkieCard,
    decision: String,
    body: String? = null,
    note: String = "",
  ) {
    call(
      "pinkie.cards.decide",
      buildJsonObject {
        put("id", card.id)
        put("decision", decision)
        body?.let { put("body", it) }
        if (note.isNotBlank()) put("note", note)
      }.toString(),
    )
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
