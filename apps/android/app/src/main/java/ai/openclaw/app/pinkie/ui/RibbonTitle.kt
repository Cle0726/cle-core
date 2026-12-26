package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.R
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal fun ribbonPosition(
  x: Float,
  width: Int,
): Float = (x / width.coerceAtLeast(1)).coerceIn(0f, 1f)

internal enum class Signature { Name, Thinking, Pointer }

internal fun signature(
  pending: Boolean,
  operating: Boolean,
  controlled: Boolean,
): Signature =
  when {
    controlled -> Signature.Name
    operating -> Signature.Pointer
    pending -> Signature.Thinking
    else -> Signature.Name
  }

@Composable
internal fun RibbonTitle(
  cue: String,
  points: Float = 34f,
  working: Boolean = false,
  state: Signature = Signature.Name,
) {
  val color = accent(isSystemInDarkTheme())
  val context = LocalContext.current
  var copper by remember { mutableStateOf<Copperplate?>(null) }
  var failed by remember { mutableStateOf(false) }
  LaunchedEffect(Unit) {
    copper = withContext(Dispatchers.Default) { runCatching { Copperplate.load(context) }.getOrNull() }
    failed = copper == null
  }
  val pen = remember { Animatable(0f) }
  var finger by remember { mutableStateOf<Float?>(null) }
  var resume by remember { mutableStateOf<Float?>(null) }
  var previous by remember { mutableStateOf(Signature.Name) }
  var from by remember { mutableStateOf(Signature.Name) }
  LaunchedEffect(cue, state, copper, finger == null) {
    if (copper == null || finger != null) return@LaunchedEffect
    from = previous
    previous = state
    val start = if (state == Signature.Name) resume ?: 0f else 0f
    resume = null
    val duration =
      when (state) {
        Signature.Thinking -> 2420
        Signature.Pointer -> 720
        Signature.Name -> if (points > 40f) 1720 else 1180
      }
    pen.snapTo(start)
    pen.animateTo(1f, tween((duration * (1f - start)).toInt().coerceAtLeast(1), easing = LinearEasing))
  }
  Box(
    Modifier
      .size((points * 3.52f).dp, (points * 1.37f).dp)
      .semantics { contentDescription = "Pinkie" }
      .pointerInput(Unit) {
        detectHorizontalDragGestures(
          onDragStart = { finger = ribbonPosition(it.x, size.width) },
          onDragEnd = {
            resume = finger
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
      Canvas(Modifier.fillMaxSize()) {
        val p = finger ?: pen.value
        val ink = color.toArgb()
        drawIntoCanvas { target ->
          val c = target.nativeCanvas
          c.save()
          c.scale(size.width / 1200f, size.height / 470f)
          when {
            finger != null -> art.sign(c, p, ink)
            state == Signature.Name -> art.sign(c, if (working) 1f else p, ink)
            state == Signature.Thinking -> {
              if (p < 0.13f) {
                val k = 1f - p / 0.13f
                c.save()
                c.scale(k, k, 600f, 230f)
                art.sign(c, 1f, ink)
                c.restore()
              }
              art.portrait(c, ((p - 0.07f) / 0.93f).coerceAtLeast(0f), ink)
            }
            p < 0.77f -> {
              if (from == Signature.Thinking && p < 0.27f) art.portrait(c, 1f, ink)
              if (p > 0.12f) {
                c.saveLayerAlpha(null, (255 * minOf((p - 0.12f) / 0.2f, (0.77f - p) / 0.18f).coerceIn(0f, 1f)).toInt())
                art.morph(c, (p - 0.12f) / 0.48f, ink)
                c.restore()
              }
            }
          }
          c.restore()
        }
      }
      if (state == Signature.Pointer && finger == null) {
        Image(
          painterResource(R.drawable.pinkie_curl),
          contentDescription = null,
          modifier =
            Modifier.size(39.dp).graphicsLayer {
              alpha = ((pen.value - 0.58f) / 0.17f).coerceIn(0f, 1f)
              translationY = 5.dp.toPx() * ((pen.value - 0.64f) / 0.36f).coerceIn(0f, 1f)
            },
        )
      }
    }
  }
}
