package ai.openclaw.app.pinkie.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.addOutline
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

// Depth for the whole app: what floats casts two soft shadows and catches a thread of light on top.
// No outlines, and no page invents its own.

/** How far a surface stands off the page. */
internal enum class Lift(
  /** Blur of the close, faint shadow that draws the edge. */
  val near: Dp,
  /** Blur of the wide, soft one that carries the height. */
  val far: Dp,
  /** How far down the wide one falls. */
  val drop: Dp,
  val weight: Float,
) {
  Pressed(near = 2.dp, far = 14.dp, drop = 4.dp, weight = 0.85f),
  Resting(near = 4.dp, far = 28.dp, drop = 8.dp, weight = 1f),
  Raised(near = 6.dp, far = 44.dp, drop = 12.dp, weight = 1.3f),
}

/** The two shadows of [level] under [shape]. Moving between levels is animated. */
@Composable
internal fun Modifier.lift(
  shape: Shape,
  level: Lift = Lift.Resting,
  tone: Color? = null,
): Modifier {
  val dark = isSystemInDarkTheme()
  // A darkened version of the ground it lies on, never plain black by day.
  val shade = tone ?: if (dark) Color.Black else lerp(Color(PinkieSkin.light.ground), Color.Black, 0.62f)
  val near by animateDpAsState(level.near, Motion.travel(), label = "near")
  val far by animateDpAsState(level.far, Motion.travel(), label = "far")
  val drop by animateDpAsState(level.drop, Motion.travel(), label = "drop")
  val weight by animateFloatAsState(level.weight, Motion.travel(0.001f), label = "weight")
  return drawWithCache {
    val outline = shape.createOutline(size, layoutDirection, this)
    val inside = Path().apply { addOutline(outline) }
    val cast = inside.asAndroidPath()
    val layers =
      listOf(
        Triple(near.toPx(), 1.dp.toPx(), (if (dark) 0.30f else 0.07f) * weight),
        Triple(far.toPx(), drop.toPx(), (if (dark) 0.38f else 0.11f) * weight),
      ).map { (blur, down, alpha) ->
        android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
          color = android.graphics.Color.TRANSPARENT
          setShadowLayer(blur.coerceAtLeast(0.1f), 0f, down, shade.copy(alpha = alpha.coerceIn(0f, 1f)).toArgb())
        }
      }
    onDrawBehind {
      // Only outside the shape: a see-through surface must not show its own shadow.
      clipPath(inside, ClipOp.Difference) {
        drawIntoCanvas { canvas -> layers.forEach { canvas.nativeCanvas.drawPath(cast, it) } }
      }
    }
  }
}

/** A thread of light along the top edge, in place of a grey outline. */
@Composable
internal fun Modifier.topLight(shape: Shape): Modifier {
  val light = Color.White.copy(alpha = if (isSystemInDarkTheme()) 0.12f else 0.95f)
  return border(1.dp, Brush.verticalGradient(0f to light, 0.5f to Color.Transparent), shape)
}

/** A filled track with a raised knob; no outline, and the same size whether it is saving or not. */
@Composable
internal fun PinkieSwitch(
  checked: Boolean,
  saving: Boolean,
) {
  val colors = LocalGlass.current
  val along by animateFloatAsState(if (checked) 1f else 0f, Motion.travel(0.001f), label = "switch")
  val track by animateColorAsState(if (checked) colors.primary else colors.fill, Motion.fade(), label = "track")
  // By night the main colour is light, so the knob on it turns dark.
  val knob = if (checked && isSystemInDarkTheme()) colors.onPrimary else Color.White
  Box(Modifier.size(52.dp, 32.dp).background(track, CircleShape).padding(3.dp)) {
    Box(
      Modifier
        .offset { IntOffset((20.dp.toPx() * along).roundToInt(), 0) }
        .size(26.dp)
        .lift(CircleShape, Lift.Pressed)
        .background(knob, CircleShape),
      contentAlignment = Alignment.Center,
    ) {
      if (saving) CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 1.5.dp)
    }
  }
}
