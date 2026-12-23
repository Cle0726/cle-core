package ai.openclaw.app.pinkie

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** One action for the computer. Positions are fractions of the screen, so picture size never matters. */
class PinkieInput private constructor(
  internal val fields: Map<String, JsonElement>,
) {
  enum class Button { LEFT, RIGHT, MIDDLE }

  override fun equals(other: Any?): Boolean = other is PinkieInput && other.fields == fields

  override fun hashCode(): Int = fields.hashCode()

  override fun toString(): String = "PinkieInput(${fields["kind"]})"

  companion object {
    private fun of(
      kind: String,
      vararg values: Pair<String, Any>,
    ) = PinkieInput(
      mapOf<String, JsonElement>("kind" to JsonPrimitive(kind)) +
        values.associate { (name, value) -> name to if (value is Number) JsonPrimitive(value) else JsonPrimitive(value.toString()) },
    )

    fun click(
      at: ScreenPoint,
      button: Button = Button.LEFT,
      double: Boolean = false,
    ) = of("click", "x" to at.x, "y" to at.y, "button" to button.name.lowercase(), "count" to if (double) 2 else 1)

    fun drag(
      from: ScreenPoint,
      to: ScreenPoint,
    ) = of("drag", "x" to from.x, "y" to from.y, "x2" to to.x, "y2" to to.y)

    /** Two-finger drag in view pixels. Natural scrolling: dragging up reveals what is below. Null when too short to count. */
    fun scroll(
      at: ScreenPoint,
      dx: Float,
      dy: Float,
      pxPerNotch: Float = 40f,
    ): PinkieInput? {
      val vertical = abs(dy) >= abs(dx)
      val notches = (abs(if (vertical) dy else dx) / pxPerNotch).roundToInt()
      if (notches == 0) return null
      val direction = if (vertical) (if (dy < 0) "down" else "up") else (if (dx < 0) "right" else "left")
      return of("scroll", "x" to at.x, "y" to at.y, "direction" to direction, "amount" to notches.coerceAtMost(20))
    }

    fun text(value: String) = of("text", "text" to value)

    /** Key combination such as "enter" or "ctrl+c". */
    fun keys(combo: String) = of("key", "keys" to combo)
  }
}

data class ScreenPoint(
  val x: Double,
  val y: Double,
)

/**
 * Maps view pixels to positions on the computer's screen. The picture is drawn aspect-fit, then the
 * whole view is zoomed by [zoom] about its centre and moved by ([panX], [panY]) view pixels.
 *
 * Adapted from Penlink's VideoMapper (MIT, https://github.com/Michael-Ivlev/penlink).
 */
data class ScreenMapper(
  val viewWidth: Float,
  val viewHeight: Float,
  val pictureWidth: Int,
  val pictureHeight: Int,
  val zoom: Float = 1f,
  val panX: Float = 0f,
  val panY: Float = 0f,
) {
  private val scale = if (pictureWidth > 0 && pictureHeight > 0) min(viewWidth / pictureWidth, viewHeight / pictureHeight) else 0f
  private val fitWidth = pictureWidth * scale
  private val fitHeight = pictureHeight * scale

  /** Null when the touch is outside the picture, so a tap on the black border never clicks an edge. */
  fun toScreen(
    x: Float,
    y: Float,
  ): ScreenPoint? {
    if (fitWidth <= 0f || fitHeight <= 0f) return null
    val nx = ((x - panX - viewWidth / 2f) / zoom + fitWidth / 2f) / fitWidth
    val ny = ((y - panY - viewHeight / 2f) / zoom + fitHeight / 2f) / fitHeight
    if (nx !in 0f..1f || ny !in 0f..1f) return null
    return ScreenPoint(nx.toDouble(), ny.toDouble())
  }

  /** Pan that still keeps the zoomed view covering the window. */
  fun clamped(): ScreenMapper {
    fun limit(
      value: Float,
      size: Float,
    ) = max(0f, (zoom - 1f) * size / 2f).let { value.coerceIn(-it, it) }
    return copy(panX = limit(panX, viewWidth), panY = limit(panY, viewHeight))
  }
}
