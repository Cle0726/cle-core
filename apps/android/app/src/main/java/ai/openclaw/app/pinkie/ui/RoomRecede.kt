package ai.openclaw.app.pinkie.ui

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp

/**
 * A page stepping back: as [amount] goes from 0 to 1 its corners round, it dims, moves [shift]
 * pixels to the right and shrinks by [shrink].
 */
internal fun Modifier.receded(
  amount: Float,
  shift: Float = 0f,
  shrink: Float = 0f,
): Modifier = receded({ amount }, shift, shrink)

/** The same, read while drawing, so a moving page is not composed again on every frame. */
internal fun Modifier.receded(
  amount: () -> Float,
  shift: Float = 0f,
  shrink: Float = 0f,
): Modifier =
  graphicsLayer {
    val gone = amount().coerceIn(0f, 1f)
    translationX = shift * gone
    scaleX = 1f - shrink * gone
    scaleY = 1f - shrink * gone
    clip = gone > 0f
    shape = RoundedCornerShape(38.dp * gone)
  }.drawWithContent {
    drawContent()
    val gone = amount().coerceIn(0f, 1f)
    if (gone > 0f) drawRect(Color.Black.copy(alpha = 0.22f * gone))
  }
