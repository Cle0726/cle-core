package ai.openclaw.app.pinkie.ui

import android.animation.ValueAnimator
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.lerp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.drawText
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.math.roundToInt
import androidx.compose.ui.graphics.lerp as blend

internal enum class FlightEvent { Send, Land, Fail, Cancel, Reduce }

// Pinkie maps Reject to a double click. A failed send gets one heavier pulse.
internal val sendFailurePulse = HapticFeedbackType.LongPress

internal class SendFlights {
  var layout: TextLayoutResult? = null
  var field = Rect.Zero
  var shell = Rect.Zero
  private val active = mutableStateMapOf<String, Flight>()
  private var viewport: LazyListState? = null

  @Composable
  fun AnchorSends(list: LazyListState) {
    DisposableEffect(this, list) {
      viewport = list
      onDispose { viewport = null }
    }
  }

  operator fun get(id: String?) = id?.let { active[it] }

  val airborne get() = active.values.toList()
  val sharing get() = active.values.any { it.attachments }
  val atRest by derivedStateOf { active.values.lastOrNull { it.t.value == 0f } }
  val lifting by derivedStateOf { active.values.any { it.t.value < 0.3f } }

  fun update(
    id: String,
    event: FlightEvent,
    motion: Boolean = true,
    fileNames: List<String> = emptyList(),
  ) {
    when (event) {
      FlightEvent.Send -> if (motion && !field.isEmpty && !shell.isEmpty) active[id] = Flight(id, field, shell, layout, fileNames.toList())

      // Failure changes delivery status, never the position of a message already on its way.
      FlightEvent.Fail -> active[id]?.failed = true

      FlightEvent.Land, FlightEvent.Cancel -> active.remove(id)

      FlightEvent.Reduce -> active.clear()
    }
  }

  fun launch(
    id: String,
    fileNames: List<String> = emptyList(),
  ) {
    // Anchor in the insertion measure pass. Keeping the old first visible key
    // until the scroll effect runs puts the new row behind the composer for a frame.
    viewport?.requestScrollToItem(0)
    update(id, FlightEvent.Send, ValueAnimator.areAnimatorsEnabled(), fileNames)
  }
}

// Let the original glass and the morphing send key show through as the paper lifts.
internal fun liftFill(progress: Float): Float = (progress / 0.25f).coerceIn(0f, 1f)

internal fun attachmentScale(
  bounds: Rect,
  target: Rect,
): Float = if (target.isEmpty) 0f else minOf(1f, bounds.width / target.width, bounds.height / target.height)

// An asynchronously decoded photo can be taller than the rest of the conversation.
// Measure at full size, then release space from the bottom in step with the lift.
internal fun Modifier.makeRoom(flight: Flight?): Modifier {
  if (flight == null) return this
  return layout { measurable, constraints ->
    val row = measurable.measure(constraints)
    val height = (row.height * flight.t.value).roundToInt().coerceAtLeast(1).coerceIn(constraints.minHeight, constraints.maxHeight)
    layout(row.width, height) { row.place(0, height - row.height) }
  }
}

internal class Flight(
  val id: String,
  val field: Rect,
  val shell: Rect,
  val source: TextLayoutResult?,
  // The transport may already have removed its pending post while the photo is decoding.
  val fileNames: List<String>,
) {
  val attachments get() = fileNames.isNotEmpty()
  val t = Animatable(0f)
  var failed by mutableStateOf(false)
  var target by mutableStateOf(Rect.Zero)
  var content by mutableStateOf<GraphicsLayer?>(null)
}

@Composable
internal fun Modifier.holdSourceHeight(flights: SendFlights): Modifier {
  val source = flights.atRest ?: return this
  return heightIn(min = with(LocalDensity.current) { source.field.height.toDp() })
}

internal fun Modifier.flightOrigin(
  flights: SendFlights,
  field: Boolean = false,
) = onGloballyPositioned {
  val bounds = Rect(it.positionInRoot(), it.size.toSize())
  if (field) flights.field = bounds else flights.shell = bounds
}

// Record the measured row itself. Exactly one draw site owns the pixels in each frame.
// The overlay is outside the lazy viewport and above the composer, so neither clips the lift.
@Composable
internal fun Modifier.flightTarget(flight: Flight?): Modifier {
  if (flight == null) return this
  val layer = rememberGraphicsLayer()
  return onGloballyPositioned {
    flight.target = Rect(it.positionInRoot(), it.size.toSize())
  }.drawWithContent {
    // Keep ownership until the row has recomposed with its own shape and fill.
    // The animation can reach 1 a frame before the lazy item is recomposed.
    layer.record { this@drawWithContent.drawContent() }
    flight.content = layer
  }
}

