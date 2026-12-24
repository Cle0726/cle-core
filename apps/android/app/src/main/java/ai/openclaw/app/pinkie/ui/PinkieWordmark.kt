package ai.openclaw.app.pinkie.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin
import androidx.compose.ui.graphics.Canvas as PictureCanvas

// "Pinkie" as our own round lettering, one pen stroke after another. The same numbers are in the
// iOS app. Letter space: baseline at 150, capitals 150 tall; the whole word is placed on a
// 390 x 310 sheet, tilted up to the right.
private const val SHEET_WIDTH = 390f
private const val SHEET_HEIGHT = 310f
private const val WORD_X = 28f
private const val WORD_Y = 76f
private const val WORD_TILT = -9f
private const val WORD_SCALE = 0.61f
private const val PEN = 30f
private const val TAIL_PEN = 12f
private const val DOT = 20f

private class Letter(
  path: String,
  val pen: Float = PEN,
  val dot: Offset? = null,
) {
  val path: Path = PathParser().parsePathString(path).toPath()
  val measure = PathMeasure().apply { setPath(this@Letter.path, false) }
  val length = measure.length

  fun at(fraction: Float): Offset = measure.getPosition(length * fraction)
}

private val word =
  listOf(
    Letter("M0 150 V0 H32 A37.5 37.5 0 0 1 32 75 H0"),
    Letter("M122 54 V150", dot = Offset(122f, 10f)),
    Letter("M172 150 V54"),
    Letter("M172 92 A38 38 0 0 1 248 92 V150"),
    Letter("M298 0 V150"),
    Letter("M354 54 L300 106"),
    Letter("M320 88 L360 150"),
    Letter("M410 54 V150", dot = Offset(410f, 10f)),
    Letter("M454 106 H553 A50 50 0 1 0 538 137"),
    Letter("M538 137 C500 184 420 206 330 204 C250 202 236 244 296 266", pen = TAIL_PEN),
  )

/** The pointer's outline, tip at the origin, in sheet units. */
private val arrow = PathParser().parsePathString("M0 0 L0 74 L19 57 L33 88 L49 81 L35 51 L61 49 Z").toPath()

/** The pen moves in the air faster than it writes. */
private const val AIR = 0.5f

private fun distance(
  a: Offset,
  b: Offset,
) = hypot(b.x - a.x, b.y - a.y)

/** For each letter: where its turn starts and ends on the whole journey, travel included. */
private val turns: List<Pair<Float, Float>> =
  buildList {
    var so = 0f
    word.forEachIndexed { index, letter ->
      if (index > 0) so += distance(word[index - 1].at(1f), letter.at(0f)) * AIR
      add(so to so + letter.length)
      so += letter.length
    }
  }
private val journey = turns.last().second

private fun penAt(walked: Float): Offset {
  word.forEachIndexed { index, letter ->
    val (from, to) = turns[index]
    if (walked < from) {
      val before = word[index - 1].at(1f)
      val start = turns[index - 1].second
      val part = (walked - start) / (from - start)
      val next = letter.at(0f)
      return Offset(before.x + (next.x - before.x) * part, before.y + (next.y - before.y) * part)
    }
    if (walked <= to) return letter.at((walked - from) / letter.length)
  }
  return word.last().at(1f)
}

private fun onSheet(point: Offset): Offset {
  val angle = Math.toRadians(WORD_TILT.toDouble())
  val x = point.x * WORD_SCALE
  val y = point.y * WORD_SCALE
  return Offset(WORD_X + (x * cos(angle) - y * sin(angle)).toFloat(), WORD_Y + (x * sin(angle) + y * cos(angle)).toFloat())
}

/**
 * A canvas that paints on the processor first and then shows the finished picture. The thick curved
 * strokes of the lettering bring the Android emulator's graphics down when the GPU draws them.
 */
@Composable
internal fun SoftCanvas(
  modifier: Modifier,
  onDraw: DrawScope.() -> Unit,
) {
  val painter = remember { CanvasDrawScope() }
  val held = remember { arrayOfNulls<ImageBitmap>(1) }
  Canvas(modifier = modifier) {
    val width = size.width.toInt()
    val height = size.height.toInt()
    if (width <= 0 || height <= 0) return@Canvas
    val picture =
      held[0]?.takeIf { it.width == width && it.height == height }
        ?: ImageBitmap(width, height).also { held[0] = it }
    picture.asAndroidBitmap().eraseColor(0)
    painter.draw(this, layoutDirection, PictureCanvas(picture), size, onDraw)
    drawImage(picture)
  }
}

