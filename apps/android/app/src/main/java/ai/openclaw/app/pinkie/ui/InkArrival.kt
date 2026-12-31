package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.R
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Decorative only: no pointer handler, no timers gating the first usable frame. */
@Composable
internal fun InkArrival(
  ready: Boolean,
  animate: Boolean,
) {
  var finished by remember { mutableStateOf(false) }
  if (finished || (ready && !animate)) return
  val time = remember { Animatable(0f) }
  LaunchedEffect(ready) {
    if (ready && animate) {
      time.animateTo(1f, tween(820, easing = LinearEasing))
      finished = true
    }
  }
  Box(
    Modifier
      .fillMaxSize()
      .clearAndSetSemantics { }
      .graphicsLayer { alpha = ((1f - time.value) / 0.36f).coerceIn(0f, 1f) }
      .background(colorResource(R.color.pinkie_window)),
    contentAlignment = Alignment.Center,
  ) {
    Image(
      painterResource(R.drawable.pinkie_launch),
      contentDescription = null,
      modifier =
        Modifier.size(288.dp).graphicsLayer {
          alpha = (1f - time.value * 5f).coerceAtLeast(0f)
          scaleX = 0.8f + 0.2f * alpha
          scaleY = scaleX
        },
    )
    BasicText(
      text = "Super Pinkie",
      style = TextStyle(color = colorResource(R.color.pinkie_initial), fontSize = 42.sp, fontFamily = FontFamily(Font(R.font.pinkie_cormorant_italic))),
      maxLines = 1,
      modifier =
        Modifier.graphicsLayer {
          alpha = ((time.value - 0.17f) * 4f).coerceIn(0f, 1f)
          translationY = (1f - alpha) * 7.dp.toPx()
        },
    )
    Canvas(Modifier.offset(y = 33.dp).size(184.dp, 10.dp)) {
      val reach = ((time.value - 0.24f) * 3f).coerceIn(0f, 1f)
      val w = size.width * reach / 2f
      val h = size.height
      val line =
        Path().apply {
          moveTo(center.x - w, center.y)
          cubicTo(center.x - w * 0.6f, 0f, center.x + w * 0.6f, h, center.x + w, center.y)
        }
      drawPath(line, Color(0xFFBC8747), alpha = reach, style = Stroke(1.dp.toPx()))
    }
  }
}