@Composable
internal fun FlightOverlay(flights: SendFlights) {
  val colors = LocalGlass.current
  val fill = myBubble()
  val blank = sheetPaper()
  val shade = if (isSystemInDarkTheme()) Color.Black else blend(Color(PinkieSkin.light.ground), Color.Black, 0.62f)
  for (flight in flights.airborne) {
    key(flight.id) {
      val paper = rememberGraphicsLayer()
      LaunchedEffect(flight) {
        // A row may be offscreen after switching chats or scrolling away.
        // A photo also has to finish asynchronous decoding before its row can be measured.
        val placementTimeout = if (flight.attachments) 4500L else 1500L
        val placed = withTimeoutOrNull(placementTimeout) { snapshotFlow { !flight.target.isEmpty && flight.content != null }.first { it } }
        if (placed == true && ValueAnimator.areAnimatorsEnabled()) {
          flight.t.animateTo(1f, tween(340, easing = CubicBezierEasing(0.21f, 0.72f, 0.24f, 1f)))
          flights.update(flight.id, FlightEvent.Land)
        } else {
          flights.update(flight.id, FlightEvent.Cancel)
        }
      }
      var origin by remember { mutableStateOf(Offset.Zero) }
      Canvas(Modifier.fillMaxSize().onPage(HomeTab.CHAT).onGloballyPositioned { origin = it.positionInRoot() }) {
        val t = flight.t.value
        val layer = flight.content
        if (t == 0f || layer == null || layer.isReleased || flight.target.isEmpty) {
          if (t == 0f) {
            val field = flight.field.translate(-origin)
            clipRect(field.left, field.top, field.right, field.bottom) {
              flight.source?.let { drawText(it, colors.ink, field.topLeft) }
            }
          }
          return@Canvas
        }
        val arc = 4f * t * (1f - t)
        val delta = Offset(9.dp.toPx() * arc, -18.dp.toPx() * arc) - origin
        val bounds = lerp(flight.shell, flight.target, t).translate(delta)
        val up = liftFill(t)
        if (!flight.attachments) {
          // One piece of paper all the way: the composer's round corners turn into the bubble's,
          // its colour and shadow grow with it, and it lands exactly as the row draws it.
          fun corner(end: Dp) = CornerRadius(Radii.CARD.toPx() * (1f - t) + end.toPx() * t)
          val outline =
            Path().apply {
              addRoundRect(
                RoundRect(
                  rect = Rect(Offset.Zero, bounds.size),
                  topLeft = corner(Radii.CELL),
                  topRight = corner(Radii.CELL),
                  bottomRight = corner(5.dp),
                  bottomLeft = corner(Radii.CELL),
                ),
              )
            }
          paper.record(size = IntSize(bounds.width.roundToInt(), bounds.height.roundToInt())) { drawPath(outline, blend(blank, fill, up)) }
          paper.topLeft = IntOffset(bounds.left.roundToInt(), bounds.top.roundToInt())
          paper.setPathOutline(outline)
          paper.shadowElevation = Lift.Resting.elevation.toPx() * up
          paper.ambientShadowColor = shade
          paper.spotShadowColor = shade
          paper.alpha = up
          drawLayer(paper)
          layer.alpha = up
        }
        clipRect(bounds.left, bounds.top, bounds.right, bounds.bottom) {
          if (flight.attachments) {
            // Keep a tall photo and its caption together, without stretching either axis.
            val fit = attachmentScale(bounds, flight.target)
            translate(bounds.right - flight.target.width * fit, bounds.bottom - flight.target.height * fit) {
              scale(fit, fit, Offset.Zero) { drawLayer(layer) }
            }
          } else {
            val start = flight.field.topLeft - Offset(16.dp.toPx(), 11.dp.toPx())
            val at = lerp(start, flight.target.topLeft, t) + delta
            // The typed words are lifted out of the field and give way to the bubble's own.
            if (up < 1f) flight.source?.let { drawText(it, colors.ink, at + Offset(15.dp.toPx(), Space.M.toPx()), alpha = 1f - up) }
            translate(at.x, at.y) { drawLayer(layer) }
          }
        }
      }
    }
  }
}

