package ai.openclaw.app.pinkie.ui

import kotlin.math.abs

internal const val INK_HOLD_MS = 700L
internal const val INK_FIRST_BEAT_MS = 480L
internal const val INK_FIRST_PHASE = 0.29f
private const val RETRACT_MS = 240f
private const val WRITE_MS = 340f
private const val TRAVEL = 0.22f

// Even one delayed frame must not jump over the entire travel through the knot (128 ms).
private const val MAX_FRAME_MS = 96f

internal data class InkTitle(
  val picture: Signature,
  val caption: String = picture.label.takeUnless { picture == Signature.Name }.orEmpty(),
  val cue: InkCue = inkCue(picture, null),
)

/** Zero is the common ribbon knot. A caption at +1 is below its slot, -1 above it. */
internal data class InkFrame(
  val title: InkTitle,
  val progress: Float = 1f,
  val captionY: Float = 0f,
) {
  val captionAlpha: Float get() = 1f - abs(captionY)
  val travel: Float get() = inkEase(progress / TRAVEL)
  val drawn: Float get() = ((progress - TRAVEL) / (1f - TRAVEL)).coerceIn(0f, 1f)
  val trail: Float get() = 1f - inkEase(drawn / 0.46f)
  val rest: Float get() = if (title.picture == Signature.Name) inkEase(progress) else 0f
}

internal fun inkEase(t: Float): Float = t.coerceIn(0f, 1f).let { it * it * (3f - 2f * it) }

/** One reversible path per picture. Only change pictures at the knot, where all paths agree. */
private class InkChange(
  val from: InkFrame,
  val to: InkTitle,
) {
  private val samePicture = from.title.picture == to.picture
  private val outMs =
    when {
      from.title == to -> 0f
      samePicture -> 120f * from.captionAlpha
      else -> RETRACT_MS * from.progress
    }
  private val start = if (samePicture) from.progress else 0f
  private val enterY = if (from.title == to) from.captionY else 1f
  val duration = outMs + maxOf(WRITE_MS * (1f - start), 160f * abs(enterY))

  fun withdrawing(ms: Float) = ms < outMs

  fun at(ms: Float): InkFrame {
    if (ms <= 0f) return from
    if (ms >= duration) return InkFrame(to)
    if (withdrawing(ms)) {
      val t = ms / outMs
      // If interrupted while rising, back down instead of flashing through full opacity.
      val exit = if (from.captionY > 0f) 1f else -1f
      return from.copy(
        progress = if (samePicture) start else from.progress * (1f - t),
        captionY = from.captionY + (exit - from.captionY) * inkEase(t),
      )
    }
    val t = (ms - outMs) / (duration - outMs)
    return InkFrame(to, start + (1f - start) * t, enterY * (1f - inkEase(t)))
  }
}

/** The caller supplies monotonic time. Resting stages need at most one wake-up, never a frame loop. */
internal class InkStage(
  initial: InkTitle,
) {
  var frame = InkFrame(initial)
    private set

  private var latest = initial
  private var change: InkChange? = null
  private var elapsed = 0f
  private var holdUntil = 0L

  val moving: Boolean get() = change != null
  val wakeAt: Long? get() = holdUntil.takeIf { !moving && latest != frame.title }

  // Only the first beat bypasses the retract/write queue. A fast response must
  // not replace the entire thinking stroke while the previous name is retracting.
  fun present(
    title: InkTitle,
    now: Long,
    reduced: Boolean = false,
  ) {
    if (!reduced && title.picture.busy && !latest.picture.busy) {
      latest = title
      change = null
      elapsed = 0f
      frame = InkFrame(title)
      holdUntil = now + INK_FIRST_BEAT_MS
    } else {
      request(title, now, reduced || title.picture == Signature.Control || title.picture == Signature.Stopped)
    }
  }

  fun request(
    title: InkTitle,
    now: Long,
    reduced: Boolean = false,
  ) {
    latest = title
    if (reduced) {
      frame = InkFrame(title)
      change = null
      holdUntil = 0L
      return
    }
    val active = change
    if (title == (active?.to ?: frame.title)) return
    // During withdrawal we can still skip a short-lived destination without undoing any ink.
    if (!title.picture.urgent) {
      if (active != null && (active.to.picture.urgent || !active.withdrawing(elapsed))) return
      if (now < holdUntil) return
    }
    val leaving = active != null && active.withdrawing(elapsed) && active.to.picture != frame.title.picture
    if (active != null && leaving && title.picture != frame.title.picture) {
      change = InkChange(active.from, title)
      return
    }
    change = InkChange(frame, title)
    elapsed = 0f
  }

  fun advanceFrame(
    deltaMs: Float,
    now: Long,
  ) = advance(deltaMs.coerceIn(0f, MAX_FRAME_MS), now)

  fun advance(
    deltaMs: Float,
    now: Long,
  ) {
    val active = change
    if (active == null) {
      request(latest, now)
      return
    }
    elapsed += deltaMs
    frame = active.at(elapsed)
    if (elapsed >= active.duration) {
      change = null
      holdUntil = now + INK_HOLD_MS
    }
  }

  fun scrub(progress: Float) {
    frame = InkFrame(InkTitle(Signature.Name), progress)
    change = InkChange(frame, latest)
    elapsed = 0f
    holdUntil = 0L
  }
}
