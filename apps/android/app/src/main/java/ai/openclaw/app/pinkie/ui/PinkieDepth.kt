package ai.openclaw.app.pinkie.ui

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
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.addOutline
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.filterIsInstance
import kotlin.math.roundToInt

// Depth for the whole app: what floats casts soft elevation shadows and catches a thread of light on top.
// Uses native RenderNode elevation shadows instead of custom blur/overflow draw passes so SwiftShader stays stable.
internal enum class Lift(
  val near: Dp,
  val far: Dp,
  val drop: Dp,
  val weight: Float,
  val elevation: Dp,
) {
  /** Pushed toward the page; small, close shadow. */
  Pressed(near = 3.dp, far = 10.dp, drop = 4.dp, weight = 0.6f, elevation = 3.dp),

  /** Standing on the page: cards, the bottom bar, floating pills. */
  Resting(near = 6.dp, far = 24.dp, drop = 10.dp, weight = 1f, elevation = 10.dp),

  /** Above everything else: open sheets and menus. */
  Raised(near = 8.dp, far = 46.dp, drop = 18.dp, weight = 1.7f, elevation = 18.dp),
}

/** Native elevation shadow of [level] under [shape]. Moving between levels is animated. */
@Composable
internal fun Modifier.lift(
  shape: Shape,
  level: Lift = Lift.Resting,
  tone: Color? = null,
): Modifier {
  val dark = isSystemInDarkTheme()
  val shade = tone ?: if (dark) Color.Black else lerp(Color(PinkieSkin.light.ground), Color.Black, 0.62f)
  val elevation by animateDpAsState(level.elevation, Motion.travel(), label = "elevation")
  return shadow(
    elevation = elevation,
    shape = shape,
    clip = false,
    ambientColor = shade,
    spotColor = shade,
  )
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
          if (sunk.value < 0.99f) sunk.animateTo(1f, tween(40))
          sunk.animateTo(0f, spring(dampingRatio = 0.42f, stiffness = 620f))
        }
        is PressInteraction.Cancel -> sunk.animateTo(0f, spring(dampingRatio = 0.7f, stiffness = 500f))
      }
    }
  }
  val dark = isSystemInDarkTheme()
  val shade = tone?.takeUnless { dark } ?: if (dark) Color.Black else lerp(Color(PinkieSkin.light.ground), Color.Black, 0.62f)
  val elevation = if (enabled) (8.dp * (1f - 0.7f * sunk.value)).coerceAtLeast(1.dp) else 0.dp
  return this
    .shadow(
      elevation = elevation,
      shape = shape,
      clip = false,
      ambientColor = shade,
      spotColor = shade,
    ).drawWithCache {
      val face = Path().apply { addOutline(shape.createOutline(size, layoutDirection, this@drawWithCache)) }
      val thick = depth.toPx()
      onDrawWithContent {
        if (!enabled) {
          drawContent()
          return@onDrawWithContent
        }
        val down = sunk.value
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