@Composable
internal fun RetrySend(
  flight: Flight?,
  onRetry: () -> Unit,
) {
  // Reserve space on immediate rejection. The action must not precede its bubble.
  if (flight != null) {
    Box(Modifier.size(48.dp))
  } else {
    NotSent(onRetry)
  }
}

/** Under words that never left the phone. */
@Composable
internal fun NotSent(
  onRetry: () -> Unit,
  onDelete: (() -> Unit)? = null,
) {
  Row(verticalAlignment = Alignment.CenterVertically) {
    Text("没发出去", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.error)
    TextButton(onClick = onRetry) { Text("重试 ›") }
    if (onDelete != null) TextButton(onClick = onDelete) { Text("删除") }
  }
}

// Keep the same lazy item through waiting, the first chunk and subsequent chunks.
// Only the edge from empty to nonempty changes the content key.
@Composable
internal fun ReplySlot(
  text: String?,
  label: String = "正在落笔构思…",
  active: Boolean = true,
  streaming: Boolean = true,
  flight: Flight? = null,
  fromComputer: Boolean = false,
) {
  if (!ValueAnimator.areAnimatorsEnabled()) {
    if (text.isNullOrBlank()) ReplyPaper { Working(label, active, bare = true) } else PinkieText(text, streaming, fromComputer = fromComputer)
    return
  }
  val entrance = remember { Animatable(if (flight != null || text.isNullOrBlank()) 0f else 1f) }
  LaunchedEffect(flight) {
    // Lay out immediately to make room, reveal only as the bubble passes above the reply.
    if (flight != null) snapshotFlow { flight.t.value }.first { it >= 0.88f }
    entrance.animateTo(1f, Motion.grow(false))
  }
  Box(
    Modifier.makeRoom(flight?.takeIf { it.attachments }).graphicsLayer {
      transformOrigin = TransformOrigin(0.15f, 0f)
      // Both ways alike: the words may arrive mid-entrance and must never look squashed.
      scaleX = 0.88f + entrance.value * 0.12f
      scaleY = 0.88f + entrance.value * 0.12f
      alpha = entrance.value.coerceIn(0f, 1f)
      // Fading must not render off screen: that would cut the paper's shadow until the last frame.
      compositingStrategy = CompositingStrategy.ModulateAlpha
    },
  ) {
    val wide = text != null && ownsHorizontal(text)
    ReplyPaper(if (wide) Modifier.keepHorizontal() else Modifier) {
      AnimatedContent(
        targetState = text,
        contentKey = { it.isNullOrBlank() },
        transitionSpec = { fadeIn(tween(150, delayMillis = 60)) togetherWith fadeOut(tween(90)) },
        label = "reply",
      ) { shown ->
        if (shown.isNullOrBlank()) Working(label, active, bare = true) else ReplyWords(shown, streaming, fromComputer = fromComputer)
      }
    }
  }
}

@Composable
internal fun SendGlyph(stopping: Boolean) {
  val target = if (stopping) 1f else 0f
  val morph = if (ValueAnimator.areAnimatorsEnabled()) animateFloatAsState(target, Motion.travel(0.001f), label = "stop").value else target
  val ink = LocalContentColor.current
  Canvas(Modifier.size(22.dp).semantics { contentDescription = if (stopping) "停止" else "发送" }) {
    val unit = size.width / 24f

    fun mix(
      from: Float,
      to: Float,
    ) = (from + (to - from) * morph) * unit
    val path =
      Path().apply {
        moveTo(mix(12f, 12f), mix(2.7f, 5f))
        cubicTo(mix(14f, 17f), mix(6f, 5f), mix(17f, 19f), mix(9f, 5f), mix(20.2f, 19f), mix(10.4f, 9f))
        lineTo(mix(19.3f, 19f), mix(12.1f, 12f))
        lineTo(mix(13f, 19f), mix(7.2f, 15f))
        quadraticTo(mix(13f, 19f), mix(21f, 19f), mix(13f, 15f), mix(21f, 19f))
        lineTo(mix(11f, 9f), mix(21f, 19f))
        quadraticTo(mix(11f, 5f), mix(21f, 19f), mix(11f, 5f), mix(7.2f, 15f))
        lineTo(mix(4.7f, 5f), mix(12.1f, 12f))
        lineTo(mix(3.8f, 5f), mix(10.4f, 9f))
        cubicTo(mix(7f, 5f), mix(9f, 5f), mix(10f, 7f), mix(6f, 5f), mix(12f, 12f), mix(2.7f, 5f))
        close()
      }
    drawPath(path, ink)
  }
}
