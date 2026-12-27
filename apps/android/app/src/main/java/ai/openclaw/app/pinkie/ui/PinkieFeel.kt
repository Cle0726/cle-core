package ai.openclaw.app.pinkie.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.filterIsInstance

// How the app answers a finger: everything pressable squashes and springs back; actions that
// send the computer to work also get Pinkie's pointer tapping the spot.

/** Squashes while pressed, then springs a little past its size. */
@Composable
internal fun Modifier.jelly(
  source: InteractionSource,
  down: Float = 0.946f,
): Modifier {
  val scale = remember { Animatable(1f) }
  LaunchedEffect(source) {
    source.interactions.filterIsInstance<PressInteraction>().collectLatest { press ->
      when (press) {
        is PressInteraction.Press -> scale.animateTo(down, tween(90))
        is PressInteraction.Release -> {
          // A quick tap lets go before the squash shows; finish it first.
          if (scale.value > down + 0.001f) scale.animateTo(down, tween(45))
          val ease = CubicBezierEasing(0.22f, 0.55f, 0.34f, 1f)
          scale.animateTo(
            1f,
            keyframes {
              durationMillis = 318
              down at 0 using ease
              1.018f at 153 using ease
              0.998f at 261 using ease
              1f at 318
            },
          )
        }
        is PressInteraction.Cancel -> scale.animateTo(1f, spring(dampingRatio = 0.7f, stiffness = 500f))
      }
    }
  }
  return graphicsLayer {
    scaleX = scale.value
    scaleY = scale.value
  }
}

/** Rim light tracks a finger without consuming its drag. */
@Composable
internal fun Modifier.glint(): Modifier {
  var point by remember { mutableStateOf(Offset.Zero) }
  var down by remember { mutableStateOf(false) }
  val gleam = remember { Animatable(0f) }
  LaunchedEffect(down) {
    if (down) gleam.animateTo(1f, tween(65)) else gleam.animateTo(0f, tween(210))
  }
  return pointerInput(Unit) {
    awaitEachGesture {
      point = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial).position
      down = true
      try {
        do {
          val touch = awaitPointerEvent(PointerEventPass.Initial).changes.first()
          point = touch.position
        } while (touch.pressed)
      } finally {
        down = false
      }
    }
  }.drawWithContent {
    drawContent()
    if (gleam.value > 0f) {
      val white = Color.White.copy(alpha = gleam.value * 0.36f)
      drawRect(Brush.radialGradient(listOf(white, Color.Transparent), center = point, radius = size.minDimension.coerceAtLeast(1f)))
    }
  }
}

internal class TapMark(
  val id: Long,
  val at: Offset,
  /** Your own finger on the computer's screen, not Pinkie's pointer. */
  val finger: Boolean,
)

/** Taps to draw, in window coordinates. */
internal class Taps {
  val marks = mutableStateListOf<TapMark>()
  private var next = 0L

  fun poke(at: Offset) {
    marks.add(TapMark(next++, at, finger = false))
  }

  fun finger(at: Offset) {
    marks.add(TapMark(next++, at, finger = true))
  }
}

internal val LocalTaps = staticCompositionLocalOf { Taps() }

/** Draws the taps over everything else; touches pass straight through. */
@Composable
internal fun TapLayer(taps: Taps) {
  var origin by remember { mutableStateOf(Offset.Zero) }
  Box(Modifier.fillMaxSize().onGloballyPositioned { origin = it.positionInWindow() }) {
    taps.marks.forEach { mark ->
      key(mark.id) {
        val played = remember { Animatable(0f) }
        LaunchedEffect(Unit) {
          played.animateTo(1f, tween(durationMillis = if (mark.finger) 450 else 550, easing = LinearEasing))
          taps.marks.remove(mark)
        }
        Canvas(Modifier.fillMaxSize()) {
          if (mark.finger) fingerMark(mark.at - origin, played.value) else pokeMark(mark.at - origin, played.value)
        }
      }
    }
  }
}

private fun DrawScope.fingerMark(
  at: Offset,
  t: Float,
) {
  drawCircle(Color.White.copy(alpha = 0.55f * (1f - t)), radius = 20.dp.toPx() * (0.3f + t), center = at)
}

private fun DrawScope.pokeMark(
  at: Offset,
  t: Float,
) {
  val out = 1f - (1f - t) * (1f - t)
  drawCircle(accent().copy(alpha = 1f - t), radius = 22.dp.toPx() * (0.25f + 1.25f * out), center = at, style = Stroke(3.dp.toPx()))
  // The pointer comes in from below right, touches, and fades.
  val arrived = (t / 0.25f).coerceAtMost(1f)
  val alpha = if (t < 0.7f) arrived else (1f - t) / 0.3f
  val away = (1f - arrived) * 14.dp.toPx()
  pointerAt(Offset(at.x + away, at.y + away), height = 30.dp.toPx(), alpha = alpha)
}

/** A button that commits to something: [modifier] notes where the finger went down, [click] pokes there. */
internal class Poke(
  val modifier: Modifier,
  val click: () -> Unit,
)

private class Spot {
  var origin = Offset.Zero
  var size = IntSize.Zero
  var down: Offset? = null
}

@Composable
internal fun rememberPoke(onClick: () -> Unit): Poke {
  val taps = LocalTaps.current
  val haptics = LocalHapticFeedback.current
  val latest by rememberUpdatedState(onClick)
  val spot = remember { Spot() }
  return remember(taps, haptics) {
    Poke(
      modifier =
        Modifier
          .onGloballyPositioned {
            spot.origin = it.positionInWindow()
            spot.size = it.size
          }.pointerInput(spot) {
            awaitEachGesture {
              spot.down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial).position
            }
          },
      click = {
        // Keyboard and screen reader activation has no finger: use the middle.
        val local = spot.down ?: Offset(spot.size.width / 2f, spot.size.height / 2f)
        spot.down = null
        taps.poke(spot.origin + local)
        haptics.performHapticFeedback(HapticFeedbackType.Confirm)
        latest()
      },
    )
  }
}

/** A small head shake when something did not go through. */
@Composable
internal fun Modifier.shake(problem: Any?): Modifier {
  val x = remember { Animatable(0f) }
  val haptics = LocalHapticFeedback.current
  LaunchedEffect(problem) {
    if (problem == null) return@LaunchedEffect
    haptics.performHapticFeedback(HapticFeedbackType.Reject)
    x.animateTo(
      targetValue = 0f,
      animationSpec =
        keyframes {
          durationMillis = 420
          -9f at 80
          8f at 170
          -5f at 250
          3f at 330
        },
    )
  }
  return graphicsLayer { translationX = x.value.dp.toPx() }
}
