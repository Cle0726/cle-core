package ai.openclaw.app.pinkie

/** Longest side and JPEG quality to ask the computer for. */
internal data class PictureAsk(
  val maxEdge: Int,
  val quality: Int,
)

/**
 * Picks the size of the full-screen picture: sharper while zoomed in, one step smaller while pictures
 * arrive slowly. Zoomed and unzoomed are judged apart, so a slow sharp picture does not blur the
 * ordinary view.
 */
internal class PinkiePictureQuality {
  companion object {
    const val SLOW_MS = 1_500L
    const val FAST_MS = 600L
    private const val SLOW_RUN = 2
    private const val FAST_RUN = 4

    /** Whether the finger zoom is close enough to need the sharp picture; the gap keeps a pinch from flapping. */
    fun closeUp(
      was: Boolean,
      zoom: Float,
    ): Boolean = if (was) zoom > 1.15f else zoom >= 1.4f
  }

  private class Pace {
    var slow = false
    private var slowInARow = 0
    private var fastInARow = 0

    fun took(ms: Long) {
      slowInARow = if (ms >= SLOW_MS) slowInARow + 1 else 0
      fastInARow = if (ms <= FAST_MS) fastInARow + 1 else 0
      if (slowInARow >= SLOW_RUN) slow = true
      if (fastInARow >= FAST_RUN) slow = false
    }
  }

  private val normal = Pace()
  private val close = Pace()

  /** [ms] runs from asking to the picture arriving, with no wait for the screen to change in it. */
  fun arrived(
    ms: Long,
    zoomed: Boolean,
  ) = (if (zoomed) close else normal).took(ms)

  fun fullScreen(zoomed: Boolean): PictureAsk =
    when {
      !zoomed -> if (normal.slow) PictureAsk(960, 50) else PictureAsk(1280, 60)
      normal.slow || close.slow -> PictureAsk(1280, 60)
      else -> PictureAsk(1920, 60)
    }
}
