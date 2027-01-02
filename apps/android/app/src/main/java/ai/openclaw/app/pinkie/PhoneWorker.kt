package ai.openclaw.app.pinkie

import ai.openclaw.app.gateway.GatewayRequestOutcomeUnknown
import ai.openclaw.app.gateway.GatewayRequestRejected
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

internal data class WorkReceipt(
  val text: String,
  val result: ComputerResult,
  val archived: Boolean = false,
  val pending: Boolean = false,
)

/** One dispatch owns a fresh internal session. The user room is never a write/stop/archive target. */
internal class PhoneWorker(
  parent: String,
  private val request: suspend (String, String, Long) -> String,
) {
  val id = UUID.randomUUID().toString()
  private val agent = parent.split(':').getOrNull(1)?.takeIf { it.matches(Regex("[a-zA-Z0-9_-]+")) } ?: "main"
  private val scope =
    parent.removePrefix("agent:$agent:").takeIf {
      it.matches(Regex("pinkie-phone(?:-[a-fA-F0-9-]{36})?"))
    } ?: "pinkie-phone"
  val key = "agent:$agent:subagent:$scope:work-$id"
  private val consumed = AtomicBoolean(false)

  @Volatile var stopping = false
    private set

  fun stop() {
    stopping = true
  }

  private suspend fun call(
    method: String,
    fields: JsonObject,
    timeout: Long = 15_000L,
  ): JsonObject = Json.parseToJsonElement(request(method, fields.toString(), timeout)).jsonObject

  private fun JsonObject.string(name: String): String? = (get(name) as? JsonPrimitive)?.contentOrNull

  private suspend fun readReply(): String? {
    val answer =
      call(
        "chat.history",
        buildJsonObject {
          put("sessionKey", key)
          put("limit", 12)
        },
      )
    val messages = answer["messages"] as? JsonArray ?: return null
    val row = messages.filterIsInstance<JsonObject>().lastOrNull { it.string("role") == "assistant" } ?: return null
    if (row.string("stopReason") in setOf("error", "aborted", "toolUse", "tool_calls")) return null
    val content = row["content"]
    val reply =
      when (content) {
        is JsonPrimitive -> content.contentOrNull
        is JsonArray ->
          content
            .filterIsInstance<JsonObject>()
            .filter { it.string("type") == "text" }
            .mapNotNull { it.string("text") }
            .joinToString("\n")
        else -> null
      }
    return reply?.trim()?.takeIf { it.isNotEmpty() && it != "NO_REPLY" }
  }

  // agent.wait can finish just before the gateway clears its active-run guard.
  // Retry only that explicit refusal; never replay the execution or a lost acknowledgement.
  private suspend fun archive(): Boolean {
    val params =
      buildJsonObject {
        put("key", key)
        put("archived", true)
      }
    for (attempt in 0..2) {
      try {
        return call("sessions.patch", params, 5_000L)["ok"] == JsonPrimitive(true)
      } catch (error: GatewayRequestRejected) {
        if (error.gatewayError.message != "Cannot archive a session with an active run." || attempt == 2) return false
        delay(350L * (attempt + 1))
      }
    }
    return false
  }

  suspend fun run(
    prompt: String,
    progress: suspend (String) -> Unit,
  ): WorkReceipt {
    check(consumed.compareAndSet(false, true))
    if (stopping) return WorkReceipt("未派出。", ComputerResult.STOPPED)
    val uncertain = WorkReceipt("暂未确认执行结果，没有自动重发。", ComputerResult.FAILED)
    var terminal = false
    var receipt = uncertain
    try {
      progress("正在派发")
      if (stopping) return WorkReceipt("未派出。", ComputerResult.STOPPED)
      val ack =
        call(
          "chat.send",
          buildJsonObject {
            put("sessionKey", key)
            put("message", prompt)
            put("deliver", false)
            put("idempotencyKey", id)
          },
        )
      if (ack.string("runId") != id || ack.string("status") !in setOf("started", "in_flight", "ok")) return uncertain
      var stopSent = false
      var rechecked = false
      for (attempt in 0 until 150) {
        if (stopping && !stopSent) {
          progress("正在请求停止")
          call(
            "chat.abort",
            buildJsonObject {
              put("sessionKey", key)
              put("runId", id)
            },
          )
          stopSent = true
        }
        progress(if (stopSent) "等待停止确认" else "电脑处理中")
        val state =
          try {
            call(
              "agent.wait",
              buildJsonObject {
                put("runId", id)
                put("timeoutMs", 4_000)
              },
              15_000L,
            )
          } catch (_: GatewayRequestOutcomeUnknown) {
            // A cold desktop can stall the first wait. The accepted job is still running.
            if (rechecked) return uncertain
            rechecked = true
            delay(450)
            continue
          }
        if (state.string("runId") != id) return uncertain
        val status = state.string("status")
        val stopped = state.string("stopReason") in setOf("rpc", "stop", "aborted")
        if (status == "timeout" && !stopped && state.string("endedAt") == null) {
          delay(250)
          continue
        }
        if (status !in setOf("ok", "error", "timeout")) return uncertain
        terminal = true
        if (stopped) {
          receipt = WorkReceipt("任务已停止。", ComputerResult.STOPPED)
        } else if (status != "ok") {
          receipt = WorkReceipt("这次执行没有完成。", ComputerResult.FAILED)
        } else {
          progress("正在收取结果")
          for (read in 0..2) {
            if (read > 0) delay(500L * read)
            val text = readReply() ?: continue
            receipt = WorkReceipt(text, ComputerResult.forReply(text))
            break
          }
        }
        break
      }
    } catch (cancelled: CancellationException) {
      throw cancelled
    } catch (_: Exception) {
      // A lost acknowledgement is not permission to send the task a second time.
    }
    if (!terminal) return uncertain
    // Only the internally generated key can reach this call. Preserve the archived transcript.
    return try {
      progress("正在归档")
      receipt.copy(archived = archive())
    } catch (cancelled: CancellationException) {
      throw cancelled
    } catch (_: Exception) {
      receipt
    }
  }
}

