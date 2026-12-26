package ai.openclaw.app.pinkie.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned

// One scene, one handoff. Keep geometry only, never a snapshot of the sign-in surface.
internal class LetterFlight {
  var from: Rect? = null
}

internal val LocalLetter = staticCompositionLocalOf { LetterFlight() }

internal fun titleRatio(
  from: Float,
  to: Float,
): Float = if (to > 0f) (from / to).coerceIn(1f, 2.85f) else 1f

@Composable
internal fun Modifier.launchLetter(): Modifier {
  val letter = LocalLetter.current
  val start = remember { letter.from } ?: return this
  val left = remember { Animatable(1f) }
  var target by remember { mutableStateOf<Rect?>(null) }
  LaunchedEffect(target) {
    if (target != null) {
      letter.from = null
      left.animateTo(0f, tween(660, easing = CubicBezierEasing(0.43f, 0.02f, 0.16f, 1f)))
    }
  }
  return onGloballyPositioned {
    if (target == null) target = it.boundsInWindow()
  }.graphicsLayer {
    val end = target
    if (end == null) {
      alpha = 0f
    } else {
      alpha = 1f
      val scale = 1f + (titleRatio(start.height, end.height) - 1f) * left.value
      scaleX = scale
      scaleY = scale
      translationX = (start.center.x - end.center.x) * left.value
      translationY = (start.center.y - end.center.y) * left.value
    }
  }
}
