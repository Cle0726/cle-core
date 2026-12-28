package ai.openclaw.app.pinkie.ui

import android.graphics.BlurMaskFilter
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.addOutline
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.core.graphics.createBitmap
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.filterIsInstance
import kotlin.math.ceil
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
  Pressed(near = 2.dp, far = 10.dp, drop = 3.dp, weight = 0.7f),
  Resting(near = 4.dp, far = 26.dp, drop = 9.dp, weight = 1.1f),
  Raised(near = 8.dp, far = 46.dp, drop = 18.dp, weight = 1.7f),
}

/** A shadow blurred once into a small picture, and where it lies. */
private class CastShadow(
  val image: ImageBitmap,
  val at: IntOffset,
  val size: IntSize,
  val alpha: Float,
)

/**
 * Blurs [path] in software at low resolution. Asking the GPU to blur a path (setShadowLayer) takes the
 * whole emulator down when the home page appears, and would blur again on every frame.
 */
private fun castShadow(
  path: android.graphics.Path,
  size: Size,
  blur: Float,
  down: Float,
  shade: Color,
  alpha: Float,
): CastShadow {
  val radius = blur.coerceAtLeast(0.5f)
  // Six pixels of blur stay smooth when stretched back; more only costs memory.
  val scale = (6f / radius).coerceAtMost(0.5f)
  val pad = radius * 2f
  val width = size.width + pad * 2f
  val height = size.height + pad * 2f
  val picture = createBitmap(ceil(width * scale).toInt().coerceAtLeast(1), ceil(height * scale).toInt().coerceAtLeast(1))
  val paint =
    android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
      color = shade.copy(alpha = 1f).toArgb()
      maskFilter = BlurMaskFilter(radius, BlurMaskFilter.Blur.NORMAL)
    }
  android.graphics.Canvas(picture).apply {
    scale(picture.width / width, picture.height / height)
    translate(pad, pad)
    drawPath(path, paint)
  }
  return CastShadow(
    image = picture.asImageBitmap(),
    at = IntOffset((-pad).roundToInt(), (down - pad).roundToInt()),
    size = IntSize(width.roundToInt(), height.roundToInt()),
    alpha = alpha.coerceIn(0f, 1f),
  )
}

private fun DrawScope.drawCast(
  shadow: CastShadow,
  strength: Float = 1f,
) = drawImage(shadow.image, dstOffset = shadow.at, dstSize = shadow.size, alpha = shadow.alpha * strength.coerceIn(0f, 1f))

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
        castShadow(cast, size, near.toPx(), 1.dp.toPx(), shade, (if (dark) 0.30f else 0.07f) * weight),
        castShadow(cast, size, far.toPx(), drop.toPx(), shade, (if (dark) 0.38f else 0.11f) * weight),
      )
    onDrawBehind {
      // Only outside the shape: a see-through surface must not show its own shadow.
      clipPath(inside, ClipOp.Difference) {
        layers.forEach { drawCast(it) }
      }
    }
  }
}

/** A thread of light along the top edge, in place of a grey outline. */
@Composable
internal fun Modifier.topLight(
  shape: Shape,
  strength: Float = 1f,
): Modifier {
  val light = Color.White.copy(alpha = (if (isSystemInDarkTheme()) 0.18f else 0.95f) * strength)
  return border(1.dp, Brush.verticalGradient(0f to light, 0.5f to Color.Transparent), shape)
}

/** Set into its surface rather than lying on it: shade under the top lip, light on the bottom one. */
@Composable
internal fun Modifier.well(shape: Shape): Modifier {
  val dark = isSystemInDarkTheme()
  val shade = Color.Black.copy(alpha = if (dark) 0.34f else 0.10f)
  val lip = Color.White.copy(alpha = if (dark) 0.08f else 0.9f)
  return border(1.dp, Brush.verticalGradient(0f to shade, 0.45f to Color.Transparent, 1f to lip), shape)
}

/** The side of a pale key. */
@Composable
internal fun paleEdge(): Color {
  val colors = LocalGlass.current
  return if (isSystemInDarkTheme()) lerp(colors.float, Color.Black, 0.45f) else lerp(colors.float, accent(), 0.24f)
}

/**
 * A key with a body. The face stands [depth] above its [edge]; a finger pushes it down into it and
 * the shadow draws in; letting go springs it back past level. Every press ticks.
 */
@Composable
internal fun Modifier.keycap(
  source: InteractionSource,
  shape: Shape,
  edge: Color,
  enabled: Boolean = true,
  depth: Dp = 4.dp,
  tone: Color? = null,
): Modifier {
  val sunk = remember { Animatable(0f) }
  val haptics = LocalHapticFeedback.current
  LaunchedEffect(source) {
    source.interactions.filterIsInstance<PressInteraction>().collectLatest { press ->
      when (press) {
        is PressInteraction.Press -> {
          haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
          sunk.animateTo(1f, tween(60))
        }
        is PressInteraction.Release -> {
          // A quick tap lets go before the key is down; it still goes all the way.
          if (sunk.value < 0.99f) sunk.animateTo(1f, tween(40))
          sunk.animateTo(0f, spring(dampingRatio = 0.42f, stiffness = 620f))
        }
        is PressInteraction.Cancel -> sunk.animateTo(0f, spring(dampingRatio = 0.7f, stiffness = 500f))
      }
    }
  }
  val dark = isSystemInDarkTheme()
  val shade = tone?.takeUnless { dark } ?: if (dark) Color.Black else lerp(Color(PinkieSkin.light.ground), Color.Black, 0.62f)
  val strength = if (dark) 0.55f else 0.24f
  return drawWithCache {
    val face = Path().apply { addOutline(shape.createOutline(size, layoutDirection, this@drawWithCache)) }
    val cast = face.asAndroidPath()
    val thick = depth.toPx()
    val standing = castShadow(cast, size, 16.dp.toPx(), thick + 6.dp.toPx(), shade, strength)
    val pressed = castShadow(cast, size, 4.dp.toPx(), thick, shade, strength)
    onDrawWithContent {
      if (!enabled) {
        drawContent()
        return@onDrawWithContent
      }
      val down = sunk.value
      clipPath(face, ClipOp.Difference) {
        drawCast(standing, 1f - down)
        drawCast(pressed, down)
      }
      translate(top = thick) { drawPath(face, edge) }
      translate(top = thick * down) { this@onDrawWithContent.drawContent() }
    }
  }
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
