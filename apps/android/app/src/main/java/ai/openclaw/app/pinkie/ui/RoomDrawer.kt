package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.chat.ChatSessionEntry
import ai.openclaw.app.pinkie.PinkieRoom
import ai.openclaw.app.pinkie.RoomSupport
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * The drawer lies to the left of the page: opening pushes the whole page aside, rounded and dimmed.
 * It follows the finger back, can be caught halfway, and the system back gesture closes it.
 * With animations removed the drawer only fades in over the page.
 */
@Composable
internal fun RoomDrawerHost(
  open: Boolean,
  onClose: () -> Unit,
  drawer: @Composable () -> Unit,
  page: @Composable () -> Unit,
) {
  val shown = remember { Animatable(if (open) 1f else 0f) }
  val scope = rememberCoroutineScope()
  val focus = LocalFocusManager.current
  val still = stillMotion()
  LaunchedEffect(open) {
    if (open) focus.clearFocus()
    shown.animateTo(if (open) 1f else 0f, if (still) Motion.fade() else Motion.travel(0.001f))
  }
  val out by remember { derivedStateOf { shown.value > 0f } }
  BoxWithConstraints(Modifier.fillMaxSize()) {
    val wide = minOf(maxWidth * 0.84f, 340.dp)
    val width = with(LocalDensity.current) { wide.toPx() }
    val push = if (still) 0f else width
    Box(
      Modifier
        .fillMaxSize()
        .then(if (still) Modifier else Modifier.receded({ shown.value }, shift = width))
        .then(if (open) Modifier.clearAndSetSemantics {} else Modifier),
    ) { page() }
    if (open || out) {
      PredictiveBackHandler(enabled = open) { events ->
        try {
          events.collect { shown.snapTo(1f - it.progress * 0.4f) }
          onClose()
        } catch (err: CancellationException) {
          scope.launch { shown.animateTo(1f, Motion.travel(0.001f)) }
          throw err
        }
      }
      val drag =
        Modifier.draggable(
          rememberDraggableState { delta -> scope.launch { shown.snapTo((shown.value + delta / width).coerceIn(0f, 1f)) } },
          Orientation.Horizontal,
          onDragStarted = { shown.stop() },
          onDragStopped = { speed ->
            if (speed < -600f || (speed < 600f && shown.value < 0.6f)) {
              onClose()
              // Already closed by the caller's state if the drag began while closing.
              shown.animateTo(0f, Motion.travel(0.001f))
            } else {
              shown.animateTo(1f, Motion.travel(0.001f))
            }
          },
        )
      // What is left of the page: a tap or a pull there brings it back.
      Box(
        Modifier
          .fillMaxSize()
          .graphicsLayer { translationX = push * shown.value }
          .then(drag)
          .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClickLabel = "关闭子聊天列表", onClick = onClose),
      )
      Box(
        Modifier
          .fillMaxHeight()
          .width(wide)
          // Comes a little slower than the page leaves, so it reads as lying underneath.
          .graphicsLayer {
            translationX = if (still) 0f else -size.width * 0.3f * (1f - shown.value)
            alpha = (if (still) shown.value else shown.value * 2f).coerceIn(0f, 1f)
          }.background(LocalGlass.current.base)
          .then(drag)
          .pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } },
      ) { drawer() }
    }
  }
}

/** The drawer as it is today: the name, the list, and whatever sits at its foot. */
@Composable
internal fun RoomDrawer(
  rooms: List<PinkieRoom>,
  support: RoomSupport,
  directMode: Boolean,
  mainKey: String,
  current: String,
  sessions: List<ChatSessionEntry>,
  /** Why the list could not be read just now. */
  problem: String?,
  actions: RoomActions,
  onOpen: (String) -> Unit,
  footer: @Composable () -> Unit = {},
) {
  Column(
    Modifier
      .fillMaxSize()
      .statusBarsPadding()
      .navigationBarsPadding()
      .imePadding()
      .padding(horizontal = 12.dp, vertical = 10.dp),
  ) {
    Text("Pinkie", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, color = LocalGlass.current.ink, modifier = Modifier.padding(start = 8.dp, bottom = 10.dp))
    RoomList(rooms, support, directMode, mainKey, current, sessions, problem, actions, onOpen, Modifier.weight(1f).fillMaxWidth())
    footer()
  }
}
