package ai.openclaw.app.pinkie.ui

// How one signature picture gives way to the next. The pen never leaves the paper empty:
// the old picture stays whole until the new one has been drawing for a moment, then drains
// while the new one goes on. A change in the middle of a change carries on from the frame
// that is on screen. The same numbers are in the iOS app.

/** A picture must have been drawing this long before the ones under it start to leave. */
internal const val INK_HOLD_MS = 160f
internal const val INK_FADE_MS = 360f

/** A picture that takes over starts its pen this far along, reached within [INK_CATCH_MS]. */
private const val INK_LEAD_MS = 420f
private const val INK_CATCH_MS = 300f

internal data class InkLayer(
  val id: Int,
  val frame: Signature,
  val born: Float,
  val retired: Float? = null,
  val lead: Float = 0f,
)

private fun smooth(t: Float): Float = t.coerceIn(0f, 1f).let { it * it * (3f - 2f * it) }

/** How far into its drawing a layer is. */
internal fun inkTime(
  layer: InkLayer,
  now: Float,
): Float {
  val age = (now - layer.born).coerceAtLeast(0f)
  return age + layer.lead * smooth(age / INK_CATCH_MS)
}

/** A layer leaves once a later one has lasted long enough to be seen. */
internal fun inkOpacity(
  layers: List<InkLayer>,
  index: Int,
  now: Float,
): Float {
  for (later in index + 1 until layers.size) {
    val next = layers[later]
    if ((next.retired ?: now) - next.born >= INK_HOLD_MS) {
      return 1f - smooth((now - next.born - INK_HOLD_MS) / INK_FADE_MS)
    }
  }
  return 1f
}

internal fun inkPrune(
  layers: List<InkLayer>,
  now: Float,
): List<InkLayer> {
  val kept = layers.filterIndexed { index, _ -> inkOpacity(layers, index, now) > 0f }
  return if (kept.size == layers.size) layers else kept
}

internal fun inkArrive(
  layers: List<InkLayer>,
  frame: Signature,
  now: Float,
): List<InkLayer> {
  val top = layers.last()
  if (top.frame == frame) return layers
  val retired = layers.map { if (it.retired == null) it.copy(retired = now) else it }
  return inkPrune(retired + InkLayer(top.id + 1, frame, now, lead = INK_LEAD_MS), now)
}
