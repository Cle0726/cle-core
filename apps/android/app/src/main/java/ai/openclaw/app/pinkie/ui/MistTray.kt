package ai.openclaw.app.pinkie.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.dp
import kotlin.math.abs

/**
 * Where the conversation lies. No card and no edge: under the words the wallpaper is faded towards
 * its own ground colour, so they read; with nothing said yet the picture stays clear.
 */
@Composable
internal fun MistTray(
  activeDesk: Boolean,
  expanded: Boolean,
  wordy: Boolean,
  onFold: (Boolean) -> Unit,
  content: @Composable () -> Unit,
) {
  val colors = LocalGlass.current
  val ground = if (isSystemInDarkTheme()) PinkieSkin.light.stops(dark = true)[1] else Color(PinkieSkin.light.mist)
  val focus by animateFloatAsState(if (activeDesk && !expanded) 1f else 0f, label = "mist")
  val veil by animateFloatAsState(if (wordy) 0.66f + focus * 0.24f else 0.12f, Motion.fade(), label = "wash")
  val haptic = LocalHapticFeedback.current
  var pull by remember(activeDesk, expanded) { mutableFloatStateOf(0f) }
  val slide by animateFloatAsState(pull, spring(dampingRatio = 0.85f, stiffness = 720f), label = "veil")
  val flip = {
    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
    onFold(expanded)
  }
  val deck = LocalDeck.current
  val width = LocalWindowInfo.current.containerSize.width
  Box(
    Modifier
      .fillMaxSize()
      .graphicsLayer { translationY = slide }
      .drawBehind {
        // The wash stays where it is and fades while the page slides, or its edge shows between two pages.
        val off = HomeTab.CHAT.ordinal - (deck?.position ?: HomeTab.CHAT.ordinal.toFloat())
        val wash = Brush.verticalGradient(0f to Color.Transparent, 0.18f to ground.copy(alpha = veil), 1f to ground.copy(alpha = veil))
        translate(left = -off * width) { drawRect(wash, alpha = (1f - abs(off)).coerceIn(0f, 1f)) }
      },
  ) {
    Column(
      Modifier.fillMaxSize(),
      horizontalAlignment = Alignment.CenterHorizontally,
    ) {
      if (activeDesk) {
        Box(
          modifier =
            Modifier
              .size(104.dp, 23.dp)
              .pointerInput(expanded, onFold) {
                var travel = 0f
                detectVerticalDragGestures(
                  onDragStart = { travel = 0f },
                  onDragCancel = { pull = 0f },
                  onDragEnd = {
                    pull = 0f
                    if ((if (expanded) -travel else travel) > 32.dp.toPx()) flip()
                  },
                ) { change, dy ->
                  change.consume()
                  travel += dy
                  val limit = 32.dp.toPx()
                  pull = (travel * 0.55f).coerceIn(-limit, limit)
                }
              }.clickable(onClickLabel = if (expanded) "收起电脑" else "展开电脑", onClick = flip),
          contentAlignment = Alignment.Center,
        ) {
          Box(Modifier.size(34.dp, 4.dp).background(colors.inkSoft.copy(alpha = 0.33f), CircleShape))
        }
      }
      content()
    }
  }
}
