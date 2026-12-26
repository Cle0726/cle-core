package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.R
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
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
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

// Pinkie follows the work: thinking beside the wait, the pointer beside what is being written or
// operated, a look at you when it needs a yes, one smile when it is done. Idle, it is not there.

internal enum class Mood(
  val picture: Int,
) {
  Think(R.drawable.pinkie_peek),
  Pointer(R.drawable.pinkie_curl),
  Ask(R.drawable.pinkie_peek),
  Done(R.drawable.pinkie_wink),
}

/** One handoff per state change; the pointer never loops over the user's screen. */
@Composable
internal fun Mascot(
  mood: Mood,
  size: Dp,
  modifier: Modifier = Modifier,
) {
  // With system animations off these stay still: Compose scales their time to zero.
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
        translationY = 5.dp.toPx() * s
        rotationY = -25f * s
        scaleX = 1f - 0.18f * s
        scaleY = 1f - 0.18f * s
      },
  ) { shown ->
    Image(painter = painterResource(shown.picture), contentDescription = null, modifier = Modifier.size(size))
  }
}

/** A stopped run, a stale message or a failed request is not a new reply. */
internal fun deliveredReply(
  previous: String?,
  current: String?,
  failed: Boolean,
): Boolean = current != null && current != previous && !failed
