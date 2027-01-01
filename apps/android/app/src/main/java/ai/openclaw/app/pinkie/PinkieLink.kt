package ai.openclaw.app.pinkie

import ai.openclaw.app.NodeRuntime
import ai.openclaw.app.SecurePrefs
import ai.openclaw.app.gateway.GatewayEndpoint
import ai.openclaw.app.gateway.GatewayRegistryEntry
import ai.openclaw.app.gateway.GatewayRegistryEntryKind
import android.os.SystemClock
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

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
    private const val OFFLINE = "电脑不在线。请确认电脑开着，Pinkie 正在运行。"
    private const val EVENT_CURSOR_KEY = "pinkie.events.after"
  }

  private val json =
    Json {
      ignoreUnknownKeys = true
      coerceInputValues = true
    }
  private val _session = MutableStateFlow(prefs.getString(SESSION_KEY)?.let { runCatching { json.decodeFromString<PinkieSession>(it) }.getOrNull() })
  val session: StateFlow<PinkieSession?> = _session.asStateFlow()

  private val _membership = MutableStateFlow<PinkieMembership?>(null)

  /** Null until the service says; the menu, the plans page and the notice read the same answer. */
  val membership: StateFlow<PinkieMembership?> = _membership.asStateFlow()

  private val _uninvited = MutableStateFlow<String?>(null)

  /** Why there are no tiers to show: the account was not made with an invitation. */
  val uninvited: StateFlow<String?> = _uninvited.asStateFlow()

  // A missing plan is a confirmed state, not a network failure or a sign-out.
  private val _noPlan = MutableStateFlow(false)
  val noPlan: StateFlow<Boolean> = _noPlan.asStateFlow()

  /** Making an account and asking for a new password need no sign-in. */
  val accounts: PinkieAccountApi get() = api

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
    _membership.value = null
    _uninvited.value = null
    _noPlan.value = false
    lastCheck = null
    _session.value = next
  }

  suspend fun signOut() {
    val current = _session.value ?: return
    linkedEntries().forEach { entry ->
      PinkieE2EPins.clear(prefs, entry.stableId.substringAfter('|'))
      runtime().forgetGateway(entry.stableId)
    }
    prefs.remove(SESSION_KEY)
    prefs.remove(EVENT_CURSOR_KEY)
    _session.value = null
    lastCheck = null
    _membership.value = null
    _uninvited.value = null
    _noPlan.value = false
    api.signOut(current)
  }

  suspend fun computers(): List<PinkieDevice> = signedIn { api.computers(it) }

  suspend fun profile(): DesktopProfile = signedIn { api.profile(it) }

  suspend fun saveProfile(profile: DesktopProfile): DesktopProfile = signedIn { api.saveProfile(it, profile) }

  private var membershipVersion = 0L

  private class MembershipCheck(
    val error: PinkieException? = null,
  ) {
    val at = SystemClock.elapsedRealtime()
  }

  private val membershipLock = Mutex()

  @Volatile private var lastCheck: MembershipCheck? = null

  // Menu surfaces share a recent answer. Entering plans, finishing work or explicitly
  // retrying still reads through to the server. Concurrent readers share one outcome.
  suspend fun refreshMembership(passive: Boolean = false) {
    val owner = _session.value ?: throw PinkieException("请先登录。", signedOut = true)
    val observed = lastCheck
    membershipLock.withLock {
      if (_session.value !== owner) return
      val checked = lastCheck
      if (checked != null) {
        val lifetime = if (checked.error == null) 30_000L else 10_000L
        if (checked !== observed || (passive && SystemClock.elapsedRealtime() - checked.at < lifetime)) {
          checked.error?.let { throw it }
          return
        }
      }
      val version = membershipVersion
      try {
        keepMembership(refresh = true) { api.membership(it) }
        if (_session.value === owner && membershipVersion == version) lastCheck = MembershipCheck()
      } catch (error: PinkieException) {
        if (_session.value === owner && membershipVersion == version) lastCheck = MembershipCheck(error)
        throw error
      }
    }
  }

  suspend fun ackGift(
    id: String,
    dismiss: Boolean = false,
  ): Boolean =
    signedIn { current ->
      val receipt = api.ackGift(current, id, dismiss)
      if (_session.value != current || receipt.id != id) return@signedIn false
      val member = _membership.value ?: return@signedIn false
      if (member.gifts.none { it.id == id }) return@signedIn false
      membershipVersion++
      _membership.value =
        member.copy(
          gifts =
            member.gifts.map {
              if (it.id != id) it else it.copy(seenAt = receipt.seenAt, dismissedAt = receipt.dismissedAt ?: it.dismissedAt)
            },
        )
      receipt.first
    }

  suspend fun useGift(id: String) = keepMembership { api.useGift(it, id) }

  suspend fun previewCode(code: String): PinkieCodePreview? = signedIn { api.previewCode(it, code) }

  suspend fun redeem(code: String) = keepMembership { api.redeem(it, code) }

  private suspend fun keepMembership(
    refresh: Boolean = false,
    ask: suspend (PinkieSession) -> PinkieMembership,
  ) = signedIn { current ->
    val version = membershipVersion
    val next =
      try {
        ask(current)
      } catch (err: PinkieException) {
        val planMissing = err.code == "NO_PLAN" || err.code == "NEED_INVITE"
        if (planMissing && _session.value == current && version == membershipVersion) {
          _membership.value = null
          _noPlan.value = err.code == "NO_PLAN"
          _uninvited.value = err.message.takeIf { err.code == "NEED_INVITE" }
        }
        throw err
      }
    // An answer for an account that has since signed out belongs to nobody.
    if (_session.value == current && (!refresh || version == membershipVersion)) {
      if (!refresh) {
        membershipVersion++
        lastCheck = MembershipCheck()
      }
      _membership.value = next
      _noPlan.value = false
      _uninvited.value = null
    }
  }

  /** One question to the model that comes with the account, without the computer. */
  suspend fun ask(
    system: String,
    user: String,
  ): String = signedIn { api.ask(it, system, user) }

  /** Multi-turn streaming chat with the official phone model, without requiring a computer. */
  suspend fun chatStream(
    messages: List<DirectChatTurn>,
    onDelta: (String) -> Unit,
  ): String = signedIn { api.chatStream(it, messages, onDelta = onDelta) }

  /** True once this phone holds its own access to the computer; before that it asks the computer for it. */
  fun isPaired(computerId: String): Boolean {
    val stableId = GatewayEndpoint.linkedStableId(computerId)
    return linkedEntries().any { it.stableId == stableId && it.lastConnectedAtMs > 0 }
  }

  /**
   * Connects to one of the user's computers. The first time, or when [again] says the kept access no
   * longer works (the computer was reinstalled), fresh access is fetched from the computer itself.
   * The remembered identity key is never dropped here: a failed connection must not make the phone
   * trust a new key. A reinstalled computer gets a new id; signing out forgets every key.
   */
  suspend fun connect(
    computer: PinkieDevice,
    again: Boolean = false,
  ) {
    if (isPaired(computer.id) && !again) return connect(computer, auth = null)
    if (computer.online == false) throw PinkieException(OFFLINE)
    val token =
      signedIn {
        api.join(
          session = it,
          computerId = computer.id,
          pinnedIdPk = PinkieE2EPins.load(prefs, computer.id),
          onPin = { idPk -> PinkieE2EPins.save(prefs, computer.id, idPk) },
        )
      }
    connect(computer, NodeRuntime.GatewayConnectAuth(token = null, bootstrapToken = token, password = null))
  }

  private suspend fun connect(
    computer: PinkieDevice,
    auth: NodeRuntime.GatewayConnectAuth?,
  ) {
    val current = _session.value ?: throw PinkieException("请先登录。", signedOut = true)
    if (computer.online == false) throw PinkieException(OFFLINE)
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
  internal var acceptEvent: (PinkieEvent) -> Boolean = { true }

  suspend fun newEvents(): List<PinkieEvent> =
    signedIn { current ->
      val stored = prefs.getString(EVENT_CURSOR_KEY)?.toLongOrNull()
      val events = api.events(current, stored ?: 0L)
      prefs.putString(EVENT_CURSOR_KEY, (events.lastOrNull()?.seq ?: stored ?: 0L).toString())
      if (_session.value != current) emptyList() else events.filter(acceptEvent).let { if (stored == null) emptyList() else it }
    }

  private suspend fun <T> signedIn(block: suspend (PinkieSession) -> T): T {
    val current = _session.value ?: throw PinkieException("请先登录。", signedOut = true)
    try {
      return block(current)
    } catch (err: PinkieException) {
      // The phone was removed elsewhere: its credentials are dead, so go back to the sign-in state.
      if (err.signedOut && _session.compareAndSet(current, null)) {
        prefs.remove(SESSION_KEY)
        lastCheck = null
        _membership.value = null
        _uninvited.value = null
        _noPlan.value = false
      }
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
