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
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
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
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.lerp
import dev.chrisbanes.haze.HazeState
import kotlin.math.abs
import kotlin.math.roundToInt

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

internal data class RibbonPlacement(
  val rise: Float,
  val spread: Float,
  val carry: Float,
)

// While the two controls are side by side, the circle travels with the field.
// Once the field has cleared the circle vertically the dock can widen underneath.
// Both stages are reversible, including when the IME closes during a drag.
internal fun ribbonPlacement(
  fold: Float,
  position: Float,
  pageWidthDp: Float,
): RibbonPlacement {
  val distance = (position * pageWidthDp).coerceAtLeast(0f)
  val rise = maxOf((1f - fold) / 0.4f, distance / 32f).coerceIn(0f, 1f)
  val spread = maxOf(1f - fold / 0.6f, (distance - 32f) / (pageWidthDp - 32f).coerceAtLeast(1f)).coerceIn(0f, 1f)
  val carry = distance.coerceAtMost(32f) * (1f - spread * 4f).coerceIn(0f, 1f)
  return RibbonPlacement(rise, spread, carry)
}

private val DOCK = 46.dp
private val DOCK_GAP = 9.dp

private val HomeTab.icon: ImageVector
  get() =
    when (this) {
      HomeTab.CHAT -> PocketGlyph.Forum
      HomeTab.WORK -> PocketGlyph.FactCheck
      HomeTab.MEMORY -> PocketGlyph.MenuBook
    }

