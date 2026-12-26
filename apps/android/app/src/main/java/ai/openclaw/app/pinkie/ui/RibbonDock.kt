package ai.openclaw.app.pinkie.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState

internal enum class RibbonZone { END, BETWEEN, FAR }

// The dead band exceeds the row height: a fold cannot trigger its own reversal.
internal fun ribbonZone(
  index: Int,
  distance: Float,
): RibbonZone =
  when {
    index > 0 || distance >= 116f -> RibbonZone.FAR
    distance <= 24f -> RibbonZone.END
    else -> RibbonZone.BETWEEN
  }

// Positive velocity is a downward flick, into the bottom edge.
internal fun settleRibbon(
  progress: Float,
  velocity: Float,
): Boolean =
  when {
    velocity >= 420f -> true
    velocity <= -420f -> false
    else -> progress >= 0.5f
  }

internal class RibbonDrag {
  var fraction by mutableStateOf<Float?>(null)
}

internal fun ribbonTravel(distance: Float): Float = ((distance - 4f) / 112f).coerceIn(0f, 1f)

@Composable
internal fun TrackRibbon(
  state: LazyListState,
  session: String,
  empty: Boolean,
  touch: RibbonDrag,
  onReading: (Boolean) -> Unit,
) {
  val density = LocalDensity.current.density
  val report by rememberUpdatedState(onReading)
  LaunchedEffect(state, session, empty, density) {
    if (empty) {
      touch.fraction = null
      report(false)
      return@LaunchedEffect
    }
    snapshotFlow {
      val distance = if (state.firstVisibleItemIndex > 0) 116f else state.firstVisibleItemScrollOffset / density
      distance.coerceAtMost(116f) to state.isScrollInProgress
    }.collect { (distance, moving) ->
      val zone = ribbonZone(0, distance)
      val previous = touch.fraction
      touch.fraction = if (moving) ribbonTravel(distance) else null
      if (zone == RibbonZone.END) {
        report(false)
      } else if (moving && zone == RibbonZone.FAR) {
        report(true)
      } else if (!moving && previous != null) {
        report(ribbonTravel(distance) >= 0.5f)
      }
    }
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun RibbonDock(
  behind: HazeState,
  session: String,
  reading: Boolean,
  touch: RibbonDrag,
  ongoing: Boolean,
  onTasks: () -> Unit,
  onWorks: () -> Unit,
  onMemory: () -> Unit,
  onSchedule: () -> Unit,
  composer: @Composable () -> Unit,
) {
  val haptic = LocalHapticFeedback.current
  val typing = WindowInsets.isImeVisible
  var folded by remember(session, reading, typing, ongoing) { mutableStateOf(reading || typing || ongoing) }
  val density = LocalDensity.current.density
  var pulled by remember(session, typing) { mutableStateOf<Float?>(null) }
  val pull =
    rememberDraggableState { pixels ->
      val base = pulled ?: if (folded) 1f else 0f
      pulled = (base + pixels / (56f * density)).coerceIn(0f, 1f)
    }
  val follow = pulled ?: touch.fraction?.takeUnless { typing || (ongoing && folded) }
  val progress by animateFloatAsState(
    follow ?: if (folded) 1f else 0f,
    if (follow != null) {
      androidx.compose.animation.core
        .snap()
    } else {
      spring(dampingRatio = 0.76f, stiffness = 490f)
    },
    label = "ribbon",
  )
  var previous by remember(session) { mutableStateOf(folded) }
  LaunchedEffect(folded) {
    if (previous != folded && !typing) haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
    previous = folded
  }
  val amount = (follow ?: progress).coerceIn(0f, 1f)
  Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.BottomStart) {
    // Keep the exact same text field, including composing region and attachment picker.
    Box(Modifier.padding(start = 55.dp * amount, bottom = 56.dp * (1f - amount))) { composer() }
    if (amount < 0.99f) {
      Row(
        Modifier
          .padding(start = 55.dp)
          .fillMaxWidth()
          .graphicsLayer {
            transformOrigin = TransformOrigin(0f, 0.5f)
            alpha = (1f - amount * 1.75f).coerceAtLeast(0f)
            scaleX = 1f - 0.48f * amount
            scaleY = scaleX
          }.glass(behind, CircleShape)
          .padding(horizontal = 4.dp),
      ) {
        @Composable
        fun item(
          title: String,
          icon: ImageVector,
          action: () -> Unit,
        ) {
          val press = remember { MutableInteractionSource() }
          val showLabel = LocalDensity.current.fontScale <= 1.3f
          Row(
            Modifier
              .weight(1f)
              .height(46.dp)
              .jelly(press, down = 0.91f)
              .clip(CircleShape)
              .glint()
              .clickable(press, LocalIndication.current, enabled = !folded && amount < 0.3f) {
                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                action()
              },
            horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
          ) {
            Box {
              Icon(icon, if (showLabel) null else title, Modifier.size(if (showLabel) 17.dp else 21.dp), tint = LocalGlass.current.ink)
              if (title == "任务" && ongoing) Box(Modifier.align(Alignment.TopEnd).size(6.dp).background(LocalGlass.current.ok, CircleShape))
            }
            if (showLabel) Text(title, style = MaterialTheme.typography.labelMedium, color = LocalGlass.current.ink, maxLines = 1)
          }
        }
        item("任务", PocketGlyph.FactCheck, onTasks)
        item("作品", PocketGlyph.FolderOpen, onWorks)
        item("记忆", PocketGlyph.MenuBook, onMemory)
        item("课表", PocketGlyph.CalendarMonth, onSchedule)
      }
    }
    Box(
      Modifier
        .padding(bottom = 5.dp * amount)
        .draggable(
          state = pull,
          orientation = Orientation.Vertical,
          onDragStopped = { velocity ->
            pulled?.let {
              val target = settleRibbon(it, velocity / density)
              if (typing && target != folded) haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
              folded = target
            }
            pulled = null
          },
        ).graphicsLayer {
          rotationZ = -12f * amount
          scaleX = 1f + 0.09f * kotlin.math.sin(amount * 3.14159f)
          scaleY = scaleX
        },
    ) {
      RoundButton(PocketGlyph.ToolGrid, if (folded) "展开工具栏" else "收起工具栏", behind) {
        if (typing) haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        folded = !folded
      }
    }
  }
}
