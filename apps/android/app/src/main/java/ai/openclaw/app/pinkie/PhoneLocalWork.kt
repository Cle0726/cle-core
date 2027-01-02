package ai.openclaw.app.pinkie

import ai.openclaw.app.pinkie.todo.PhoneTodos
import ai.openclaw.app.pinkie.todo.streamingReply
import ai.openclaw.app.pinkie.todo.visibleReply
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.util.UUID
import kotlin.coroutines.coroutineContext

/** The handset worker gets one payload, not a chat controller or an accumulated message list. */
internal class PhoneLocalWork(
  private val scope: CoroutineScope,
) {
  private val _reading = MutableStateFlow<String?>(null)
  val reading = _reading.asStateFlow()
  private var job: Job? = null

  @Synchronized
  fun read(
    input: suspend () -> List<DirectChatTurn>,
    failure: String,
    stream: suspend (List<DirectChatTurn>, (String) -> Unit) -> String,
    report: (String, String, String) -> Unit,
  ): Boolean {
    if (job != null) return false
    val id = UUID.randomUUID().toString()
    _reading.value = id
    val child =
      scope.launch(start = CoroutineStart.LAZY) {
        val partial = StringBuilder()
        val answer =
          try {
            val turns = input()
            coroutineContext.ensureActive()
            val body = stream(turns) { partial.append(it) }
            coroutineContext.ensureActive()
            streamingReply(body.ifBlank { partial.toString() }).trim()
          } catch (cancelled: CancellationException) {
            throw cancelled
          } catch (_: Exception) {
            ""
          }
        if (_reading.value == id) {
          report(id, answer.ifEmpty { failure }, if (answer.isBlank()) "error" else "final")
        }
      }
    job = child
    child.invokeOnCompletion {
      synchronized(this) {
        if (job === child) {
          job = null
          _reading.value = null
        }
      }
    }
    child.start()
    return true
  }

  @Synchronized
  fun cancel() {
    val old = job
    job = null
    _reading.value = null
    old?.cancel()
  }
}

internal data class CalendarDraft(
  val title: String,
  val begin: Long,
  val end: Long,
)

/** Native effects are short, one-shot jobs. They never open a model session or retain text. */
internal class LocalAction {
  val id = UUID.randomUUID().toString()
  private var used = false

  @Synchronized
  private fun claim() {
    check(!used)
    used = true
  }

  fun calendar(
    title: String,
    review: NoticeReview,
    now: Long = System.currentTimeMillis(),
  ): CalendarDraft {
    claim()
    review.reminder(0, now)
    val clean = title.trim()
    if (clean.isEmpty() || clean.length > 80 || clean.any { it.isISOControl() }) throw PinkieException("请核对活动名称。")
    return CalendarDraft(clean, review.due, Math.addExact(review.due, 3_600_000L))
  }

  fun saveNotice(
    todos: PhoneTodos,
    title: String,
    review: NoticeReview,
    minutes: Int,
  ): Boolean {
    claim()
    val reminders = review.reminder(minutes, System.currentTimeMillis())
    return todos.add(title, review.due, timed = true, remind = reminders).before == null
  }

  fun settle(
    user: String,
    reply: String,
    memories: LocalMemory?,
    todos: PhoneTodos?,
  ): String {
    claim()

    fun apply(text: String) = todos?.keepFrom(text) ?: visibleReply(text)
    return memories?.finish(user, reply, ::apply) ?: apply(reply)
  }
}
