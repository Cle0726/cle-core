package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.R
import android.animation.ValueAnimator
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import kotlin.math.min

/** One bookplate from the system frame to the illustrated page. Never gates input. */
@Composable
internal fun InkArrival(
  ready: Boolean,
  animate: Boolean,
) {
  var finished by remember { mutableStateOf(false) }
  if (finished || (ready && (!animate || !ValueAnimator.areAnimatorsEnabled()))) return
  val time = remember { Animatable(0f) }
  LaunchedEffect(ready) {
    if (ready) {
      // The first layout can drop a frame on a cold start. Do not spend the
      // thread's animation budget decoding the illustrated page behind it.
      time.animateTo(0.22f, tween(240, easing = LinearEasing))
      time.animateTo(0.79f, tween(670, easing = LinearEasing))
      time.animateTo(1f, tween(245, easing = LinearEasing))
      finished = true
    }
  }
  Box(
    Modifier
      .fillMaxSize()
      .clearAndSetSemantics { }
      .graphicsLayer { alpha = ((1f - time.value) / 0.21f).coerceIn(0f, 1f) }
      .background(colorResource(R.color.pinkie_window)),
    contentAlignment = Alignment.Center,
  ) {
    if (ready) {
      Box(Modifier.matchParentSize().graphicsLayer { alpha = (time.value / 0.22f).coerceAtMost(1f) }) {
        AirMail(Modifier, page = 0)
      }
    }
    // The same outlined Super Pinkie lettering stays in register. Only its gold thread catches light.
    Box(Modifier.size(288.dp)) {
      Image(painterResource(R.drawable.pinkie_launch), contentDescription = null, modifier = Modifier.fillMaxSize())
      val thread = remember { ArrivalThread() }
      Canvas(Modifier.fillMaxSize()) {
        val unit = size.minDimension / 288f
        translate(center.x - 144f * unit, center.y - 144f * unit) {
          scale(unit, pivot = Offset.Zero) { thread.draw(this, time.value) }
        }
      }
    }
  }
}

private class ArrivalThread {
  private val guide =
    PathMeasure().apply {
      val ribbon =
        Path().apply {
          moveTo(71f, 173f)
          cubicTo(93f, 167f, 124f, 178f, 144f, 172f)
          cubicTo(157f, 165f, 155f, 179f, 144f, 172f)
          cubicTo(133f, 165f, 131f, 179f, 144f, 172f)
          cubicTo(164f, 166f, 195f, 177f, 217f, 171f)
        }
      setPath(ribbon, false)
    }
  private val trail = Path()
  private val star =
    Path().apply {
      moveTo(0f, -8f)
      quadraticTo(0.7f, -0.8f, 5f, 0f)
      quadraticTo(0.7f, 0.8f, 0f, 8f)
      quadraticTo(-0.7f, 0.8f, -5f, 0f)
      quadraticTo(-0.7f, -0.8f, 0f, -8f)
      close()
    }
  private val glow = Brush.radialGradient(listOf(Color(0xFFFFF9D5), Color(0x00FFCC67)), Offset.Zero, 16f)

  fun draw(
    scope: androidx.compose.ui.graphics.drawscope.DrawScope,
    time: Float,
  ) {
    val phase = ((time - 0.22f) / 0.57f).coerceIn(0f, 1f)
    if (phase <= 0f || phase >= 1f) return
    val light = min(1f, min(phase, 1f - phase) * 7f)
    val distance = guide.length * phase
    val head = guide.getPosition(distance)
    trail.reset()
    guide.getSegment((distance - 27f).coerceAtLeast(0f), distance, trail)
    with(scope) {
      drawPath(trail, Color(0xFFFFCC68), alpha = light, style = Stroke(1.4f))
      translate(head.x, head.y) {
        drawCircle(glow, radius = 16f, center = Offset.Zero, alpha = light)
        drawPath(star, Color(0xFFD48331), alpha = light)
        drawCircle(Color.White, radius = 1.2f, center = Offset.Zero, alpha = light)
      }
    }
  }
}
