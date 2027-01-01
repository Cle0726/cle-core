package ai.openclaw.app.pinkie

import ai.openclaw.app.BuildConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonTransformingSerializer
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.coroutineContext
import kotlin.coroutines.resume

/** A failure whose message is already written for the user. */
class PinkieException(
  message: String,
  val signedOut: Boolean = false,
  /** The service's own name for a refusal, such as EMAIL_TAKEN. */
  val code: String? = null,
) : Exception(message)

/** One turn sent to the official model directly from the phone. */
@Serializable
data class DirectChatTurn(
  val role: String,
  val content: String,
)

/** What this phone keeps after signing in. Never holds the account password or the account's own token. */
@Serializable
data class PinkieSession(
  val username: String,
  val deviceId: String,
  /** Reaches the link service as this phone only; revoked when the phone is removed. */
  val linkToken: String,
  /** Model key issued to this phone only. */
  val modelKey: String,
)

@Serializable
data class PinkieDevice(
  val id: String,
  val name: String,
  val platform: String,
  val version: String = "",
  val online: Boolean? = null,
  @SerialName("created_at") val createdAt: Long = 0L,
) {
  /** Only computers report whether they are online. */
  val isComputer: Boolean
    get() = online != null
}

@Serializable
data class PinkieEvent(
  val seq: Long,
  @SerialName("host_id") val hostId: String,
  val kind: String,
  val title: String,
  val body: String = "",
  val session: String = "",
  @SerialName("created_at") val createdAt: Long = 0L,
)

/** One membership tier as the service describes it. */
@Serializable
data class PinkiePlan(
  val id: String,
  val name: String,
  val times: Int = 1,
  val models: List<String> = emptyList(),
)

@Serializable
data class PinkieGift(
  val id: String,
  val title: String,
  val message: String,
  val sender: String = "Super Pinkie · 碧琪",
  @SerialName("created_at") val createdAt: Long,
  @SerialName("seen_at") val seenAt: Long? = null,
  @SerialName("dismissed_at") val dismissedAt: Long? = null,
  val pending: Boolean = false,
) {
  val unread: Boolean get() = seenAt == null && dismissedAt == null
}

@Serializable
data class PinkieGiftAck(
  val id: String,
  val first: Boolean = true,
  @SerialName("seen_at") val seenAt: Long,
  @SerialName("dismissed_at") val dismissedAt: Long? = null,
)

@Serializable
data class PinkiePaymentMethod(
  val name: String,
  val qr: String,
)

// A bad optional entry must not prevent the rest of the membership from loading.
private object PaymentMethods : JsonTransformingSerializer<List<PinkiePaymentMethod>>(ListSerializer(PinkiePaymentMethod.serializer())) {
  private val raster = Regex("data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}")

