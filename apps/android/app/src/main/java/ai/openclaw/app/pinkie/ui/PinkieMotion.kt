package ai.openclaw.app.pinkie.ui

import android.app.ActivityManager
import android.os.Build
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeProgressive
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.HazeStyle
import dev.chrisbanes.haze.hazeEffect
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// One way of moving for the whole app. The system's animator scale still applies to all of it.
internal object Motion {
  /** Anything that travels: pages, sheets, cards. It arrives once, without a wobble. */
  fun <T> travel(threshold: T? = null): FiniteAnimationSpec<T> = spring(dampingRatio = 0.88f, stiffness = 380f, visibilityThreshold = threshold)

  /** Out of the thing that was tapped, and back into it: a touch livelier going than coming home. */
  fun grow(back: Boolean): FiniteAnimationSpec<Float> = spring(dampingRatio = if (back) 0.95f else 0.8f, stiffness = if (back) 420f else 340f, visibilityThreshold = 0.001f)

  /** Anything that only changes how solid it is. */
  fun <T> fade(): FiniteAnimationSpec<T> = tween(durationMillis = 200, easing = FastOutSlowInEasing)
}

/** Long enough for a leaving sheet to be gone. */
private const val LEAVE_MS = 600L

/** True inside a sheet that has been closed and is on its way out. */
internal val LocalLeaving = compositionLocalOf { false }

/**
 * Keeps what was shown long enough to leave: whoever closes it, by a button or by moving on to
 * another, the old one goes out the way it came instead of vanishing.
 */
@Composable
internal fun <T : Any> Presence(
  target: T?,
  content: @Composable (T) -> Unit,
) {
  val held = remember { mutableStateListOf<T>() }
  LaunchedEffect(target) {
    if (target != null) {
      held.remove(target)
      held.add(target)
    }
  }
  // The new one is drawn in the same frame, on top of whatever is still leaving.
  val drawn = if (target != null && target !in held) held + target else held.toList()
  drawn.forEach { item ->
    key(item) {
      val leaving = item != target
      LaunchedEffect(leaving) {
        if (leaving) {
          delay(LEAVE_MS)
          held.remove(item)
        }
      }
      CompositionLocalProvider(LocalLeaving provides leaving) { content(item) }
    }
  }
}

/**
 * Pages lie on top of each other: the new one slides in while the one underneath gives way and dims,
 * and going back is the same movement in reverse, under the finger when the system back gesture is used.
 */
@Composable
internal fun <T : Any> PageStack(
  page: T?,
  onBack: () -> Unit,
  under: @Composable () -> Unit,
  over: @Composable (T) -> Unit,
) {
  val shown = remember { Animatable(if (page != null) 1f else 0f) }
  var held by remember { mutableStateOf(page) }
  val current = page ?: held
  val back by rememberUpdatedState(onBack)
  val scope = rememberCoroutineScope()
  LaunchedEffect(page) {
    if (page != null) {
      held = page
      shown.animateTo(1f, Motion.travel(0.001f))
    } else {
      shown.animateTo(0f, Motion.travel(0.001f))
      held = null
    }
  }
  Box(Modifier.fillMaxSize()) {
    Box(
      Modifier
        .fillMaxSize()
        .graphicsLayer { translationX = -size.width * 0.24f * shown.value }
        .drawWithContent {
          drawContent()
          if (shown.value > 0f) drawRect(Color.Black.copy(alpha = 0.16f * shown.value.coerceIn(0f, 1f)))
        }.then(if (page != null) Modifier.clearAndSetSemantics {} else Modifier),
    ) { under() }
    if (current != null) {
      // Registered before the page's own handlers, so those still come first.
      PredictiveBackHandler(enabled = page != null) { events ->
        try {
          events.collect { shown.snapTo(1f - it.progress * 0.5f) }
          back()
        } catch (err: CancellationException) {
          scope.launch { shown.animateTo(1f, Motion.travel(0.001f)) }
          throw err
        }
      }
      Box(
        Modifier
          .fillMaxSize()
          .graphicsLayer { translationX = size.width * (1f - shown.value) }
          // Nothing underneath can be touched through the page.
          .pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } },
      ) { over(current) }
    }
  }
}

