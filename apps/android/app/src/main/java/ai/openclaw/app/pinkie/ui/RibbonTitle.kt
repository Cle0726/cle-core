package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.R
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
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
) {
  val color = accent(isSystemInDarkTheme())
  val context = LocalContext.current
  var copper by remember { mutableStateOf<Copperplate?>(null) }
  var failed by remember { mutableStateOf(false) }
  LaunchedEffect(Unit) {
    copper = withContext(Dispatchers.Default) { runCatching { Copperplate.load(context) }.getOrNull() }
    failed = copper == null
  }
  var shown by remember(cue) { mutableStateOf(Signature.Name) }
  var finger by remember(cue) { mutableStateOf<Float?>(null) }
  var resume by remember(cue) { mutableFloatStateOf(0f) }
  val candidate = scope?.let { state.caption(it, tool) }
  var caption by remember(cue, scope) { mutableStateOf<String?>(null) }
  LaunchedEffect(cue, state, candidate) {
    // One clock for picture and words, even when two tools share the same picture.
    delay(if (state == shown && candidate != caption) 480L else state.delayFrom(shown))
    resume = 0f
    shown = state
    caption = candidate
  }
  // A burst of different short commands should still acknowledge the start of work.
  val busy = state.busy
  LaunchedEffect(cue, busy) {
    if (busy) {
      delay(300)
      if (!shown.busy) {
        shown = Signature.Thinking
        if (scope != null) caption = Signature.Thinking.label
      }
    }
  }
  // Move only the drawing; shifting the chat or the touch target would interrupt a swipe.
  val settle by animateDpAsState(if (scope != null && caption.isNullOrEmpty()) 8.5.dp else 0.dp, tween(255), label = "ink rest")
  Box(
    Modifier
      .graphicsLayer { translationY = settle.toPx() }
      .size((points * 3.52f).dp, (points * 1.37f).dp)
      .semantics { contentDescription = caption?.takeIf { it.isNotEmpty() }?.let { "Pinkie · $it" } ?: "Pinkie" }
      .pointerInput(cue) {
        detectHorizontalDragGestures(
          onDragStart = { finger = ribbonPosition(it.x, size.width) },
          onDragEnd = {
            resume = finger ?: 0f
            finger = null
          },
          onDragCancel = { finger = null },
        ) { change, _ -> finger = ribbonPosition(change.position.x, size.width) }
      },
    contentAlignment = Alignment.Center,
  ) {
    val art = copper
    if (failed) Text("Pinkie", fontFamily = cormorant, fontWeight = FontWeight.Medium, fontStyle = FontStyle.Italic, fontSize = points.sp, color = color)
    if (art != null) {
      key(cue, finger == null) {
        Crossfade(if (finger == null) shown else Signature.Name, animationSpec = tween(255), label = "ink") { frame ->
          val duration =
            when {
              cue == "letter" -> 2880f
              points > 40f -> 1720f
              else -> 1180f
            }
          InkFrame(art, frame, color.toArgb(), duration, finger, resume, working)
        }
      }
    }
  }
  if (scope != null) {
    Crossfade(
      targetState = caption.orEmpty(),
      modifier = Modifier.clearAndSetSemantics { },
      animationSpec = tween(255),
      label = "ink caption",
    ) { text ->
      Box(Modifier.size((points * 3.52f).dp, 17.dp), contentAlignment = Alignment.Center) {
        if (text.isNotEmpty()) {
          Text(
            text,
            style = MaterialTheme.typography.labelSmall,
            color = color,
            fontWeight = FontWeight.SemiBold,
            fontSize = 13.sp,
            maxLines = 1,
          )
        }
      }
    }
  }
}

@Composable
private fun InkFrame(
  art: Copperplate,
  frame: Signature,
  color: Int,
  writingMs: Float,
  finger: Float?,
  resume: Float,
  working: Boolean,
) {
  var ms by remember { mutableFloatStateOf(0f) }
  var still by remember { mutableStateOf(false) }
  LaunchedEffect(frame, finger == null) {
    if (finger != null) return@LaunchedEffect
    val motion = coroutineContext[MotionDurationScale]
    val start = withFrameNanos { it }
    val offset = if (frame == Signature.Name) resume * writingMs else 0f
    do {
      val scale = motion?.scaleFactor ?: 1f
      still = scale <= 0f
      ms = if (still) 3000f else offset + (withFrameNanos { it } - start) / 1_000_000f / scale
    } while (!still && (frame != Signature.Name || ms < writingMs))
  }
  Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
    Canvas(Modifier.fillMaxSize()) {
      drawIntoCanvas { target ->
        val canvas = target.nativeCanvas
        canvas.save()
        canvas.scale(size.width / 120f, size.height / 47f)
        if (frame == Signature.Name || frame == Signature.Thinking) {
          canvas.save()
          canvas.scale(0.1f, 0.1f)
          if (frame == Signature.Name) {
            art.sign(canvas, finger ?: if (working) 1f else (ms / writingMs).coerceAtMost(1f), color)
          } else {
            art.portrait(canvas, (ms / 2250f).coerceAtMost(1f), color)
          }
          canvas.restore()
        }
        art.flourish(canvas, frame, ms, color, still)
        canvas.restore()
      }
    }
    if (frame == Signature.Pointer) {
      Image(
        painterResource(R.drawable.pinkie_curl),
        contentDescription = null,
        modifier =
          Modifier.size(37.dp).graphicsLayer {
            val pulse = cos(ms / 2600.0 * 2 * Math.PI).coerceAtLeast(0.0).pow(12).toFloat()
            val factor = if (still) 1f else (0.86f + 0.14f * (ms / 370f).coerceAtMost(1f)) * (1f - 0.035f * pulse)
            scaleX = factor
            scaleY = factor
          },
      )
    }
  }
}