  override fun transformDeserialize(element: JsonElement): JsonElement {
    val methods = mutableListOf<JsonObject>()
    for (item in (element as? JsonArray).orEmpty()) {
      val fields = item as? JsonObject ?: continue
      val name =
        (fields["name"] as? JsonPrimitive)
          ?.takeIf { it.isString }
          ?.content
          ?.trim()
          .orEmpty()
      val qr = (fields["qr"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: continue
      if (name.isEmpty() || qr.length > 500_000 || !raster.matches(qr)) continue
      methods +=
        buildJsonObject {
          put("name", name.take(20))
          put("qr", qr)
        }
      if (methods.size == 4) break
    }
    return JsonArray(methods)
  }
}

/** The account's tier and how much of this week it has used. Tiers are opened with codes, never bought here. */
@Serializable
data class PinkieMembership(
  val plan: String,
  val name: String,
  @SerialName("used_percent") val usedPercent: Int = 0,
  @SerialName("resets_at") val resetsAt: Long? = null,
  @SerialName("expires_at") val expiresAt: Long? = null,
  val plans: List<PinkiePlan> = emptyList(),
  @SerialName("reset_applied") val resetApplied: Boolean = false,
  val gifts: List<PinkieGift> = emptyList(),
  @Serializable(with = PaymentMethods::class) val payment: List<PinkiePaymentMethod> = emptyList(),
  @SerialName("gift_id") val giftId: String? = null,
  @SerialName("redeemed_kind") val redeemedKind: String? = null,
  @SerialName("support_available") val supportAvailable: Boolean = false,
)

@Serializable
data class PinkieCodePreview(
  val kind: String,
  @SerialName("plan_name") val planName: String,
  @SerialName("used_percent") val usedPercent: Int,
  @SerialName("already_full") val alreadyFull: Boolean,
  val pending: Boolean = false,
)

/** Account service (sign-in) and link service (devices, reminders, membership), which share one host. */
class PinkieAccountApi(
  baseUrl: String = BuildConfig.PINKIE_BASE_URL,
  private val client: OkHttpClient =
    OkHttpClient
      .Builder()
      .connectTimeout(20, TimeUnit.SECONDS)
      .readTimeout(30, TimeUnit.SECONDS)
      .writeTimeout(20, TimeUnit.SECONDS)
      .callTimeout(35, TimeUnit.SECONDS)
      .retryOnConnectionFailure(true)
      .followRedirects(false)
      .build(),
  private val retryDelayMs: Long = 600L,
) {
  companion object {
    private const val JOIN = """{"type":"pinkie.join"}"""
    private const val JOIN_WAIT_MS = 30_000L

    // Opening a tier asks the account service several times; a short limit would report a failure that did not happen.
    private const val REDEEM_WAIT_S = 45L
    private const val STREAM_CONNECT_TIMEOUT_S = 25L
    private const val STREAM_READ_TIMEOUT_S = 120L
    private const val STREAM_CALL_TIMEOUT_S = 240L
    private const val PRIMARY_NETWORK_RETRIES = 2
    private const val MAX_CONSECUTIVE_NETWORK_DROPS = 5

    // Strictly lightweight-only multi-provider chain for standalone phone chat & fallback (never heavy/paid flagships).
    internal val PHONE_LIGHT_MODELS =
      listOf(
        "hy4-flash",
        "deepseek-v4-flash",
        "qwen3.7-flash",
        "gemini-3-flash-preview",
        "flash",
        "@cf/zai-org/glm-4.7-flash",
        "qwen3.8-flash",
        "deepseek-flash",
        "glm-5.3-flash",
        "minimax-m3.1-flash",
        "minimax-m3",
        "deepseek-v4.1-flash",
        "glm-4.5-flash",
        "auto-fast",
        "spark-x2.6",
      )
  }

  private val base = baseUrl.toHttpUrl()
  private val json =
    Json {
      ignoreUnknownKeys = true
      coerceInputValues = true
    }

  val host: String = base.host
  val port: Int = base.port

  private data class Reply(
    val status: Int,
    val body: JsonObject?,
  )

  @Serializable
  private data class Registered(
    val device: PinkieDevice,
    val key: String,
    @SerialName("link_token") val linkToken: String,
  )

  /** Exchanges the password for credentials that belong to this phone alone, then drops the account session. */
  suspend fun signIn(
    username: String,
    password: String,
    deviceName: String,
    appVersion: String,
  ): PinkieSession {
    if (username.isBlank() || password.isEmpty()) throw PinkieException("请填写账号和密码。")
    val login =
      call(
        "/api/user/login",
        body =
          buildJsonObject {
            put("username", username.trim())
            put("password", password)
          },
      )
    if (login.status == 429) throw PinkieException("尝试太频繁，请稍后再试。")
    if (login.status >= 500) throw PinkieException("官方服务暂时不可用，请稍后再试。")
    if (login.body.flag("success") != true) throw PinkieException("账号或密码不对，或者账号已停用。")
    val data = login.body?.get("data") as? JsonObject
    if (data.flag("require_2fa") == true) throw PinkieException("这个账号开了两步验证，暂时不能在手机上登录。")
    val user = data?.get("user") as? JsonObject
    val token = data.text("access_token")
    val userId = user.text("id")
    if (token == null || userId == null) throw PinkieException("官方服务返回的内容不完整，请稍后再试。")
    val account = mapOf("Authorization" to "Bearer $token", "New-Api-User" to userId)
    try {
      val reply =
        call(
          "/pinkie/v1/devices",
          headers = account,
          body =
            buildJsonObject {
              put("name", deviceName)
              put("platform", "android")
              put("version", appVersion)
            },
        )
      val made = reply.requireOk<Registered>()
      return PinkieSession(username = user.text("username") ?: username.trim(), deviceId = made.device.id, linkToken = made.linkToken, modelKey = made.key)
    } finally {
      quietly { call("/api/user/auth/logout", headers = account, body = JsonObject(emptyMap())) }
    }
  }

  @Serializable
  private data class Waiting(
    val wait: Int = 60,
  )

  /** Only an explicit answer opens or closes registration. An unknown state can be retried. */
  suspend fun signupOpen(): Boolean? =
    try {
      val reply = call("/pinkie/v1/signup")
      val open = reply.body?.get("open") as? JsonPrimitive
      if (reply.status in 200..299 && open != null && !open.isString) open.booleanOrNull else null
    } catch (_: PinkieException) {
      null
    }

  /** Mails a sign-up code; returns the seconds to wait before another can be asked for. */
  suspend fun signupCode(
    email: String,
    invite: String,
  ): Int =
    call(
      "/pinkie/v1/signup/code",
      body =
        buildJsonObject {
          put("email", email.trim())
          put("invite", invite.trim())
        },
    ).requireOk<Waiting>().wait

  suspend fun signup(
    email: String,
    code: String,
    password: String,
    name: String,
    invite: String,
  ) {
    call(
      "/pinkie/v1/signup",
      body =
        buildJsonObject {
          put("email", email.trim())
          put("code", code.trim())
          put("password", password)
          put("name", name.trim())
          put("invite", invite.trim())
        },
    ).requireOk<JsonObject>()
  }

  /** Mails a link that changes the password in the browser; answers the same whether the address is known or not. */
  suspend fun passwordCode(email: String) {
    call("/pinkie/v1/password/code", body = buildJsonObject { put("email", email.trim()) }).requireOk<Waiting>()
  }

  suspend fun computers(session: PinkieSession): List<PinkieDevice> {
    @Serializable
    data class Devices(
      val devices: List<PinkieDevice>,
    )
    return call("/pinkie/v1/devices", headers = session.link()).requireOk<Devices>().devices.filter { it.isComputer }
  }

  suspend fun events(
    session: PinkieSession,
    after: Long,
  ): List<PinkieEvent> {
    @Serializable
    data class Events(
      val events: List<PinkieEvent>,
    )
    return call("/pinkie/v1/events", query = "after" to after.toString(), headers = session.link()).requireOk<Events>().events
  }

  suspend fun membership(session: PinkieSession): PinkieMembership = call("/pinkie/v1/membership", headers = session.link() + ("X-Pinkie-Summary" to "1")).requireOk()

  suspend fun profile(session: PinkieSession): DesktopProfile = call("/pinkie/v1/profile", headers = session.link()).requireOk()

  suspend fun saveProfile(
    session: PinkieSession,
    profile: DesktopProfile,
    force: Boolean = false,
  ): DesktopProfile {
    val payload =
      buildJsonObject {
        put("displayName", profile.displayName)
        put("callName", profile.callName)
        put("bio", profile.bio)
        put("avatar", profile.avatar)
        put("accent", profile.accent)
        put("style", profile.style)
        if (profile.revision.isNotBlank()) put("revision", profile.revision)
        if (force) put("force", true)
      }
    return call("/pinkie/v1/profile", method = "PUT", headers = session.link(), body = payload).requireOk()
  }

  @Serializable
  private data class Support(
    val enabled: Boolean,
    @Serializable(with = PaymentMethods::class) val methods: List<PinkiePaymentMethod> = emptyList(),
  )

  /** Public QR images are fetched only when the support card is opened. */
  suspend fun support(): List<PinkiePaymentMethod> {
    val support = call("/pinkie/v1/support").requireOk<Support>()
    return if (support.enabled) support.methods else emptyList()
  }

  private suspend fun giftRequest(
    session: PinkieSession,
    id: String,
    route: String,
    body: JsonObject,
  ): Reply {
    if (!id.matches(Regex("[a-zA-Z0-9_-]{1,80}"))) throw PinkieException("重置卡编号无效。")
    val reply =
      call(
        "/pinkie/v1/membership/gifts/$id/$route",
        headers = session.link(),
        body = body,
        http = client.newBuilder().callTimeout(REDEEM_WAIT_S, TimeUnit.SECONDS).build(),
      )
    val error = reply.body?.get("error") as? JsonObject
    if (reply.status == 404 && error.text("code") != "GIFT_UNAVAILABLE") {
      throw PinkieException("当前会员服务还不支持赠卡，请稍后再试。")
    }
    return reply
  }

  suspend fun ackGift(
    session: PinkieSession,
    id: String,
    dismiss: Boolean = false,
  ): PinkieGiftAck = giftRequest(session, id, "ack", buildJsonObject { put("action", if (dismiss) "dismiss" else "seen") }).requireOk()

  suspend fun useGift(
    session: PinkieSession,
    id: String,
  ): PinkieMembership {
    val reply = giftRequest(session, id, "use", buildJsonObject {})
    val member = reply.requireOk<PinkieMembership>()
    if (member.giftId != id || !member.resetApplied || member.redeemedKind != "weekly_reset" || member.usedPercent != 0 || reply.body?.get("used_percent") == null) {
      throw PinkieException("重置结果待核实，请稍后在卡包中查看。")
    }
    return member
  }

  /** Only a missing route means the older service. BAD_CODE is also HTTP 404. */
  suspend fun previewCode(
    session: PinkieSession,
    code: String,
  ): PinkieCodePreview? {
    val reply = call("/pinkie/v1/membership/code/preview", headers = session.link(), body = buildJsonObject { put("code", code) })
    val error = reply.body?.get("error") as? JsonObject
    if (reply.status == 404 && (error == null || error.text("code") == "NOT_FOUND")) return null
    val preview = reply.requireOk<PinkieCodePreview>()
    if (preview.kind !in setOf("membership", "weekly_reset")) throw PinkieException("无法识别兑换码类型。")
    return preview
  }

  /** Redeems either kind of code via the original endpoint. */
  suspend fun redeem(
    session: PinkieSession,
    code: String,
  ): PinkieMembership =
    call(
      "/pinkie/v1/membership/redeem",
      headers = session.link(),
      body = buildJsonObject { put("code", code) },
      http = client.newBuilder().callTimeout(REDEEM_WAIT_S, TimeUnit.SECONDS).build(),
    ).requireOk()

  /** The model answers as a stream only; the pieces are put together here. */
  suspend fun ask(
    session: PinkieSession,
    system: String,
    user: String,
  ): String =
    chatStream(
      session = session,
      messages =
        listOf(
          DirectChatTurn(role = "system", content = system),
          DirectChatTurn(role = "user", content = user),
        ),
      temperature = 0.0,
    ) {}

  private sealed interface StreamOutcome {
    data class Ok(
      val text: String,
    ) : StreamOutcome

    data class RetryableHttp(
      val error: PinkieException,
    ) : StreamOutcome

    data class NetworkDrop(
      val error: PinkieException,
    ) : StreamOutcome

    object EmptyReply : StreamOutcome
  }

  /** Multi-turn streaming chat with the official phone lightweight chain, reconnecting on drops and degrading on errors. */
  suspend fun chatStream(
    session: PinkieSession,
    messages: List<DirectChatTurn>,
    temperature: Double? = null,
    onDelta: (String) -> Unit,
  ): String {
    val encodedMessages =
      JsonArray(
        messages.map { turn ->
          buildJsonObject {
            put("role", turn.role)
            put("content", turn.content)
          }
        },
      )
    val streamClient =
      client
        .newBuilder()
        .connectTimeout(STREAM_CONNECT_TIMEOUT_S, TimeUnit.SECONDS)
        .readTimeout(STREAM_READ_TIMEOUT_S, TimeUnit.SECONDS)
        .callTimeout(STREAM_CALL_TIMEOUT_S, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    var lastError: PinkieException? = null
    var consecutiveNetworkDrops = 0

    for ((index, model) in PHONE_LIGHT_MODELS.withIndex()) {
      val maxModelTries = if (index == 0) 1 + PRIMARY_NETWORK_RETRIES else 1
      var modelTry = 0
      while (modelTry < maxModelTries) {
        modelTry++
        when (val outcome = streamOnce(streamClient, session, model, encodedMessages, temperature, onDelta)) {
          is StreamOutcome.Ok -> return outcome.text
          is StreamOutcome.RetryableHttp -> {
            consecutiveNetworkDrops = 0
            lastError = outcome.error
            break
          }
          StreamOutcome.EmptyReply -> {
            consecutiveNetworkDrops = 0
            lastError = PinkieException("模型暂时没有回答。")
            break
          }
          is StreamOutcome.NetworkDrop -> {
            consecutiveNetworkDrops++
            lastError = outcome.error
            if (consecutiveNetworkDrops >= MAX_CONSECUTIVE_NETWORK_DROPS) {
              throw outcome.error
            }
            val backoff = retryDelayMs * consecutiveNetworkDrops
            if (backoff > 0L) delay(backoff)
          }
        }
      }
    }
    throw lastError ?: PinkieException("模型暂时没有回答。")
  }

  private suspend fun streamOnce(
    streamClient: OkHttpClient,
    session: PinkieSession,
    model: String,
    encodedMessages: JsonArray,
    temperature: Double?,
    onDelta: (String) -> Unit,
  ): StreamOutcome {
    val payload =
      buildJsonObject {
        put("model", model)
        put("stream", true)
        if (temperature != null) put("temperature", temperature)
        put("messages", encodedMessages)
      }
    val request =
      Request
        .Builder()
        .url(base.newBuilder().encodedPath("/v1/chat/completions").build())
        .header("Authorization", "Bearer ${session.modelKey}")
        .post(payload.toString().toRequestBody("application/json".toMediaType()))
        .build()
    val httpCall = streamClient.newCall(request)
    return withContext(Dispatchers.IO) {
      // A completion handler on the blocking coroutine itself cannot run until readUtf8Line
      // returns. A child with no work is cancelled immediately, closing the socket on Stop.
      val hook = Job(coroutineContext[Job])
      hook.invokeOnCompletion { cause -> if (cause != null) httpCall.cancel() }
      val answer = StringBuilder()
      try {
        httpCall.execute().use { response ->
          if (response.code == 413) throw PinkieException("发送内容过长，请缩短消息或开启新对话。")
          if (!response.isSuccessful) {
            val raw = runCatching { response.body.string() }.getOrNull()
            val body = raw?.let { runCatching { json.parseToJsonElement(it) as? JsonObject }.getOrNull() }
            val error = body?.get("error") as? JsonObject
            val code = error.text("code")
            val msg =
              error.text("message")
                ?: when (response.code) {
                  401 -> "登录状态已失效，请重新登录。"
                  429 -> "请求太频繁或本周额度已用完，请稍后再试。"
                  else -> "模型暂时没有回答。"
                }
            val exception = PinkieException(msg, signedOut = response.code == 401, code = code)
            if (response.code == 401 || isUserQuotaError(response.code, code, msg)) {
              throw exception
            }
            return@withContext StreamOutcome.RetryableHttp(exception)
          }
          var finished = false
          val source = response.body.source()
          while (true) {
            val line = source.readUtf8Line() ?: break
            if (!line.startsWith("data:")) continue
            val payloadLine = line.removePrefix("data:").trim()
            if (payloadLine == "[DONE]") {
              finished = true
              break
            }
            if (payloadLine.isEmpty()) continue
            val piece = runCatching { json.parseToJsonElement(payloadLine) as? JsonObject }.getOrNull() ?: continue
            val choice = (piece["choices"] as? JsonArray)?.firstOrNull() as? JsonObject
            val chunk = (choice?.get("delta") as? JsonObject).text("content").orEmpty()
            if (chunk.isNotEmpty()) {
              answer.append(chunk)
              onDelta(chunk)
            }
          }
          if (!finished && halfNoted(answer)) throw PinkieException("回复中断，没记上。")
          if (answer.isEmpty()) StreamOutcome.EmptyReply else StreamOutcome.Ok(answer.toString())
        }
      } catch (err: CancellationException) {
        throw err
      } catch (err: PinkieException) {
        throw err
      } catch (_: IOException) {
        if (!coroutineContext.isActive) throw CancellationException()
        // What already arrived is kept, unless it was in the middle of writing something down.
        if (halfNoted(answer)) throw PinkieException("回复中断，没记上。")
        if (answer.isNotEmpty()) return@withContext StreamOutcome.Ok(answer.toString())
        StreamOutcome.NetworkDrop(PinkieException("连不上官方服务，请检查网络后再试。"))
      } finally {
        hook.complete()
      }
    }
  }

  private fun halfNoted(answer: CharSequence): Boolean = answer.contains("<todo") || answer.contains("<remember")

  private fun isUserQuotaError(
    status: Int,
    code: String?,
    message: String?,
  ): Boolean {
    if (status == 402) return true
    val lowerCode = code.orEmpty().lowercase()
    if (lowerCode == "insufficient_quota" || lowerCode == "insufficient_user_quota") return true
    val msg = message.orEmpty()
    return msg.contains("用户额度") ||
      msg.contains("余额不足") ||
      msg.contains("本周额度已用完") ||
      msg.contains("insufficient_user_quota", ignoreCase = true)
  }

  /** Removes this phone from the account. The local copy goes either way; a missed call can be cleaned up from the computer. */
  suspend fun signOut(session: PinkieSession) = quietly { call("/pinkie/v1/self", method = "DELETE", headers = session.link()) }

  /**
   * Asks the user's own computer for one-time access. The link service only lets devices of the same
   * account through, so being signed in is the whole proof; there is no code to scan or type.
   */
  suspend fun join(
    session: PinkieSession,
    computerId: String,
    pinnedIdPk: String? = null,
    onPin: (String) -> Unit = {},
  ): String {
    val request =
      Request
        .Builder()
        .url(base)
        .apply { session.link().forEach { (name, value) -> header(name, value) } }
        .header(PinkieLink.COMPUTER_HEADER, computerId)
        .build()
    val token =
      // The wait is for a real network, so it runs on real time like every other call here.
      withContext(Dispatchers.IO) {
        withTimeoutOrNull(JOIN_WAIT_MS) {
          suspendCancellableCoroutine { waiting ->
            val socket =
              PinkieE2ESocket.open(
                client = client,
                request = request,
                pinnedIdPk = pinnedIdPk,
                onPin = onPin,
                listener =
                  object : WebSocketListener() {
                    override fun onOpen(
                      webSocket: WebSocket,
                      response: Response,
                    ) {
                      webSocket.send(JOIN)
                    }

                    override fun onMessage(
                      webSocket: WebSocket,
                      text: String,
                    ) {
                      // The gateway behind the computer greets first; only the answer to JOIN counts.
                      val reply = runCatching { json.parseToJsonElement(text) as? JsonObject }.getOrNull()
                      if (reply.text("type") == "pinkie.join" && waiting.isActive) waiting.resume(reply.text("bootstrapToken"))
                    }

                    override fun onClosing(
                      webSocket: WebSocket,
                      code: Int,
                      reason: String,
                    ) {
                      webSocket.close(1000, null)
                      if (waiting.isActive) waiting.resume(null)
                    }

                    override fun onFailure(
                      webSocket: WebSocket,
                      t: Throwable,
                      response: Response?,
                    ) {
                      if (waiting.isActive) waiting.resume(null)
                    }
                  },
              )
            waiting.invokeOnCancellation { socket.cancel() }
          }
        }
      }
    return token ?: throw PinkieException("没有连上电脑，请确认电脑开着，Pinkie 正在运行。")
  }

  private fun PinkieSession.link() = mapOf(PinkieLink.TOKEN_HEADER to linkToken)

  private suspend fun quietly(block: suspend () -> Unit) {
    try {
      block()
    } catch (err: CancellationException) {
      throw err
    } catch (_: PinkieException) {
      // Best effort by contract.
    }
  }

  private inline fun <reified T> Reply.requireOk(): T {
    if (status in 200..299 && body != null) {
      return try {
        json.decodeFromJsonElement(kotlinx.serialization.serializer<T>(), body)
      } catch (_: IllegalArgumentException) {
        throw PinkieException("官方服务返回的内容不完整，请稍后再试。")
      }
    }
    val error = body?.get("error") as? JsonObject
    throw PinkieException(error.text("message") ?: "官方服务暂时不可用，请稍后再试。", signedOut = status == 401, code = error.text("code"))
  }

  private suspend fun call(
    path: String,
    method: String? = null,
    query: Pair<String, String>? = null,
    headers: Map<String, String> = emptyMap(),
    body: JsonObject? = null,
    http: OkHttpClient = client,
  ): Reply =
    withContext(Dispatchers.IO) {
      val url =
        base
          .newBuilder()
          .encodedPath(path)
          .apply { query?.let { addQueryParameter(it.first, it.second) } }
          .build()
      val effectiveMethod = method ?: if (body == null) "GET" else "POST"
      val request =
        Request
          .Builder()
          .url(url)
          .header("Accept", "application/json")
          .apply { headers.forEach { (name, value) -> header(name, value) } }
          .method(effectiveMethod, body?.toString()?.toRequestBody("application/json".toMediaType()))
          .build()
      val maxTries = if (effectiveMethod == "GET") 2 else 1
      for (attempt in 1..maxTries) {
        try {
          return@withContext http.newCall(request).execute().use { response ->
            Reply(response.code, runCatching { json.parseToJsonElement(response.body.string()) as? JsonObject }.getOrNull())
          }
        } catch (_: IOException) {
          if (!coroutineContext.isActive) throw CancellationException()
          if (attempt >= maxTries) {
            throw PinkieException("连不上官方服务，请检查网络后再试。")
          }
          if (retryDelayMs > 0L) delay(retryDelayMs)
        }
      }
      throw PinkieException("连不上官方服务，请检查网络后再试。")
    }
}

internal fun JsonObject?.text(key: String): String? = (this?.get(key) as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotEmpty() }

internal fun JsonObject?.flag(key: String): Boolean? = (this?.get(key) as? JsonPrimitive)?.booleanOrNull
