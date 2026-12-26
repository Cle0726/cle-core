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

/** Not written yet: the tests come first. */
data class PhoneTaskProgress(
  val session: String,
  val generation: Int = 0,
) {
  fun opened(session: String): PhoneTaskProgress = this

  fun reconnected(): PhoneTaskProgress = this

  fun poke(): PhoneTaskProgress = this

  fun requested(): PhoneTaskProgress = this

  fun received(
    generation: Int,
    latest: PhoneTask?,
  ): PhoneTaskProgress = this

  fun failed(generation: Int): PhoneTaskProgress = this

  fun cancelled(generation: Int): PhoneTaskProgress = this

  fun status(scene: PhoneScene): PhoneTaskStatus = PhoneTaskStatus(null, false, null)
}
