package ai.openclaw.app.pinkie.ui

import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.lerp
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * A side chat is a page over the main one: it comes in from the right, and the system back gesture
 * carries it out under the finger. [room] is null on the main chat; [canBack] is false while
 * something lies over the chat.
 */
@Composable
internal fun RoomPage(
  room: String?,
  canBack: Boolean,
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
  // 0 is still the row it was opened from, 1 is the whole page.
  val grown = remember { Animatable(1f) }
  var from by remember { mutableStateOf<Rect?>(null) }
  var at by remember { mutableStateOf(Offset.Zero) }
  LaunchedEffect(room) {
    if (room == shown) return@LaunchedEffect
    val entering = room != null
    shown = room
    from = RoomGrow.from?.takeIf { entering }
    RoomGrow.from = null
    if (still) {
      away.snapTo(0f)
      grown.snapTo(1f)
    } else if (from != null) {
      away.snapTo(0f)
      grown.snapTo(0f)
      grown.animateTo(1f, Motion.travel(0.001f))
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
    PredictiveBackHandler(enabled = canBack) { events ->
      try {
        events.collect { away.snapTo(it.progress * 0.5f) }
        leave(0f)
      } catch (err: CancellationException) {
        scope.launch { away.animateTo(0f, Motion.travel(0.001f)) }
        throw err
      }
    }
  }
  Box(
    Modifier
      .fillMaxSize()
      .onSizeChanged { width = it.width.toFloat().coerceAtLeast(1f) }
      .onGloballyPositioned { at = it.positionInWindow() },
  ) {
    // Nothing is drawn under a pulled page: the wallpaper of the home screen is already there.
    Box(
      Modifier.fillMaxSize().graphicsLayer {
        translationX = width * away.value
        val row = from
        val open = grown.value
        if (row != null && open < 1f) {
          clip = true
          shape = Grown(lerp(row.translate(-at), Rect(Offset.Zero, size), open), Radii.CELL.toPx() * (1f - open))
          alpha = (open * 3f).coerceAtMost(1f)
        }
      },
    ) { content() }
  }
}

/** A side chat's name where Pinkie's signature usually is, with the way back to the main chat. */
@Composable
internal fun RoomTitle(
  name: String,
  state: String?,
  busy: Boolean = false,
  visible: Boolean = true,
  liveState: String? = null,
  onBack: () -> Unit,
) = LetterType { RoomName(name, state, busy, visible, liveState, onBack) }

/** The same passing gold as the main signature, clipped to the actual room name. */
@Composable
private fun roomInk(
  busy: Boolean,
  visible: Boolean,
): Modifier {
  val scale = rememberCoroutineScope().coroutineContext[MotionDurationScale]?.scaleFactor ?: 1f
  if (!visible || scale <= 0f) return Modifier
  var until by remember { mutableStateOf(0L) }
  var phase by remember { mutableFloatStateOf(INK_FIRST_PHASE) }
  LaunchedEffect(busy) {
    if (busy) {
      phase = INK_FIRST_PHASE
      until = android.os.SystemClock.uptimeMillis() + INK_FIRST_BEAT_MS
    } else {
      delay((until - android.os.SystemClock.uptimeMillis()).coerceAtLeast(0L))
      until = 0L
    }
  }
  if (!busy && until == 0L) return Modifier
  LaunchedEffect(scale) {
    val start = withFrameNanos { it }
    while (true) {
      val time = withFrameNanos { it }
      phase = (INK_FIRST_PHASE + (time - start) / 1_000_000f / scale / InkCue.Think.periodMs) % 1f
    }
  }
  val gold = stationeryGold()
  val fade = gold.copy(alpha = 0f)
  return Modifier.graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
    drawContent()
    val center = (phase * 1.72f - 0.36f) * size.width
    val radius = size.width * 0.3f
    if (radius > 0f) {
      drawRect(
        brush = Brush.horizontalGradient(listOf(fade, gold, fade), startX = center - radius, endX = center + radius),
        blendMode = BlendMode.SrcAtop,
      )
    }
  }
}

@Composable
private fun RoomName(
  name: String,
  state: String?,
  busy: Boolean,
  visible: Boolean,
  liveState: String?,
  onBack: () -> Unit,
) {
  val colors = LocalGlass.current
  val accent = MaterialTheme.colorScheme.primary
  val subtitle = liveState?.takeIf { it.isNotBlank() } ?: state
  val press = remember { MutableInteractionSource() }
  Column(
    horizontalAlignment = Alignment.CenterHorizontally,
    modifier =
      Modifier
        .height(64.dp)
        .jelly(press, down = 0.96f)
        .clickable(interactionSource = press, indication = null, onClickLabel = "返回主对话", onClick = onBack)
        .padding(horizontal = 12.dp, vertical = 4.dp),
  ) {
    Text(name, modifier = roomInk(busy, visible), maxLines = 1, overflow = TextOverflow.Ellipsis, fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 18.sp, lineHeight = 24.sp, color = colors.ink)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
      Text(
        if (subtitle == null) "‹ 主对话" else "‹ 主对话 · $subtitle",
        maxLines = 1,
        fontFamily = songti,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        color = if (busy) accent else colors.inkSoft,
      )
    }
  }
}
