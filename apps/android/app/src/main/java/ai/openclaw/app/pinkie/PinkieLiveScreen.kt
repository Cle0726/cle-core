package ai.openclaw.app.pinkie

import ai.openclaw.app.gateway.GatewayRequestRejected
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.Base64

/** One picture of the computer's screen. */
class PinkieFrame(
  val id: String,
  val jpeg: ByteArray,
  val width: Int,
  val height: Int,
  val desktop: Boolean = true,
)

@Serializable
data class PinkieLiveState(
  val rev: Long = 0,
  /** The computer allows this phone to look and take over. */
  val available: Boolean = false,
  /** Set while Pinkie is operating the computer; the floating window follows this. */
  val working: Working? = null,
  val control: Control? = null,
) {
  @Serializable
  data class Working(
    val tool: String = "",
    val session: String = "",
    val since: Long = 0,
    val step: String = "",
  )

  @Serializable
  data class Control(
    val mine: Boolean = false,
    val name: String = "",
    val since: Long = 0,
  )
}

enum class PinkieViewSize(
  internal val maxEdge: Int,
  internal val quality: Int,
) {
  /** Floating window. */
  SMALL(640, 50),

  /** Full screen, sharp enough to read and tap. */
  FULL(1280, 60),
}

/**
 * Watches one connected computer and hands input over while the user is in control.
 * [request] sends an operator RPC and returns its JSON payload.
 */
class PinkieLiveScreen(
  private val request: suspend (method: String, paramsJson: String, timeoutMs: Long) -> String,
) {
  private companion object {
    const val FRAME_WAIT_MS = 8_000L
    const val STATUS_WAIT_MS = 20_000L
    const val NETWORK_SLACK_MS = 12_000L
    const val RETRY_MS = 2_000L
  }

  private val json =
    Json {
      ignoreUnknownKeys = true
      coerceInputValues = true
    }
  private val pictures = PinkiePictureQuality()

  /** Milliseconds that only go forward; tests supply their own. */
  internal var clock: () -> Long = { System.nanoTime() / 1_000_000 }
  private val _state = MutableStateFlow(PinkieLiveState())
  val state: StateFlow<PinkieLiveState> = _state.asStateFlow()
  private val _frame = MutableStateFlow<PinkieFrame?>(null)
  val frame: StateFlow<PinkieFrame?> = _frame.asStateFlow()
  private val _problem = MutableStateFlow<String?>(null)
  val problem: StateFlow<String?> = _problem.asStateFlow()

  /** Another computer, or none: nothing of the last one's screen may stay up. */
  fun clear() {
    _state.value = PinkieLiveState()
    _frame.value = null
    _problem.value = null
  }

  /** Follows whether Pinkie is using the computer. Runs until cancelled; cheap enough to keep on. */
  suspend fun followState() =
    repeating {
      val reply =
        call("status", STATUS_WAIT_MS) {
          put("rev", _state.value.rev)
          put("waitMs", STATUS_WAIT_MS)
        }
      _state.value = json.decodeFromJsonElement(PinkieLiveState.serializer(), reply)
    }

  /**
   * Streams pictures while the caller keeps collecting, i.e. only while a window is on screen.
   * [gapMs] slows a glance that stays open, such as the home card: a busy screen would otherwise
   * send several pictures a second for as long as the app is open. [zoomed] asks for a sharper full
   * screen picture while the finger zoom is close up.
   */
  suspend fun followScreen(
    size: PinkieViewSize,
    gapMs: Long = 0,
    focus: Boolean = false,
    zoomed: Boolean = false,
  ) {
    val full = size == PinkieViewSize.FULL
    // The full screen first asks without waiting: how long that takes says how fast pictures arrive.
    var waitMs = if (full) 0L else FRAME_WAIT_MS
    repeating {
      val ask = if (full) pictures.fullScreen(zoomed) else PictureAsk(size.maxEdge, size.quality)
      val timed = full && waitMs == 0L
      val asked = clock()
      val reply =
        try {
          call("frame", FRAME_WAIT_MS) {
            _frame.value?.let { put("after", it.id) }
            put("source", if (focus && _state.value.control == null) "focus" else "desktop")
            put("maxEdge", ask.maxEdge)
            put("quality", ask.quality)
            put("waitMs", waitMs)
          }
        } catch (err: CancellationException) {
          throw err
        } catch (err: Exception) {
          // A picture that never made it counts as slow too.
          val spent = clock() - asked
          if (timed && spent >= PinkiePictureQuality.SLOW_MS) pictures.arrived(spent, zoomed)
          throw err
        }
      val data = reply.text("data")
      if (timed && data != null) pictures.arrived(clock() - asked, zoomed)
      // Nothing new yet: wait on the computer for the screen to change, then go back to timing.
      if (full) waitMs = if (timed && data == null) FRAME_WAIT_MS else 0L
      if (data != null && (_state.value.control == null || (reply.text("source") ?: "desktop") == "desktop")) {
        _frame.value =
          PinkieFrame(
            id = reply.text("id").orEmpty(),
            jpeg = Base64.getDecoder().decode(data),
            width = reply.text("width")?.toIntOrNull() ?: 0,
            desktop = (reply.text("source") ?: "desktop") == "desktop",
            height = reply.text("height")?.toIntOrNull() ?: 0,
          )
        delay(gapMs)
      }
    }
  }

  suspend fun takeOver() {
    if (_frame.value?.desktop == false) _frame.value = null
    control("take")
  }

  suspend fun handBack() = control("release")

  private suspend fun control(action: String) {
    _state.value = json.decodeFromJsonElement(PinkieLiveState.serializer(), call("control") { put("action", action) })
  }

  suspend fun send(input: PinkieInput) {
    call("input") { input.fields.forEach { (name, value) -> put(name, value) } }
  }

  private suspend fun repeating(step: suspend () -> Unit) {
    while (true) {
      try {
        step()
        _problem.value = null
      } catch (err: CancellationException) {
        throw err
      } catch (err: Exception) {
        _problem.value = (err as? PinkieException)?.message ?: "画面断开了，正在重连。"
        delay(RETRY_MS)
      }
    }
  }

  private suspend fun call(
    method: String,
    waitMs: Long = 0,
    params: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit,
  ): JsonObject {
    val payload =
      try {
        request("pinkie.live.$method", buildJsonObject(params).toString(), waitMs + NETWORK_SLACK_MS)
      } catch (err: GatewayRequestRejected) {
        throw PinkieException(err.gatewayError.message)
      }
    return json.parseToJsonElement(payload) as? JsonObject ?: throw PinkieException("电脑返回的内容不完整。")
  }
}
