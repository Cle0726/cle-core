package ai.openclaw.app.pinkie

import ai.openclaw.app.gateway.GatewayRequestOutcomeUnknown
import ai.openclaw.app.gateway.GatewayRequestRejected
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put

/** Only the receipt address is durable. Neither an excerpt nor a replayable task is stored. */
@Serializable
internal data class DshTicket(
  val id: String,
  val host: String,
  val title: String,
  val startedAt: Long = System.currentTimeMillis(),
) {
  fun valid() = System.currentTimeMillis() - startedAt in 0L..86_400_000L
}

internal class DshJob(
  val ticket: DshTicket,
  private val resume: Boolean,
) {
  private val ref = buildJsonObject { put("runId", ticket.id) }.toString()

  suspend fun acknowledge(request: suspend (String, String, Long) -> String) {
    try {
      request("pinkie.dsh.ack", ref, 5_000)
    } catch (cancelled: CancellationException) {
      throw cancelled
    } catch (_: Exception) {
      // Already saved on the phone. The unclaimed copy expires on the host.
    }
  }

  suspend fun run(
    child: PhoneWorker,
    task: ComputerTaskRequest,
    request: suspend (String, String, Long) -> String,
    progress: (String) -> Unit,
  ): WorkReceipt {
    val unknown = WorkReceipt("暂未收到文稿，重连后再查。", ComputerResult.OFFLINE, pending = true)
    val failed = WorkReceipt("未能生成文稿，请检查电脑的 DSH 执行端。", ComputerResult.FAILED)
    var submit = !resume
    var stopped = false
    var recovered = false
    progress(if (resume) "正在取回文稿" else "正在派发")
    try {
      for (attempt in 0..64) {
        val cancel = child.stopping && !stopped
        if (cancel && submit) return WorkReceipt("未派出。", ComputerResult.STOPPED)
        val method =
          when {
            submit -> "submit"
            cancel -> "cancel"
            else -> "status"
          }
        val params =
          if (submit) {
            check(ticket.id == child.id)
            buildJsonObject {
              put("runId", ticket.id)
              put("sessionKey", child.key)
              put("kind", task.engine)
              put("message", task.prompt)
            }.toString()
          } else {
            ref
          }
        val raw =
          try {
            request("pinkie.dsh.$method", params, 10_000)
          } catch (_: GatewayRequestOutcomeUnknown) {
            // The socket may still be alive. Reconcile once; never resend a possibly applied write.
            if (recovered) return unknown
            recovered = true
            submit = false
            if (cancel) stopped = true
            progress("正在核对进度")
            delay(450)
            continue
          }
        submit = false
        if (cancel) stopped = true
        val row = Json.parseToJsonElement(raw).jsonObject

        fun field(name: String) = (row[name] as? JsonPrimitive)?.contentOrNull
        if (field("engine") != "dsh" || field("runId") != ticket.id) return unknown
        when (field("status")) {
          "done" -> {
            val text = field("text")?.takeIf { it.isNotBlank() && it.length <= 1500 } ?: return failed
            return WorkReceipt(text, ComputerResult.REPLIED, archived = true)
          }
          "failed", "interrupted" -> return failed.copy(archived = true)
          "stopped" -> return WorkReceipt("任务已停止。", ComputerResult.STOPPED, archived = true)
          "unknown", "acknowledged" -> return WorkReceipt("未找到待收文稿，没有重新执行。", ComputerResult.FAILED)
          "running" -> {
            progress(
              when (field("stage")) {
                "writing" -> "正在撰写"
                "saving" -> "正在保存"
                "stopping" -> "正在停止"
                else -> "正在准备"
              },
            )
            if (method == "status") delay(150)
          }
          else -> return unknown
        }
      }
    } catch (cancelled: CancellationException) {
      throw cancelled
    } catch (_: GatewayRequestRejected) {
      if (submit) return failed
    } catch (_: Exception) {
      // No chat.send fallback after an uncertain response.
    }
    return unknown
  }
}
