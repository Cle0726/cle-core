package ai.openclaw.app.pinkie.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState

// Only the wallpaper is sampled. Live frames and messages never enter the blur pass.
@Composable
internal fun MistTray(
  art: HazeState,
  activeDesk: Boolean,
  expanded: Boolean,
  onFold: (Boolean) -> Unit,
  content: @Composable () -> Unit,
) {
  val colors = LocalGlass.current
  val shape = RoundedCornerShape(topStart = 34.dp, topEnd = 34.dp)
  val focus by animateFloatAsState(if (activeDesk && !expanded) 1f else 0f, label = "mist")
  val haptic = LocalHapticFeedback.current
  var pull by remember(activeDesk, expanded) { mutableFloatStateOf(0f) }
  val slide by animateFloatAsState(pull, spring(dampingRatio = 0.85f, stiffness = 720f), label = "veil")
  val flip = {
    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
    onFold(expanded)
  }
  Box(
    Modifier
      .padding(top = 12.dp)
      .fillMaxSize()
      .graphicsLayer { translationY = slide }
      .clip(shape)
      .border(1.dp, glassRim(colors), shape),
  ) {
    // Fade the veil, not the message layer. Keep Haze out of its own source.
    Box(Modifier.matchParentSize().graphicsLayer { alpha = 0.58f + focus * 0.42f }.glassFade(art))
    val tint = colors.cell
    Column(
      Modifier
        .fillMaxSize()
        .background(
          Brush.verticalGradient(
            listOf(
              tint.copy(alpha = 0.36f + focus * 0.24f),
              tint.copy(alpha = 0.47f + focus * 0.34f),
              tint.copy(alpha = 0.18f + focus * 0.53f),
            ),
          ),
        ),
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
