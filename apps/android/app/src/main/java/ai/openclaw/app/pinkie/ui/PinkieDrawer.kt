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
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.lerp
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.toSize
import dev.chrisbanes.haze.HazeState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** Let go past this much of its width, or flicked this fast, and the drawer goes. */
private const val PUSHED_AWAY = 0.3f
private const val FLICK = 1200f

/**
 * The menu's panel. It slides out from the left, follows the finger that pushes it back, and closed any
 * other way it shrinks into the key at the top left that opened it ([from]).
 */
@Composable
internal fun GlassDrawer(
  behind: HazeState,
  from: GrowFrom?,
  onClose: () -> Unit,
  title: String,
  /** Painted on the glass, inside its outline: the side chats lie the panel with letter paper. */
  ground: Modifier = Modifier,
  content: @Composable ColumnScope.() -> Unit,
) {
  val colors = LocalGlass.current
  val leaving = LocalLeaving.current
  val scope = rememberCoroutineScope()
  val haptics = LocalHapticFeedback.current
  val close by rememberUpdatedState(onClose)
  var place by remember { mutableStateOf<Rect?>(null) }
  // How far out it is: 0 is off the left edge, 1 is in place.
  val deck = LocalDeck.current
  val pull = deck?.drawer
  val out = remember { Animatable(pull ?: 0f) }

  fun progress() = deck?.drawer ?: out.value
  // What is left of its outline: 1 is all of it, 0 is the key.
  val whole = remember { Animatable(1f) }
  var pushed by remember { mutableStateOf(false) }
  var width by remember { mutableFloatStateOf(1f) }
  LaunchedEffect(leaving, place != null, pull != null) {
    if (pull != null) {
      snapshotFlow { deck.drawer }.collect { if (it != null) out.snapTo(it) }
      return@LaunchedEffect
    }
    if (place == null) return@LaunchedEffect
    val velocity = deck?.drawerVelocity ?: 0f
    deck?.drawerVelocity = 0f
    if (!leaving) {
      pushed = false
      launch { whole.animateTo(1f, Motion.grow(false)) }
      out.animateTo(1f, Motion.grow(false), velocity)
    } else if (pushed || from == null) {
      out.animateTo(0f, Motion.grow(true), velocity)
    } else {
      whole.animateTo(0f, Motion.grow(true))
    }
  }
  val cover = LocalCover.current
  val layer = remember { Any() }
  LaunchedEffect(cover) { snapshotFlow { (progress() * whole.value).coerceIn(0f, 1f) }.collect { cover?.set(layer, it) } }
  DisposableEffect(cover) { onDispose { cover?.clear(layer) } }
  PredictiveBackHandler(enabled = !leaving) { events ->
    try {
      events.collect { out.snapTo(1f - it.progress * 0.25f) }
      close()
    } catch (err: CancellationException) {
      scope.launch { out.animateTo(1f, Motion.grow(false)) }
      throw err
    }
  }

  // Where the finger has pushed it, counted as the events come: the animation may lag a frame behind.
  var finger by remember { mutableFloatStateOf(1f) }

  fun settle(velocity: Float) {
    // Pushed far enough, only a real fling back keeps it: a slow device can report a small speed backwards.
    if (velocity < -FLICK || (finger < 1f - PUSHED_AWAY && velocity < FLICK)) {
      pushed = true
      haptics.performHapticFeedback(HapticFeedbackType.GestureThresholdActivate)
      close()
    } else {
      scope.launch { out.animateTo(1f, Motion.grow(false), velocity / width) }
    }
  }
  val drag =
    rememberDraggableState { pixels ->
      finger = (finger + pixels / width).coerceIn(0f, 1f)
      val to = finger
      scope.launch { out.snapTo(to) }
    }
  val push = Modifier.draggable(drag, Orientation.Horizontal, onDragStarted = { finger = out.value }, onDragStopped = { settle(it) })

  Box(Modifier.fillMaxSize()) {
    Box(
      Modifier
        .fillMaxSize()
        .graphicsLayer { alpha = (progress() * whole.value).coerceIn(0f, 1f) }
        .background(colors.scrim)
        // On the way out, touches already reach the page again.
        .then(
          if (leaving) {
            Modifier
          } else {
            push.clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClickLabel = "关闭", onClick = onClose)
          },
        ),
    )
    // The drag is read by this box, which stays put: read on the sheet it moves, the finger's
    // travel is partly cancelled by the sheet's own and a slow push springs back open.
    Box(
      Modifier
        .fillMaxWidth(DRAWER_WIDTH)
        .fillMaxHeight()
        .onGloballyPositioned {
          place = Rect(it.positionInWindow(), it.size.toSize())
          width = maxOf(it.size.width.toFloat(), 1f)
        }.then(if (leaving) Modifier else push),
    ) {
      val rest = place
      val open = whole.value
      val corner = with(LocalDensity.current) { Radii.SHEET.toPx() }
      // The left edge lies on the screen's own, so its corners are pushed off it.
      val outline =
        rest?.let {
          val full = Rect(Offset(-corner, 0f), it.bottomRight - it.topLeft)
          val key = from?.rect?.translate(-it.left, -it.top) ?: full
          val radius = if (from == null) corner else from.radius + (corner - from.radius) * open
          Grown(lerp(key, full, open), radius.coerceAtLeast(0f))
        } ?: Grown(Rect.Zero, 0f)
      Column(
        Modifier
          .fillMaxSize()
          .graphicsLayer {
            translationX = -size.width * (1f - progress())
            alpha = if (rest == null) 0f else (open / 0.16f).coerceIn(0f, 1f)
          }.then(
            if (leaving) {
              Modifier
            } else {
              Modifier.clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {}
            },
          ).glass(behind, outline, Material.Hero)
          .then(ground)
          .graphicsLayer { alpha = ((open - 0.3f) / 0.55f).coerceIn(0f, 1f) }
          .statusBarsPadding()
          .navigationBarsPadding()
          .padding(horizontal = Space.L, vertical = Space.M),
      ) {
        if (title.isNotBlank()) {
          Text(title, Modifier.padding(start = Space.XS), fontFamily = cormorant, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.SemiBold, color = colors.ink)
          Spacer(Modifier.size(Space.M))
        }
        CompositionLocalProvider(LocalGrowFrom provides null) { content() }
      }
    }
  }
}
