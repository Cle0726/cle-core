package ai.openclaw.app.pinkie.ui

import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** The strip at the left edge that takes the back pull. */
private val EDGE = 28.dp

/**
 * A side chat is a page over the main one: it comes in from the right and leaves under the finger.
 * A pull can be caught again while the page is still on its way. [room] is null on the main chat.
 */
@Composable
internal fun RoomPage(
  room: String?,
  onBack: () -> Unit,
  content: @Composable () -> Unit,
) {
  // 0 in place, 1 gone off to the right.
  val away = remember { Animatable(0f) }
  var width by remember { mutableStateOf(1f) }
  var shown by remember { mutableStateOf(room) }
  val scope = rememberCoroutineScope()
  val still = stillMotion()
  val haptics = LocalHapticFeedback.current
  val back by rememberUpdatedState(onBack)
  LaunchedEffect(room) {
    if (room == shown) return@LaunchedEffect
    val entering = room != null
    shown = room
    if (still) {
      away.snapTo(0f)
    } else {
      // In from the right; the way back to the main chat comes from a little to the left.
      away.snapTo(if (entering) 1f else -0.24f)
      away.animateTo(0f, Motion.travel(0.001f))
    }
  }
  val leave: suspend (Float) -> Unit = { speed ->
    haptics.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate)
    if (!still) away.animateTo(1f, Motion.travel(0.001f), initialVelocity = speed / width)
    back()
  }
  if (room != null) {
    PredictiveBackHandler { events ->
      try {
        events.collect { away.snapTo(it.progress * 0.5f) }
        leave(0f)
      } catch (err: CancellationException) {
        scope.launch { away.animateTo(0f, Motion.travel(0.001f)) }
        throw err
      }
    }
  }
  Box(Modifier.fillMaxSize().onSizeChanged { width = it.width.toFloat().coerceAtLeast(1f) }) {
    // Under a pulled page: the main chat is where it goes back to.
    Box(Modifier.fillMaxSize().graphicsLayer { alpha = if (away.value > 0f) 1f else 0f }.background(LocalGlass.current.base), contentAlignment = Alignment.Center) {
      Text("主对话", style = MaterialTheme.typography.titleMedium, color = LocalGlass.current.inkSoft)
    }
    Box(Modifier.fillMaxSize().graphicsLayer { translationX = width * away.value }) { content() }
    if (room != null) {
      Box(
        Modifier
          .fillMaxHeight()
          .width(EDGE)
          .padding(top = 96.dp, bottom = 120.dp)
          .draggable(
            rememberDraggableState { delta -> scope.launch { away.snapTo((away.value + delta / width).coerceIn(0f, 1f)) } },
            Orientation.Horizontal,
            // Catches the page where it is, also while it is still moving.
            onDragStarted = { away.stop() },
            onDragStopped = { speed ->
              if (speed > 800f || (speed > -800f && away.value > 0.4f)) leave(speed) else away.animateTo(0f, Motion.travel(0.001f))
            },
          ),
      )
    }
  }
}

/** A side chat's name where Pinkie's signature usually is, with the way back to the main chat. */
@Composable
internal fun RoomTitle(
  name: String,
  state: String?,
  onBack: () -> Unit,
) {
  val colors = LocalGlass.current
  val press = remember { MutableInteractionSource() }
  Column(
    horizontalAlignment = Alignment.CenterHorizontally,
    modifier =
      Modifier
        .height(64.dp)
        .jelly(press, down = 0.96f)
        .clickable(interactionSource = press, indication = null, onClickLabel = "返回主对话", onClick = onBack)
        .padding(horizontal = 12.dp, vertical = 8.dp),
  ) {
    Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = colors.ink)
    Text(if (state == null) "‹ 主对话" else "‹ 主对话 · $state", maxLines = 1, style = MaterialTheme.typography.labelMedium, color = colors.inkSoft)
  }
}
