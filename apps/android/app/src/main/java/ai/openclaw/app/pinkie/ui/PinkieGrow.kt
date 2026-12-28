package ai.openclaw.app.pinkie.ui

import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection

/** What a panel grows out of and goes back into: its place in the window and the roundness of its corners. */
internal data class GrowFrom(
  val rect: Rect,
  val radius: Float,
)

internal val LocalGrowFrom = compositionLocalOf<GrowFrom?> { null }

/** A rounded rectangle somewhere inside the thing it cuts. A path, so borders and shadows follow it too. */
internal data class Grown(
  val rect: Rect,
  val radius: Float,
) : Shape {
  override fun createOutline(
    size: Size,
    layoutDirection: LayoutDirection,
    density: Density,
  ): Outline {
    // Before the first layout there is no rectangle yet, and a border around nothing crashes.
    val cut = if (rect.width < 1f || rect.height < 1f) Rect(Offset.Zero, size) else rect
    return Outline.Generic(Path().apply { addRoundRect(RoundRect(cut, CornerRadius(radius))) })
  }
}
