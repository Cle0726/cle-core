package ai.openclaw.app.pinkie.ui

import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.spring
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** A sheet being pulled down: where it is, and whether letting go now closes it. */
internal class SheetPull(
  private val scope: CoroutineScope,
  private val haptics: HapticFeedback,
  private val close: () -> Unit,
) : NestedScrollConnection {
  var offset by mutableFloatStateOf(0f)
    private set
  var height = 0f

  /** A sheet that goes back to what it grew from closes from where the finger left it. */
  var staysPut = false

  /** Closing was accepted; the sheet stays down while it goes. */
  var leaving = false
  private var armed = false
  private var moving: Job? = null

  val fraction: Float get() = if (height > 0f) (offset / height).coerceIn(0f, 1f) else 0f

  fun drag(by: Float) {
    moving?.cancel()
    offset = (offset + by).coerceAtLeast(0f)
    // One light tick each time the finger crosses the point of no return.
    val past = height > 0f && offset > height * CLOSE_AT
    if (past != armed) {
      armed = past
      haptics.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate)
    }
  }

  /** Opened again while it was still on its way out. */
  fun reset() {
    moving?.cancel()
    armed = false
    offset = 0f
  }

  /** The system back gesture leans the sheet down before it commits. */
  fun peek(progress: Float) {
    moving?.cancel()
    offset = height * CLOSE_AT * progress
  }

  fun settle(velocity: Float) {
    val away = velocity > FLING || (offset > height * CLOSE_AT && velocity > -FLING / 3)
    if (away) dismiss(velocity) else slide(0f, velocity)
  }

  fun dismiss() = dismiss(0f)

  private fun dismiss(velocity: Float) {
    slide(if (staysPut) offset else height, velocity) {
      close()
      // Still here means closing was refused; come back.
      delay(150)
      if (!leaving) {
        armed = false
        offset = 0f
      }
    }
  }

  private fun slide(
    to: Float,
    velocity: Float,
    then: suspend () -> Unit = {},
  ) {
    moving?.cancel()
    moving =
      scope.launch {
        animate(offset, to, velocity, spring(dampingRatio = 0.82f, stiffness = 420f, visibilityThreshold = 1f)) { value, _ -> offset = value.coerceAtLeast(0f) }
        then()
      }
  }

  // A list inside the sheet scrolls first; once it is at its top the pull moves the sheet.
  override fun onPreScroll(
    available: Offset,
    source: NestedScrollSource,
  ): Offset {
    if (source != NestedScrollSource.UserInput || offset <= 0f || available.y >= 0f) return Offset.Zero
    val used = available.y.coerceAtLeast(-offset)
    drag(used)
    return Offset(0f, used)
  }

  override fun onPostScroll(
    consumed: Offset,
    available: Offset,
    source: NestedScrollSource,
  ): Offset {
    if (source != NestedScrollSource.UserInput || available.y <= 0f) return Offset.Zero
    drag(available.y)
    return Offset(0f, available.y)
  }

  override suspend fun onPreFling(available: Velocity): Velocity {
    if (offset <= 0f) return Velocity.Zero
    settle(available.y)
    return available
  }

  private companion object {
    const val CLOSE_AT = 0.35f
    const val FLING = 1400f
  }
}

@Composable
internal fun rememberSheetPull(onClose: () -> Unit): SheetPull {
  val scope = rememberCoroutineScope()
  val haptics = LocalHapticFeedback.current
  val close by rememberUpdatedState(onClose)
  return remember(scope, haptics) { SheetPull(scope, haptics) { close() } }
}

/** A second-level page that follows the system back gesture and springs back if it is let go. */
@Composable
internal fun Modifier.swipeBack(
  enabled: Boolean = true,
  onBack: () -> Unit,
): Modifier {
  val progress = remember { Animatable(0f) }
  val back by rememberUpdatedState(onBack)
  val scope = rememberCoroutineScope()
  PredictiveBackHandler(enabled = enabled) { events ->
    try {
      events.collect { progress.snapTo(it.progress) }
      back()
    } catch (err: CancellationException) {
      scope.launch { progress.animateTo(0f, spring(dampingRatio = 0.8f)) }
      throw err
    }
  }
  return graphicsLayer {
    val p = progress.value
    translationX = p * 56.dp.toPx()
    scaleX = 1f - 0.08f * p
    scaleY = 1f - 0.08f * p
    alpha = 1f - 0.25f * p
    clip = p > 0f
    shape = RoundedCornerShape(28.dp * p)
  }
}
