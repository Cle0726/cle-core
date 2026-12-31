package ai.openclaw.app.pinkie.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PathMeasure
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlin.math.sin

@Serializable
internal data class InkLine(
  val path: List<Float>,
  val clip: List<Float>,
  val color: String,
  val fill: String,
  val w: Float,
  val t: Int,
  val d: Int,
)

@Serializable
internal data class PlateData(
  val strokes: List<InkLine>,
)

private fun outline(data: List<Float>): Path {
  val result = Path()
  var i = 0

  fun take() = data[i++]

  while (i < data.size) {
    when (take().toInt()) {
      0 -> result.moveTo(take(), take())
      1 -> result.lineTo(take(), take())
      2 -> result.quadTo(take(), take(), take(), take())
      3 -> result.cubicTo(take(), take(), take(), take(), take(), take())
      4 -> result.close()
      else -> error("Unknown pen command")
    }
  }
  return result
}

private class Etch(
  val spec: InkLine,
) {
  val path = outline(spec.path)
  val clip = spec.clip.takeIf { it.isNotEmpty() }?.let(::outline)
  val color = if (spec.color == "ink") null else Color.parseColor(spec.color)
  val fill = spec.fill.takeIf { it.isNotEmpty() }?.let(Color::parseColor)
  val length =
    PathMeasure(path, false).run {
      var total = 0f
      do {
        total += this.length
      } while (nextContour())
      total
    }
}

private fun portion(p: Float) = p.coerceIn(0f, 1f)

private fun ease(p: Float) = portion(p).let { it * it * (3f - 2f * it) }

// A fixed, offline vector score. Nothing in this view has access to the web or the chat.
internal class Copperplate private constructor(
  data: PlateData,
) {
  companion object {
    @Volatile
    private var plate: Copperplate? = null

    @Synchronized
    fun load(context: Context): Copperplate {
      plate?.let { return it }
      val text =
        context.assets
          .open("engraving/letter.json")
          .bufferedReader()
          .use { it.readText() }
      // Only the introduction still needs the original pen strokes.
      val json = Json { ignoreUnknownKeys = true }
      return Copperplate(json.decodeFromString<PlateData>(text)).also { plate = it }
    }
  }

  private val letters = data.strokes.map(::Etch)
  private val paint =
    Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
      strokeCap = Paint.Cap.ROUND
      strokeJoin = Paint.Join.ROUND
    }
  private val part = Path()
  private val measure = PathMeasure()
  private val tip = FloatArray(2)

  private fun path(
    line: Etch,
    progress: Float,
  ): Path {
    if (progress >= 1f) return line.path
    part.rewind()
    measure.setPath(line.path, false)
    var left = progress * line.length
    do {
      measure.getSegment(0f, minOf(left, measure.length), part, true)
      if (left <= measure.length) {
        measure.getPosTan(left, tip, null)
        break
      }
      left -= measure.length
    } while (measure.nextContour())
    return part
  }

  private fun lines(
    canvas: Canvas,
    rows: List<Etch>,
    ms: Float,
    ink: Int,
  ) {
    for (line in rows) {
      val p = portion((ms - line.spec.t) / line.spec.d)
      if (p <= 0f) continue
      val stroke = path(line, p * 0.45f + ease(p) * 0.55f)
      paint.style = Paint.Style.STROKE
      paint.color = line.color ?: ink
      paint.strokeWidth = line.spec.w
      if (line.spec.w > 0) {
        if (line.clip != null) {
          canvas.save()
          canvas.clipPath(line.clip)
          canvas.drawPath(stroke, paint)
          canvas.restore()
        } else {
          canvas.drawPath(stroke, paint)
        }
      }
      paint.style = Paint.Style.FILL
      if (line.fill != null) {
        paint.color = line.fill
        paint.alpha = (255 * ease((p - 0.35f) / 0.65f)).toInt()
        canvas.drawPath(line.path, paint)
      }
      if (line.clip != null && p < 1f) {
        paint.color = 0xffffcf80.toInt()
        canvas.drawCircle(tip[0], tip[1], 11f * sin(Math.PI * p).toFloat(), paint)
      }
    }
  }

  fun sign(
    canvas: Canvas,
    progress: Float,
    ink: Int,
  ) = lines(canvas, letters, progress * 1350f, ink)
}