/**
 * The dock and the composer. Read back or start typing and the dock draws itself into one round
 * button, the composer sliding in beside it; it is the same glass all the way through.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun RibbonDock(
  behind: HazeState,
  session: String,
  reading: Boolean,
  touch: RibbonDrag,
  ongoing: Boolean,
  onSchedule: () -> Unit,
  composer: @Composable () -> Unit,
) {
  val haptic = LocalHapticFeedback.current
  val keyboard = LocalSoftwareKeyboardController.current
  val focus = LocalFocusManager.current
  val deck = LocalDeck.current
  val selected = deck?.selected ?: HomeTab.CHAT
  val chat = selected == HomeTab.CHAT
  val typing = WindowInsets.isImeVisible
  // Only the chat has something to make room for.
  var folded by remember(session, reading, typing, ongoing) { mutableStateOf(reading || typing || ongoing) }
  val density = LocalDensity.current.density
  var pulled by remember(session, typing) { mutableStateOf<Float?>(null) }
  val pull =
    rememberDraggableState { pixels ->
      val base = pulled ?: if (folded) 1f else 0f
      pulled = (base + pixels / (56f * density)).coerceIn(0f, 1f)
    }
  val follow = pulled ?: touch.fraction?.takeUnless { !chat || typing || (ongoing && folded) }
  val progress by animateFloatAsState(
    follow ?: if (folded) 1f else 0f,
    if (follow != null) {
      androidx.compose.animation.core
        .snap()
    } else {
      spring(dampingRatio = 0.82f, stiffness = 420f)
    },
    label = "ribbon",
  )
  val position = deck?.position ?: 0f
  val placement = ribbonPlacement((follow ?: progress).coerceIn(0f, 1f), position, LocalWindowInfo.current.containerSize.width / density)
  val amount = 1f - placement.spread
  BoxWithConstraints(Modifier.fillMaxWidth(), contentAlignment = Alignment.BottomStart) {
    val open = maxWidth - DOCK - DOCK_GAP
    val cell = (open - 8.dp) / HomeTab.entries.size
    // Keep the exact same text field, including composing region and attachment picker.
    Box(Modifier.onPage(HomeTab.CHAT).padding(start = (DOCK + DOCK_GAP) * amount, bottom = 56.dp * placement.rise)) { composer() }
    Box(
      Modifier
        // Folded, it sits level with the middle of the composer beside it.
        .offset { IntOffset(-placement.carry.dp.roundToPx(), 0) }
        .padding(bottom = 9.dp * (1f - placement.rise))
        .width(lerp(open, DOCK, amount))
        .height(DOCK)
        .draggable(
          state = pull,
          orientation = Orientation.Vertical,
          enabled = chat,
          onDragStopped = { velocity ->
            pulled?.let {
              val target = settleRibbon(it, velocity / density)
              if (typing && target != folded) haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
              folded = target
            }
            pulled = null
          },
        ).glass(behind, CircleShape, Material.Veil)
        .clip(CircleShape),
    ) {
      // The mark of the chosen page slides as the pages do.
      if (amount < 0.99f) {
        Box(
          Modifier
            .offset { IntOffset((4.dp + cell * (deck?.position ?: 0f)).roundToPx(), 4.dp.roundToPx()) }
            .size(cell, DOCK - 8.dp)
            .graphicsLayer { alpha = 1f - amount }
            .background(if (isSystemInDarkTheme()) MaterialTheme.colorScheme.primary.copy(alpha = 0.32f) else LocalGlass.current.picked, CircleShape),
        )
      }
      Row(
        Modifier
          .wrapContentWidth(Alignment.Start, unbounded = true)
          .width(open)
          .height(DOCK)
          // Folding brings the chosen one to the middle of the circle.
          .offset { IntOffset(-((4.dp + cell * position + cell / 2 - DOCK / 2) * amount).roundToPx(), 0) }
          .padding(horizontal = 4.dp),
      ) {
        for (tab in HomeTab.entries) {
          DockCell(
            tab = tab,
            chosen = tab == selected,
            weight = (1f - abs(position - tab.ordinal)).coerceIn(0f, 1f),
            folding = amount,
            busy = ongoing && tab == if (chat) HomeTab.WORK else HomeTab.CHAT,
            modifier = Modifier.width(cell),
            enabled = amount < 0.3f,
          ) {
            // The folded dock can be expanded manually while the IME is still up.
            deck?.select(tab) {
              keyboard?.hide()
              focus.clearFocus()
            }
          }
        }
      }
      if (folded && chat && amount > 0.3f) {
        Box(
          Modifier
            .matchParentSize()
            .clip(CircleShape)
            .clickable(onClickLabel = "展开工具栏") {
              if (typing) haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
              folded = false
            }.semantics { contentDescription = "展开工具栏" },
        )
      }
    }
    if (amount < 0.5f) {
      Box(
        Modifier.align(Alignment.BottomEnd).graphicsLayer {
          alpha = 1f - amount * 2f
          scaleX = 1f - 0.4f * amount
          scaleY = scaleX
        },
      ) {
        RoundButton(PocketGlyph.CalendarMonth, "课表", behind, onClick = onSchedule)
      }
    }
  }
}

@Composable
private fun DockCell(
  tab: HomeTab,
  chosen: Boolean,
  weight: Float,
  folding: Float,
  busy: Boolean,
  modifier: Modifier,
  enabled: Boolean,
  onClick: () -> Unit,
) {
  val press = remember { MutableInteractionSource() }
  val showLabel = LocalDensity.current.fontScale <= 1.3f
  val ink = LocalGlass.current.ink
  // The others leave as the dock closes; the chosen one stays.
  val presence = 1f - (1f - weight) * (folding * 2f).coerceAtMost(1f)
  Row(
    modifier
      .height(DOCK)
      .jelly(press, down = 0.91f)
      .clip(CircleShape)
      .graphicsLayer {
        alpha = presence
        scaleX = 1f + 0.18f * weight * (1f - weight)
        scaleY = scaleX
      }.semantics { selected = chosen }
      .clickable(press, LocalIndication.current, enabled = enabled, onClick = onClick),
    horizontalArrangement = Arrangement.Center,
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Box {
      Icon(tab.icon, tab.dock.takeIf { !showLabel || folding > 0.5f }, Modifier.size(if (showLabel) 17.dp else 21.dp), tint = ink)
      if (busy) Box(Modifier.align(Alignment.TopEnd).size(6.dp).background(LocalGlass.current.ok, CircleShape))
    }
    if (showLabel && folding < 0.99f) {
      Text(
        tab.dock,
        style = MaterialTheme.typography.labelMedium,
        color = ink,
        maxLines = 1,
        modifier =
          Modifier
            // The word narrows to nothing, so the icon ends up in the middle by itself.
            .layout { measurable, constraints ->
              val word = measurable.measure(constraints)
              layout((word.width * (1f - folding)).roundToInt(), word.height) { word.place(0, 0) }
            }.graphicsLayer { alpha = (1f - folding * 2f).coerceAtLeast(0f) }
            .padding(start = 4.dp),
      )
    }
  }
}
