package ai.openclaw.app.pinkie.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.clickable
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
import androidx.compose.ui.platform.LocalDensity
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

@Composable
internal fun TrackRibbon(
  state: LazyListState,
  session: String,
  empty: Boolean,
  onReading: (Boolean) -> Unit,
) {
  val density = LocalDensity.current.density
  val report by rememberUpdatedState(onReading)
  LaunchedEffect(state, session, empty, density) {
    if (empty) {
      report(false)
      return@LaunchedEffect
    }
    snapshotFlow {
      ribbonZone(state.firstVisibleItemIndex, state.firstVisibleItemScrollOffset / density) to state.isScrollInProgress
    }.collect { (zone, moving) ->
      // Do not fold when a message streams in or a card changes height.
      if (zone == RibbonZone.END || (moving && zone == RibbonZone.FAR)) report(zone == RibbonZone.FAR)
    }
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun RibbonDock(
  behind: HazeState,
  session: String,
  reading: Boolean,
  onChats: () -> Unit,
  onClips: () -> Unit,
  onMemory: () -> Unit,
  onSchedule: () -> Unit,
  composer: @Composable () -> Unit,
) {
  val typing = WindowInsets.isImeVisible
  var folded by remember(session, reading, typing) { mutableStateOf(reading || typing) }
  val progress by animateFloatAsState(if (folded) 1f else 0f, spring(dampingRatio = 0.88f, stiffness = 420f), label = "ribbon")
  val amount = progress.coerceIn(0f, 1f)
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
            alpha = 1f - amount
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
              .clickable(press, LocalIndication.current, enabled = !folded, onClick = action),
            horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
          ) {
            Icon(icon, if (showLabel) null else title, Modifier.size(if (showLabel) 17.dp else 21.dp), tint = LocalGlass.current.ink)
            if (showLabel) Text(title, style = MaterialTheme.typography.labelMedium, color = LocalGlass.current.ink, maxLines = 1)
          }
        }
        item("会话", PocketGlyph.Forum, onChats)
        item("摘录", PocketGlyph.FolderOpen, onClips)
        item("记忆", PocketGlyph.MenuBook, onMemory)
        item("课表", PocketGlyph.CalendarMonth, onSchedule)
      }
    }
    Box(Modifier.padding(bottom = 5.dp * amount).graphicsLayer { rotationZ = -10f * amount }) {
      RoundButton(PocketGlyph.AutoAwesome, if (folded) "展开工具栏" else "收起工具栏", behind) { folded = !folded }
    }
  }
}
