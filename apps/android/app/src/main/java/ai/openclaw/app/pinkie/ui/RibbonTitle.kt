package ai.openclaw.app.pinkie.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.PI
import kotlin.math.sin

internal fun ribbonPosition(
  x: Float,
  width: Int,
): Float = (x / width.coerceAtLeast(1)).coerceIn(0f, 1f)

// Keep the shaped italic word intact. Only the thread below it and its reflections travel.
@Composable
internal fun RibbonTitle(
  cue: String,
  points: Float = 34f,
  working: Boolean = false,
) {
  val ink = accent(androidx.compose.foundation.isSystemInDarkTheme())
  val gold = Color(0xFFC08A48)
  val pen = remember { Animatable(0f) }
  var finger by remember { mutableStateOf<Float?>(null) }
  LaunchedEffect(cue, working, finger == null) {
    if (finger == null) {
      pen.snapTo(0f)
      pen.animateTo(1f, tween(if (points > 40) 1340 else 980, easing = LinearEasing))
    }
  }
  val p = finger ?: pen.value
  val lift = sin(PI * p).toFloat().coerceAtLeast(0f)
  Box(
    Modifier
      .size((points * 3.52f).dp, (points * 1.37f).dp)
      .pointerInput(Unit) {
        detectHorizontalDragGestures(
          onDragStart = { finger = ribbonPosition(it.x, size.width) },
          onDragEnd = { finger = null },
          onDragCancel = { finger = null },
        ) { change, _ -> finger = ribbonPosition(change.position.x, size.width) }
      },
    contentAlignment = Alignment.Center,
  ) {
    Text(
      "Pinkie",
      fontFamily = cormorant,
      fontWeight = FontWeight.Medium,
      fontStyle = FontStyle.Italic,
      fontSize = points.sp,
      lineHeight = (points * 1.08f).sp,
      maxLines = 1,
      color = ink,
      modifier =
        Modifier.graphicsLayer {
          translationY = -size.height * (0.055f + 0.07f * lift)
          rotationZ = (p - 0.5f) * 12f * lift
          scaleX = 1f + 0.055f * lift
          scaleY = scaleX
        },
    )
    Canvas(Modifier.fillMaxSize()) {
      val w = size.width
      val h = size.height
      val baseline = h * 0.85f
      val arc =
        Path().apply {
          moveTo(w * 0.12f, baseline)
          cubicTo(w * 0.28f, h * 0.71f, w * 0.42f, h * 0.94f, w * 0.5f, baseline)
          cubicTo(w * 0.59f, h * 0.61f, w * 0.59f, h, w * 0.5f, baseline)
          cubicTo(w * 0.41f, h * 0.61f, w * 0.41f, h, w * 0.5f, baseline)
          cubicTo(w * 0.64f, h * 0.96f, w * 0.77f, h * 0.7f, w * 0.88f, baseline)
        }
      val measure = PathMeasure().apply { setPath(arc, false) }
      val thread = Path()
      measure.getSegment(0f, measure.length * p, thread, true)
      val stroke = Stroke(width = (h * 0.015f).coerceAtLeast(0.85.dp.toPx()), cap = StrokeCap.Round)
      drawPath(arc, gold.copy(alpha = 0.23f), style = stroke)
      drawPath(thread, if (working) ink else gold, alpha = 0.78f, style = stroke)

      fun spark(
        at: Offset,
        radius: Float,
        color: Color,
      ) {
        val star =
          Path().apply {
            for (n in 0..7) {
              val angle = n * PI / 4
              val r = if (n % 2 == 0) radius else radius * 0.34f
              val x = at.x + r * kotlin.math.cos(angle).toFloat()
              val y = at.y + r * sin(angle).toFloat() * 1.22f
              if (n == 0) moveTo(x, y) else lineTo(x, y)
            }
            close()
          }
        drawPath(star, color)
      }
      for (side in listOf(-1, 1)) {
        val x = w * (0.5f + side * (0.42f + 0.03f * lift))
        spark(Offset(x, h * (0.46f - 0.18f * lift)), h * 0.075f, if (working) ink else gold)
        if (lift > 0f) drawCircle(Color(0xFF6FAABF), h * 0.045f * lift, Offset(x - side * w * 0.03f, h * (0.58f - 0.5f * lift)))
      }
      if (lift > 0f) spark(measure.getPosition(measure.length * p), h * 0.14f * lift, gold)
    }
  }
}
