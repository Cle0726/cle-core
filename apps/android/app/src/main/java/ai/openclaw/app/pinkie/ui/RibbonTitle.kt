package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.R
import android.os.SystemClock
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.drawscope.inset
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlin.math.cos
import kotlin.math.pow

internal fun ribbonPosition(
  x: Float,
  width: Int,
): Float = (x / width.coerceAtLeast(1)).coerceIn(0f, 1f)

@Composable
internal fun RibbonTitle(
  cue: String,
  points: Float = 34f,
  working: Boolean = false,
  state: Signature = Signature.Name,
  scope: String? = null,
  tool: String? = null,
  visible: Boolean = true,
) {
  val color = accent(isSystemInDarkTheme())
  val context = LocalContext.current
  var copper by remember { mutableStateOf<Copperplate?>(null) }
  var failed by remember { mutableStateOf(false) }
  LaunchedEffect(Unit) {
    copper = withContext(Dispatchers.Default) { runCatching { Copperplate.load(context) }.getOrNull() }
    failed = copper == null
  }
  val scale = rememberCoroutineScope().coroutineContext[MotionDurationScale]?.scaleFactor ?: 1f
  val title = InkTitle(state, scope?.let { state.caption(it, tool) }.orEmpty())
  val stage = remember(cue) { InkStage(title) }
  var frame by remember(stage) { mutableStateOf(stage.frame) }
  val shown by remember(stage) { derivedStateOf { frame.title } }
  var dragging by remember(stage) { mutableStateOf(false) }
  var written by remember(cue) { mutableFloatStateOf(if (working || scale <= 0f) 1f else 0f) }
  val width = (points * 3.52f).dp
  val art = copper

  // The introductory letter and sign-in keep their own replay speed. Chat starts at rest.
  if (scope == null) {
    LaunchedEffect(cue, dragging, working, scale) {
      if (dragging) return@LaunchedEffect
      val duration =
        when {
          cue == "letter" -> 2880
          points > 40f -> 1720
          else -> 1180
        }
      if (working || scale <= 0f) {
        written = 1f
      } else {
        animate(written, 1f, animationSpec = tween(((1f - written) * duration).toInt(), easing = LinearEasing)) { value, _ ->
          written = value
        }
      }
    }
  } else {
    LaunchedEffect(stage, title, dragging, visible, scale, art) {
      if (!visible || art == null) return@LaunchedEffect
      if (dragging && !state.urgent && scale > 0f) return@LaunchedEffect
      dragging = false
      var last = SystemClock.uptimeMillis()
      stage.request(title, last, reduced = scale <= 0f)
      frame = stage.frame
      while (stage.moving || stage.wakeAt != null) {
        val wake = stage.wakeAt
        if (wake != null) {
          delay(wake - SystemClock.uptimeMillis())
          last = SystemClock.uptimeMillis()
          stage.advance(0f, last)
        } else {
          val now = withFrameNanos { it / 1_000_000L }
          stage.advanceFrame((now - last) / scale, SystemClock.uptimeMillis())
          last = maxOf(now, last)
          frame = stage.frame
        }
      }
    }
  }

  val caption = shown.caption
  Box(
    Modifier
      .size(width, (points * 1.37f).dp)
      .semantics { contentDescription = if (caption.isEmpty()) "Pinkie" else "Pinkie · $caption" }
      .pointerInput(stage, scale, state.urgent) {
        if (scale <= 0f || state.urgent) return@pointerInput

        fun scrub(x: Float) {
          val position = ribbonPosition(x, size.width)
          if (scope == null) {
            written = position
          } else {
            stage.scrub(position)
            frame = stage.frame
          }
        }

        detectHorizontalDragGestures(
          onDragStart = {
            if (frame.title.picture == Signature.Name) {
              dragging = true
              scrub(it.x)
            }
          },
          onDragEnd = { dragging = false },
          onDragCancel = { dragging = false },
        ) { change, _ -> if (dragging) scrub(change.position.x) }
      },
    contentAlignment = Alignment.Center,
  ) {
    if (failed) Text("Pinkie", fontFamily = cormorant, fontWeight = FontWeight.Medium, fontStyle = FontStyle.Italic, fontSize = points.sp, color = color)
    if (art != null) {
      val picture = shown.picture
      val pointer = if (picture == Signature.Pointer) painterResource(R.drawable.pinkie_curl) else null
      var motionMs by remember(picture) { mutableFloatStateOf(0f) }
      // Only a live action moves after the pen stops. Read its clock in draw, never in composition.
      LaunchedEffect(picture, visible, scale) {
        if (!visible || !picture.busy || scale <= 0f) return@LaunchedEffect
        var previous = withFrameNanos { it }
        while (true) {
          val now = withFrameNanos { it }
          motionMs += (now - previous) / 1_000_000f / scale
          previous = now
        }
      }
      Canvas(Modifier.fillMaxSize()) {
        val ms = if (scale <= 0f) 0f else motionMs
        drawIntoCanvas { target ->
          val canvas = target.nativeCanvas
          canvas.save()
          if (scope == null) {
            canvas.scale(size.width / 1200f, size.height / 470f)
            art.sign(canvas, written, color.toArgb())
          } else {
            canvas.translate(0f, 8.5.dp.toPx() * frame.rest)
            canvas.scale(size.width / 120f, size.height / 47f)
            art.title(canvas, frame, color.toArgb(), ms)
          }
          canvas.restore()
        }
        if (pointer != null && frame.drawn > 0f) {
          val pulse = if (ms > 0f) cos(ms / 2600.0 * 2 * Math.PI).coerceAtLeast(0.0).pow(12).toFloat() else 0f
          val side = 37.dp.toPx() * inkEase(frame.drawn) * (1f - 0.035f * pulse)
          inset((size.width - side) / 2f, (size.height - side) / 2f) {
            with(pointer) { draw(size) }
          }
        }
      }
    }
  }
  if (scope != null) InkCaption({ frame }, width, color)
}

@Composable
private fun InkCaption(
  current: () -> InkFrame,
  width: Dp,
  color: Color,
) {
  val frame = current()
  // The bar has a fixed height: the caption keeps its size in dp so large text is not cut in half.
  val captionSize = with(LocalDensity.current) { 13.dp.toSp() }
  val captionLine = with(LocalDensity.current) { 17.dp.toSp() }
  Box(Modifier.size(width, 17.dp).clearAndSetSemantics { }, contentAlignment = Alignment.Center) {
    if (frame.title.caption.isNotEmpty()) {
      Text(
        frame.title.caption,
        modifier = Modifier.offset(y = (4f * frame.captionY).dp),
        style = MaterialTheme.typography.labelSmall,
        color = color.copy(alpha = color.alpha * frame.captionAlpha),
        fontWeight = FontWeight.SemiBold,
        fontSize = captionSize,
        lineHeight = captionLine,
        maxLines = 1,
      )
    }
  }
}
