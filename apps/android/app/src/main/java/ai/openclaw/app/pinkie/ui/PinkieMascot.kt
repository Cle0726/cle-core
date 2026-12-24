package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.R
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

// Pinkie follows the work: thinking beside the wait, the pointer beside what is being written or
// operated, a look at you when it needs a yes, one smile when it is done. Idle, it is not there.

internal enum class Mood(
  private val pink: Int,
  private val teal: Int,
) {
  Think(R.drawable.pinkie_think, R.drawable.pinkie_think_teal),
  Pointer(R.drawable.pinkie_pointer, R.drawable.pinkie_pointer_teal),
  Ask(R.drawable.pinkie_ask, R.drawable.pinkie_ask_teal),
  Done(R.drawable.pinkie_done, R.drawable.pinkie_done_teal),
  ;

  val picture: Int get() = if (PinkieSkin.teal) teal else pink
}

/** Squashes and stretches into each new shape, then breathes (the pointer taps) while it stays. */
@Composable
internal fun Mascot(
  mood: Mood,
  size: Dp,
  modifier: Modifier = Modifier,
) {
  // With system animations off these stay still: Compose scales their time to zero.
  val loop = rememberInfiniteTransition(label = "mascot")
  val breath by loop.animateFloat(
    initialValue = 0f,
    targetValue = 1f,
    animationSpec = infiniteRepeatable(tween(if (mood == Mood.Pointer) 420 else 900, easing = FastOutSlowInEasing), RepeatMode.Reverse),
    label = "breath",
  )
  val squash = remember { Animatable(1f) }
  LaunchedEffect(mood) {
    squash.snapTo(1f)
    squash.animateTo(0f, spring(dampingRatio = 0.35f, stiffness = 420f))
  }
  AnimatedContent(
    targetState = mood,
    transitionSpec = { (fadeIn(tween(160)) + scaleIn(initialScale = 0.7f)) togetherWith (fadeOut(tween(120)) + scaleOut(targetScale = 0.7f)) },
    label = "mood",
    modifier =
      modifier.graphicsLayer {
        transformOrigin = TransformOrigin(0.5f, 1f)
        val s = squash.value
        if (mood == Mood.Pointer) {
          translationX = -2.dp.toPx() * breath
          translationY = -2.dp.toPx() * breath
          scaleX = 1f - 0.18f * s
          scaleY = 1f - 0.18f * s
        } else {
          scaleX = 1f + 0.22f * s
          scaleY = 1f - 0.2f * s - 0.04f * breath
        }
      },
  ) { shown ->
    Image(painter = painterResource(shown.picture), contentDescription = null, modifier = Modifier.size(size))
  }
}

/** A smile for a moment after the work ends, then gone. It floats; nothing moves to make room. */
@Composable
internal fun DoneMascot(
  working: Boolean,
  modifier: Modifier = Modifier,
) {
  var was by remember { mutableStateOf(false) }
  var smiling by remember { mutableStateOf(false) }
  LaunchedEffect(working) {
    if (was && !working) {
      smiling = true
      delay(1400)
      smiling = false
    }
    was = working
  }
  if (smiling && !working) Mascot(Mood.Done, 40.dp, modifier)
}
