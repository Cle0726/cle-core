package ai.openclaw.app.pinkie.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PathMeasure
import android.graphics.RectF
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
  val art: List<InkLine>,
  val origin: List<Float>,
  val target: List<Float>,
)

@Serializable
private data class Flourish(
  val period: Int,
  val groups: List<PenGroup>,
)

@Serializable
private data class PenGroup(
  val x: Float,
  val y: Float,
  val dx: Float,
  val dy: Float,
  val angle: Float,
  val zoom: Float,
  val phase: Float,
  val lines: List<InkLine>,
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
  private val data: PlateData,
  private val portrait: Bitmap,
  flourishes: Map<String, Flourish>,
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
      val options = BitmapFactory.Options().apply { inSampleSize = 4 }
      val art =
        context.assets
          .open("engraving/portrait.webp")
          .use { requireNotNull(BitmapFactory.decodeStream(it, null, options)) }
      val drawings =
        context.assets.open("engraving/flourishes.json").bufferedReader().use {
          Json.decodeFromString<Map<String, Flourish>>(it.readText())
        }
      return Copperplate(Json.decodeFromString<PlateData>(text), art, drawings).also { plate = it }
    }
  }

  private val ornaments =
    flourishes.mapValues { (_, scene) ->
      scene.period to scene.groups.map { it to it.lines.map(::Etch) }
    }
  private val letters = data.strokes.map(::Etch)
  private val curls = data.art.map(::Etch)
  private val box = RectF(0f, 0f, 1122f, 1402f)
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

  fun flourish(
    canvas: Canvas,
    state: Signature,
    ms: Float,
    ink: Int,
    still: Boolean,
  ) {
    val (period, groups) = ornaments[state.name.lowercase()] ?: return
    for ((g, rows) in groups) {
      val wave = if (still) 0f else sin(2 * Math.PI * (ms / period + g.phase)).toFloat()
      canvas.save()
      canvas.translate(g.x + g.dx * wave, g.y + g.dy * wave)
      canvas.rotate(g.angle * wave)
      val scale = 1f + g.zoom * wave
      canvas.scale(scale, scale)
      canvas.translate(-g.x, -g.y)
      lines(canvas, rows, ms + 95f, ink)
      canvas.restore()
    }
  }

  fun sign(
    canvas: Canvas,
    progress: Float,
    ink: Int,
  ) = lines(canvas, letters, progress * 1350f, ink)

  fun portrait(
    canvas: Canvas,
    progress: Float,
    ink: Int,
  ) {
    val ms = progress * 2250f
    canvas.save()
    canvas.translate(354f, -65f)
    canvas.scale(0.439f, 0.439f)
    val wash = ease((ms - 1070f) / 742f)
    val edge = 1402f * wash
    if (wash < 1f) {
      canvas.save()
      if (wash > 0f) canvas.clipRect(0f, edge, 1122f, 1402f)
      lines(canvas, curls, ms, ink)
      canvas.restore()
    }
    if (wash > 0f) {
      paint.style = Paint.Style.FILL
      paint.alpha = 255
      if (wash < 1f) canvas.clipRect(0f, 0f, 1122f, edge)
      canvas.drawBitmap(portrait, null, box, paint)
      if (ms in 1650f..2125f) {
        paint.color = 0xfffff9e4.toInt()
        val r = 31f * sin(Math.PI * (ms - 1650f) / 475f).toFloat()
        canvas.drawOval(546f, 984f - r, 554f, 984f + r, paint)
        canvas.drawOval(550f - r, 980f, 550f + r, 988f, paint)
      }
    }
    canvas.restore()
  }

  fun morph(
    canvas: Canvas,
    progress: Float,
    ink: Int,
  ) {
    val u = ease(progress)

    fun point(i: Int) = data.origin[i] * (1f - u) + data.target[i] * u

    part.rewind()
    part.moveTo(point(0), point(1))
    for (i in 2 until data.origin.size step 2) part.lineTo(point(i), point(i + 1))
    part.close()
    paint.style = Paint.Style.FILL_AND_STROKE
    paint.strokeWidth = 9f
    paint.color = ink
    canvas.drawPath(part, paint)
  }
}