/** Draws the name once when the page appears; the pointer stays where the last stroke ends. */
@Composable
internal fun Wordmark(
  night: Boolean,
  modifier: Modifier = Modifier,
) {
  val written = remember { Animatable(0f) }
  val tapped = remember { Animatable(0f) }
  LaunchedEffect(Unit) {
    written.animateTo(1f, tween(durationMillis = 1900, delayMillis = 200, easing = FastOutSlowInEasing))
    tapped.animateTo(1f, tween(durationMillis = 700, easing = LinearEasing))
  }
  val ink = if (night) brand(0xFFFF8FBA, 0xFF5FD4C8) else brand(0xFFC22566, 0xFF0C756F)
  val pointer = if (night) brand(0xFFFF8FBA, 0xFF5FD4C8) else brand(0xFFC22566, 0xFF0C756F)
  SoftCanvas(modifier = modifier.semantics { contentDescription = "Pinkie" }) {
    val fit = minOf(size.width / SHEET_WIDTH, size.height / SHEET_HEIGHT)
    translate((size.width - SHEET_WIDTH * fit) / 2f, (size.height - SHEET_HEIGHT * fit) / 2f) {
      scale(fit, pivot = Offset.Zero) {
        val walked = written.value * journey
        drawWord(walked, ink)
        if (walked > 0f) drawPointer(onSheet(penAt(walked)), pointer, tapped.value)
      }
    }
  }
}

/** The name alone, small, for the top bar. */
@Composable
internal fun WordmarkTitle(modifier: Modifier = Modifier) {
  val ink = if (isSystemInDarkTheme()) brand(0xFFFF8FBA, 0xFF5FD4C8) else brand(0xFFC22566, 0xFF0C756F)
  SoftCanvas(modifier = modifier.semantics { contentDescription = "Pinkie" }) {
    // The letters with their round caps fill 600 x 200, from (-18, -20).
    val fit = minOf(size.width / 600f, size.height / 200f)
    translate((size.width - 600f * fit) / 2f + 18f * fit, (size.height - 200f * fit) / 2f + 20f * fit) {
      scale(fit, pivot = Offset.Zero) {
        word.filter { it.pen == PEN }.forEach { letter ->
          drawPath(letter.path, ink, style = Stroke(width = letter.pen, cap = StrokeCap.Round, join = StrokeJoin.Round))
          letter.dot?.let { drawCircle(ink, DOT, it) }
        }
      }
    }
  }
}

/** Pinkie's pointer on its own, filling the canvas. */
internal fun DrawScope.pointerMark() {
  val fit = minOf(size.width / 69f, size.height / 96f)
  scale(fit, pivot = Offset.Zero) {
    translate(4f, 4f) {
      drawPath(arrow, Color.White, style = Stroke(width = 8f, join = StrokeJoin.Round))
      drawPath(arrow, brand(0xFFC22566, 0xFF0C756F))
    }
  }
}

/** Pinkie's pointer with its tip at [tip], about [height] tall. */
internal fun DrawScope.pointerAt(
  tip: Offset,
  height: Float,
  alpha: Float,
) {
  translate(tip.x, tip.y) {
    scale(height / 96f, pivot = Offset.Zero) {
      drawPath(arrow, Color.White, alpha = alpha, style = Stroke(width = 8f, join = StrokeJoin.Round))
      drawPath(arrow, brand(0xFFC22566, 0xFF0C756F), alpha = alpha)
    }
  }
}

private fun DrawScope.drawWord(
  walked: Float,
  ink: Color,
) {
  translate(WORD_X, WORD_Y) {
    rotate(WORD_TILT, pivot = Offset.Zero) {
      scale(WORD_SCALE, pivot = Offset.Zero) {
        word.forEachIndexed { index, letter ->
          val (from, to) = turns[index]
          if (walked <= from) return@forEachIndexed
          val part = Path()
          letter.measure.getSegment(0f, minOf(walked - from, letter.length), part, true)
          drawPath(part, ink, style = Stroke(width = letter.pen, cap = StrokeCap.Round, join = StrokeJoin.Round))
          if (walked >= to) letter.dot?.let { drawCircle(ink, DOT, it) }
        }
      }
    }
  }
}

private fun DrawScope.drawPointer(
  tip: Offset,
  fill: Color,
  tap: Float,
) {
  if (tap > 0f) {
    // One ripple as the pointer comes to rest, then a quiet ring.
    drawCircle(fill.copy(alpha = 0.55f), radius = 24f * tap, center = tip, style = Stroke(width = 3f))
    if (tap < 1f) drawCircle(fill.copy(alpha = 0.5f * (1f - tap)), radius = 24f + 22f * tap, center = tip, style = Stroke(width = 2f))
  }
  translate(tip.x, tip.y) {
    drawPath(arrow, Color.White, style = Stroke(width = 8f, join = StrokeJoin.Round))
    drawPath(arrow, fill)
  }
}
