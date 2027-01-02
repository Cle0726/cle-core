package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.R
import android.content.Context
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.Typeface
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.core.graphics.ColorUtils
import kotlin.math.abs
import kotlin.math.min

internal const val CHAT_SIGNATURE = "Super Pinkie"

// A single highlight passes along the baseline. Its ends are outside the word at the loop seam.
internal fun inkLight(
  position: Float,
  phase: Float,
): Float = inkEase(1f - abs(position - (phase * 1.72f - 0.36f)) / 0.3f)

internal fun InkFrame.lightAt(
  position: Float,
  phase: Float,
): Float =
  when {
    title.picture.busy -> inkEase(progress) * captionAlpha * title.cue.light(position, phase)
    title.picture == Signature.Name -> inkLight(position, progress)
    else -> 0f
  }

@Composable
internal fun LivingSignature(
  current: () -> InkFrame,
  cue: InkCue,
  color: Color,
  visible: Boolean,
  scale: Float,
) {
  val context = LocalContext.current
  val lettering = remember(context, color) { ChatLettering(context, color.toArgb()) }
  // At phase zero the gold is still outside the word. Light the first letters on frame one.
  var phase by remember(cue) { mutableFloatStateOf(INK_FIRST_PHASE) }
  val period = cue.periodMs
  LaunchedEffect(cue, period, visible, scale) {
    if (cue == InkCue.Idle || period == 0 || !visible || scale <= 0f) return@LaunchedEffect
    var previous = withFrameNanos { it }
    while (true) {
      val now = withFrameNanos { it }
      val elapsed = ((now - previous) / 1_000_000f / scale).coerceIn(0f, 96f)
      phase = (phase + elapsed / period) % 1f
      previous = now
    }
  }
  Canvas(Modifier.fillMaxSize()) {
    drawIntoCanvas { target ->
      lettering.draw(target.nativeCanvas, size.width, size.height, current(), if (scale > 0f) phase else 0f)
    }
  }
}

// Keep the original italic face and its kerning. The word never disappears between tool states.
private class ChatLettering(
  context: Context,
  private val ink: Int,
) {
  private val gold = if (ColorUtils.calculateLuminance(ink) < 0.45) 0xffbd7837.toInt() else 0xffffd392.toInt()
  private val paint =
    Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
      typeface =
        runCatching { context.resources.getFont(R.font.pinkie_cormorant_italic) }
          .getOrElse { Typeface.create("serif", Typeface.ITALIC) }
      textSize = 120f
      strokeCap = Paint.Cap.ROUND
    }
  private val offsets =
    FloatArray(CHAT_SIGNATURE.length + 1) { i ->
      paint.getRunAdvance(CHAT_SIGNATURE, 0, CHAT_SIGNATURE.length, 0, CHAT_SIGNATURE.length, false, i)
    }
  private val bounds = Rect().also { paint.getTextBounds(CHAT_SIGNATURE, 0, CHAT_SIGNATURE.length, it) }
  private val fontScale = min(139f / offsets.last().coerceAtLeast(1f), 33f / bounds.height().coerceAtLeast(1))
  private val thread =
    Path().apply {
      moveTo(22f, 41f)
      cubicTo(43f, 35.8f, 71f, 46f, 85f, 40.5f)
      cubicTo(98f, 34f, 95f, 47f, 85f, 40.5f)
      cubicTo(75f, 34f, 72f, 47f, 85f, 40.5f)
      cubicTo(99f, 35f, 127f, 45.2f, 148f, 40f)
    }
  private val wings =
    Path().apply {
      moveTo(22f, 41f)
      cubicTo(42f, 36f, 54f, 44f, 76f, 40f)
      moveTo(94f, 40f)
      cubicTo(116f, 36f, 128f, 44f, 148f, 40f)
    }
  private val marks =
    InkCue.entries.associateWith { cue ->
      Path().apply {
        for (stroke in cue.mark.split(' ')) {
          for (i in stroke.indices step 2) {
            val x = 80.5f + stroke[i].digitToInt()
            val y = 36f + stroke[i + 1].digitToInt()
            if (i == 0) moveTo(x, y) else lineTo(x, y)
          }
        }
      }
    }
  private val star =
    Path().apply {
      moveTo(0f, -4.5f)
      quadTo(0.6f, -0.6f, 3.6f, 0f)
      quadTo(0.6f, 0.6f, 0f, 4.5f)
      quadTo(-0.6f, 0.6f, -3.6f, 0f)
      quadTo(-0.6f, -0.6f, 0f, -4.5f)
      close()
    }

  fun draw(
    canvas: android.graphics.Canvas,
    width: Float,
    height: Float,
    frame: InkFrame,
    phase: Float,
  ) {
    val unit = min(width / 170f, height / 47f)
    canvas.save()
    canvas.translate(width / 2f - 85f * unit, height / 2f - 23.5f * unit + 8.5f * unit * frame.rest)
    canvas.scale(unit, unit)
    paint.color = gold
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 0.85f
    if (frame.title.cue == InkCue.Idle) {
      canvas.drawPath(thread, paint)
    } else {
      canvas.drawPath(wings, paint)
      paint.strokeWidth = 1.25f
      paint.alpha = (255 * frame.captionAlpha).toInt()
      canvas.drawPath(marks.getValue(frame.title.cue), paint)
      paint.color = gold
    }
    paint.style = Paint.Style.FILL
    for (side in 0..1) {
      canvas.save()
      canvas.translate(if (side == 0) 8f else 162f, 20f)
      val size = 0.86f + 0.35f * frame.lightAt(side.toFloat(), phase)
      canvas.scale(size, size)
      canvas.drawPath(star, paint)
      canvas.restore()
    }
    canvas.translate(85f - offsets.last() * fontScale / 2f, 19.5f - bounds.exactCenterY() * fontScale)
    canvas.scale(fontScale, fontScale)
    for (i in CHAT_SIGNATURE.indices) {
      if (CHAT_SIGNATURE[i] == ' ') continue
      val position = (offsets[i] + offsets[i + 1]) * 0.5f / offsets.last().coerceAtLeast(1f)
      val glow = frame.lightAt(position, phase)
      paint.color = ColorUtils.blendARGB(ink, gold, glow * 0.94f)
      canvas.drawText(CHAT_SIGNATURE, i, i + 1, offsets[i], -1.6f * glow / fontScale, paint)
    }
    canvas.restore()
  }
}