/** Something that comes and goes above the composer without making its neighbours jump. */
@Composable
internal fun <T : Any> Arrival(
  value: T?,
  modifier: Modifier = Modifier,
  identity: (T) -> Any = { it },
  content: @Composable (T) -> Unit,
) {
  // What is leaving still shows what it was.
  val last = remember { arrayOfNulls<Any>(1) }
  if (value != null) last[0] = value
  AnimatedVisibility(
    visible = value != null,
    modifier = modifier,
    enter = expandVertically(Motion.travel(), expandFrom = Alignment.Top) + fadeIn(Motion.fade()),
    exit = shrinkVertically(Motion.travel(), shrinkTowards = Alignment.Top) + fadeOut(Motion.fade()),
  ) {
    @Suppress("UNCHECKED_CAST")
    val shown = value ?: last[0] as? T
    if (shown != null) {
      AnimatedContent(
        targetState = shown,
        contentKey = identity,
        transitionSpec = { fadeIn(Motion.fade()) togetherWith fadeOut(Motion.fade()) using SizeTransform(clip = false) },
        label = "arrival",
      ) { content(it) }
    }
  }
}

/** How solid a line is on its way out, along a curve that has no visible start or end. */
private val EDGE_CURVE = floatArrayOf(0f, 0.156f, 0.5f, 0.844f, 1f)

private fun edgeStops(out: Boolean): Array<Pair<Float, Color>> = Array(EDGE_CURVE.size) { at -> at / 4f to Color.Black.copy(alpha = EDGE_CURVE[if (out) 4 - at else at]) }

/**
 * Lines scrolled past the top thin out instead of being cut: gone above [topClear], whole again
 * [topFade] below that. At the other end they are gone before the composer lying [bottom] high.
 */
internal fun Modifier.fadeEdges(
  topClear: Dp,
  topFade: Dp,
  bottom: Dp,
): Modifier =
  graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
    drawContent()
    val start = topClear.toPx()
    val end = start + topFade.toPx()
    drawRect(Brush.verticalGradient(*edgeStops(out = false), startY = start, endY = end), size = Size(size.width, end), blendMode = BlendMode.DstIn)
    val floor = size.height - bottom.toPx()
    val from = floor - 56.dp.toPx()
    if (bottom > 0.dp && from > end) {
      drawRect(
        Brush.verticalGradient(*edgeStops(out = true), startY = from, endY = floor + 4.dp.toPx()),
        topLeft = Offset(0f, from),
        size = Size(size.width, size.height - from),
        blendMode = BlendMode.DstIn,
      )
    }
  }

/**
 * Blur over [lines] that grows towards the edge where they fade out. Android 13 and up on phones with
 * memory to spare; the others keep the fade alone, which costs nothing.
 */
@Composable
internal fun EdgeBlur(
  lines: HazeState,
  height: Dp,
  top: Boolean,
  modifier: Modifier = Modifier,
) {
  if (Build.VERSION.SDK_INT < 33 || height <= 0.dp) return
  val context = LocalContext.current
  val modest = remember(context) { context.getSystemService(ActivityManager::class.java)?.isLowRamDevice == true }
  if (modest) return
  val style = HazeStyle(backgroundColor = Color.Transparent, tints = emptyList(), blurRadius = 14.dp, noiseFactor = 0f)
  Box(
    modifier.fillMaxWidth().height(height).hazeEffect(lines, style) {
      progressive = HazeProgressive.verticalGradient(startIntensity = if (top) 1f else 0f, endIntensity = if (top) 0f else 1f)
    },
  )
}
