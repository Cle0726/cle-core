package ai.openclaw.app.pinkie

import ai.openclaw.app.NodeRuntime
import ai.openclaw.app.SecurePrefs
import ai.openclaw.app.gateway.GatewayEndpoint
import ai.openclaw.app.gateway.GatewayRegistryEntry
import ai.openclaw.app.gateway.GatewayRegistryEntryKind
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import java.util.Base64

/** One-time code shown by the computer: the kernel's setup code plus the id of the computer it came from. */
data class PinkiePairingCode(
  val computerId: String,
  val bootstrapToken: String,
) {
  companion object {
    private val computerIdPattern = Regex("[0-9a-f]{16}")

    fun parse(raw: String): PinkiePairingCode? {
      val decoded = runCatching { String(Base64.getUrlDecoder().decode(raw.trim().trimEnd('=')), Charsets.UTF_8) }.getOrNull() ?: return null
      val body = runCatching { Json.parseToJsonElement(decoded) as? JsonObject }.getOrNull()
      val computerId = body.text("pinkieHost")?.takeIf(computerIdPattern::matches) ?: return null
      return PinkiePairingCode(computerId, body.text("bootstrapToken") ?: return null)
    }
  }
}

/** Signs this phone in, lists the user's computers and connects the existing gateway runtime to one of them. */
class PinkieLink(
  private val prefs: SecurePrefs,
  private val api: PinkieAccountApi = PinkieAccountApi(),
  private val runtime: () -> NodeRuntime,
) {
  companion object {
    const val TOKEN_HEADER = "X-Pinkie-Link"
    const val COMPUTER_HEADER = "X-Pinkie-Host"
    private const val SESSION_KEY = "pinkie.session"
    private const val EVENT_CURSOR_KEY = "pinkie.events.after"
  }

  private val json = Json { ignoreUnknownKeys = true }
  private val _session = MutableStateFlow(prefs.getString(SESSION_KEY)?.let { runCatching { json.decodeFromString<PinkieSession>(it) }.getOrNull() })
  val session: StateFlow<PinkieSession?> = _session.asStateFlow()

  suspend fun signIn(
    username: String,
    password: String,
    deviceName: String,
    appVersion: String,
  ) {
    val next = api.signIn(username, password, deviceName, appVersion)
    _session.value?.let { api.signOut(it) }
    prefs.putString(SESSION_KEY, json.encodeToString(next))
    // Connections made under the previous sign-in carry a credential that no longer exists.
    linkedEntries().forEach { prefs.saveGatewayCustomHeaders(it.stableId, headers(next, it.stableId.substringAfter('|'))) }
    _session.value = next
  }

  suspend fun signOut() {
    val current = _session.value ?: return
    linkedEntries().forEach { runtime().forgetGateway(it.stableId) }
    prefs.remove(SESSION_KEY)
    prefs.remove(EVENT_CURSOR_KEY)
    _session.value = null
    api.signOut(current)
  }

  suspend fun computers(): List<PinkieDevice> = signedIn { api.computers(it) }

  suspend fun points(): Long? = signedIn { api.points(it) }

  /** True once this phone holds its own access to the computer; before that a pairing code is needed. */
  fun isPaired(computerId: String): Boolean {
    val stableId = GatewayEndpoint.linkedStableId(computerId)
    return linkedEntries().any { it.stableId == stableId && it.lastConnectedAtMs > 0 }
  }

  suspend fun pair(code: String): PinkieDevice {
    val parsed = PinkiePairingCode.parse(code) ?: throw PinkieException("配对码不对，请在电脑上重新打开配对码。")
    val computer = computers().firstOrNull { it.id == parsed.computerId } ?: throw PinkieException("这台电脑登录的不是同一个账号。")
    connect(computer, NodeRuntime.GatewayConnectAuth(token = null, bootstrapToken = parsed.bootstrapToken, password = null))
    return computer
  }

  suspend fun connect(computer: PinkieDevice) {
    if (!isPaired(computer.id)) throw PinkieException("请先扫电脑上的配对码。")
    connect(computer, auth = null)
  }

  private suspend fun connect(
    computer: PinkieDevice,
    auth: NodeRuntime.GatewayConnectAuth?,
  ) {
    val current = _session.value ?: throw PinkieException("请先登录。", signedOut = true)
    if (computer.online == false) throw PinkieException("电脑不在线。请确认电脑开着，碧琪正在运行。")
    val endpoint = GatewayEndpoint.linked(computerId = computer.id, name = computer.name, host = api.host, port = api.port)
    if (auth != null && linkedEntries().any { it.stableId == endpoint.stableId }) {
      runtime().forgetGateway(endpoint.stableId)
    }
    prefs.saveGatewayCustomHeaders(endpoint.stableId, headers(current, computer.id))
    prefs.gatewayRegistry.upsert(
      GatewayRegistryEntry(stableId = endpoint.stableId, kind = GatewayRegistryEntryKind.LINKED, name = endpoint.name, host = endpoint.host, port = endpoint.port, tls = true),
    )
    runtime().connectSwitchingGateway(endpoint, auth)
  }

  /** Reminders not seen on this phone yet, oldest first. The first call after signing in only sets the starting point. */
  suspend fun newEvents(): List<PinkieEvent> =
    signedIn { current ->
      val stored = prefs.getString(EVENT_CURSOR_KEY)?.toLongOrNull()
      val events = api.events(current, stored ?: 0L)
      prefs.putString(EVENT_CURSOR_KEY, (events.lastOrNull()?.seq ?: stored ?: 0L).toString())
      if (stored == null) emptyList() else events
    }

  private suspend fun <T> signedIn(block: suspend (PinkieSession) -> T): T {
    val current = _session.value ?: throw PinkieException("请先登录。", signedOut = true)
    try {
      return block(current)
    } catch (err: PinkieException) {
      // The phone was removed elsewhere: its credentials are dead, so go back to the sign-in state.
      if (err.signedOut && _session.compareAndSet(current, null)) prefs.remove(SESSION_KEY)
      throw err
    }
  }

  private fun linkedEntries(): List<GatewayRegistryEntry> {
    val entries = prefs.gatewayRegistry.entries.value
    return entries.filter { it.kind == GatewayRegistryEntryKind.LINKED }
  }

  private fun headers(
    session: PinkieSession,
    computerId: String,
  ) = mapOf(TOKEN_HEADER to session.linkToken, COMPUTER_HEADER to computerId)
}
