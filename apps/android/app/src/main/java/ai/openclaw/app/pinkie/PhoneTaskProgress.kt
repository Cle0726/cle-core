package ai.openclaw.app.pinkie

/** The newest task of one conversation, as the computer reports it. */
data class PhoneTask(
  val id: String,
  /** "running", "done" or "stopped". */
  val state: String,
  val stage: String = "",
  val steps: Int = 0,
  val failed: Int = 0,
  val hasWork: Boolean = false,
)

/** What the page knows at this moment. */
data class PhoneScene(
  /** The conversation is still waiting for its reply to finish. */
  val pending: Boolean,
  /** Some of that reply's text is already on screen. */
  val replying: Boolean,
  /** Someone has taken over the computer. */
  val takenOver: Boolean,
  val foreground: Boolean,
  val connected: Boolean,
)

data class PhoneTaskStatus(
  /** One short line about the task, or null when there is nothing to say. */
  val text: String?,
  /** The chat may show [text] where the reply will go; false once the reply's text starts. */
  val inReply: Boolean,
  /** Ask the computer again after this long; null means don't. */
  val refreshAfterMs: Long?,
)

private const val EVERY_MS = 3_000L
private const val SLOWEST_MS = 30_000L
private const val TRIES = 3

/**
 * The one rule the task page and the chat share: what a task is doing and when to ask about it again.
 * It holds no timer and sends nothing. The page waits [PhoneTaskStatus.refreshAfterMs], calls
 * [requested], and hands the outcome back with the [generation] it asked in.
 */
data class PhoneTaskProgress(
  val session: String,
  val generation: Int = 0,
  val task: PhoneTask? = null,
  val failures: Int = 0,
  private val ended: Set<String> = emptySet(),
  private val due: Boolean = true,
  private val asking: Boolean = false,
) {
  /** Another conversation on screen: nothing from the old one carries over. */
  fun opened(session: String): PhoneTaskProgress = if (session == this.session) this else PhoneTaskProgress(session, generation + 1)

  /** The link dropped and came back: what was asked over the old one is no longer awaited. */
  fun reconnected(): PhoneTaskProgress = copy(generation = generation + 1, failures = 0, due = true, asking = false)

  /** Ask once more: back on screen, a message sent, a reply finished, or a tap on refresh. */
  fun poke(): PhoneTaskProgress = copy(failures = 0, due = true)

  fun requested(): PhoneTaskProgress = copy(due = false, asking = true)

  fun received(
    generation: Int,
    latest: PhoneTask?,
  ): PhoneTaskProgress {
    if (generation != this.generation) return this
    val answered = copy(failures = 0, asking = false)
    // An end is final: a "running" that comes late for the same task changes nothing.
    if (latest?.state == "running" && latest.id in ended) return answered
    val over = latest?.takeIf { it.state == "done" || it.state == "stopped" }
    return answered.copy(task = latest, ended = ended + listOfNotNull(over?.id))
  }

  fun failed(generation: Int): PhoneTaskProgress = if (generation != this.generation) this else copy(failures = failures + 1, due = true, asking = false)

  /** The page dropped the request itself, by leaving or going to the background. */
  fun cancelled(generation: Int): PhoneTaskProgress = if (generation != this.generation) this else copy(due = true, asking = false)

  fun status(scene: PhoneScene): PhoneTaskStatus {
    val active = scene.pending || task?.state == "running"
    return PhoneTaskStatus(
      text = text(scene, active),
      inReply = scene.pending && !scene.replying && scene.connected && !scene.takenOver,
      refreshAfterMs = wait(scene, active),
    )
  }

  // While a message waits, whatever ended before it is not its outcome.
  private fun text(
    scene: PhoneScene,
    active: Boolean,
  ): String? =
    when {
      active && !scene.connected -> "电脑未连接"
      active && scene.takenOver -> "电脑接管中"
      failures >= TRIES && (active || task == null) -> "暂时读不到进度"
      task?.state == "running" -> task.stage.trim().ifEmpty { working(task.steps) }
      scene.pending -> if (scene.replying) null else working(0)
      task?.state == "done" -> ending(task)
      task?.state == "stopped" -> "已停止"
      else -> null
    }

  private fun working(steps: Int): String = if (steps > 0) "正在处理 · 已做 $steps 步" else "正在处理"

  // "有作品" and no more: a finished task says nothing about whether a file can be opened yet.
  private fun ending(task: PhoneTask): String =
    listOfNotNull(
      "已完成",
      "${task.failed} 步失败".takeIf { task.failed > 0 },
      "有作品".takeIf { task.hasWork },
    ).joinToString(" · ")

  private fun wait(
    scene: PhoneScene,
    active: Boolean,
  ): Long? {
    if (!scene.foreground || !scene.connected || asking || !(due || active)) return null
    if (failures == 0) return if (due) 0L else EVERY_MS
    // Nothing known to be going on: stop after a few tries and wait to be poked.
    if (!active && failures >= TRIES) return null
    return minOf(EVERY_MS shl minOf(failures, 4), SLOWEST_MS)
  }
}