internal data class DispatchedComputerTask(
  val id: String,
  val title: String,
  val status: String,
)

/** Scoped to the direct chat rather than a screen. The normal chat controller stays untouched. */
internal class PhoneDispatch(
  private val scope: CoroutineScope,
) {
  private val _task = MutableStateFlow<DispatchedComputerTask?>(null)
  val task = _task.asStateFlow()

  @Volatile private var worker: PhoneWorker? = null

  @Volatile private var settled: String? = null

  fun ownsReceipt(key: String?): Boolean = key != null && key == settled

  private var job: Job? = null
  private val _plan = MutableStateFlow<PinkieWorkPlan?>(null)
  val plan = _plan.asStateFlow()

  @Synchronized
  fun start(
    task: ComputerTaskRequest,
    parent: String,
    connected: () -> Boolean,
    request: suspend (String, String, Long) -> String,
    inbox: PinkieDirectChat? = null,
    host: String? = null,
    resume: DshTicket? = null,
    reply: (String, WorkReceipt) -> Unit,
  ): Boolean {
    if (worker != null || !connected()) return false
    val checked: suspend (String, String, Long) -> String = { method, params, timeout ->
      check(connected())
      request(method, params, timeout).also { check(connected()) }
    }
    val child = PhoneWorker(parent, checked)
    val document =
      if (task.engine != null || resume != null) {
        if (host.isNullOrBlank() || inbox == null) return false
        val ticket = resume ?: DshTicket(child.id, host, task.title)
        if (resume != null) {
          if (inbox.pendingDsh(host) != ticket) return false
        } else if (!inbox.reserveDsh(ticket)) {
          return false
        }
        DshJob(ticket, resume != null)
      } else {
        null
      }
    worker = child
    settled = null
    _plan.value = null
    val receiptId = document?.ticket?.id ?: child.id
    _task.value = DispatchedComputerTask(receiptId, task.title, "正在派发")
    job =
      scope.launch {
        val plans = PinkieWorkPlanStore(checked)
        try {
          val receipt =
            if (document != null) {
              document.run(child, task, checked) { status ->
                if (worker === child) _task.value = _task.value?.copy(status = status)
              }
            } else {
              child.run(task.prompt) { status ->
                if (worker === child) _task.value = _task.value?.copy(status = status)
                if (!child.stopping && (status == "电脑处理中" || status == "正在收取结果")) {
                  plans.refresh(child.key)
                  if (worker === child) _plan.value = plans.plan.value
                }
              }
            }
          if (worker === child && connected()) {
            settled = receiptId + ":worker"
            if (document == null) {
              reply(child.id, receipt)
            } else if (inbox?.receiveDsh(document.ticket, receipt) == true && receipt.archived) {
              document.acknowledge(checked)
            }
          }
        } finally {
          synchronized(this@PhoneDispatch) {
            if (worker === child) {
              worker = null
              job = null
              _task.value = null
            }
          }
        }
      }
    return true
  }

  @Synchronized
  fun stop() {
    worker?.stop()
    _task.value = _task.value?.copy(status = "正在请求停止")
  }

  @Synchronized
  fun detach() {
    worker = null
    settled = null
    job?.cancel()
    job = null
    _task.value = null
    _plan.value = null
  }
}
