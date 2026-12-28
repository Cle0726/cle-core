package ai.openclaw.app.pinkie.ui

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.unit.dp

// The numbers every page takes its measure from. A page does not write its own.

/** Four corners, and the capsule. Outer corner = inner corner + the space between them. */
internal object Radii {
  val PAPER = 6.dp
  val TAG = 12.dp
  val CELL = 18.dp
  val CARD = 28.dp
  val SHEET = 36.dp
  val paper = RoundedCornerShape(PAPER)
  val tag = RoundedCornerShape(TAG)
  val cell = RoundedCornerShape(CELL)
  val card = RoundedCornerShape(CARD)
  val sheet = RoundedCornerShape(SHEET)
}

/** Five steps of space. */
internal object Space {
  val XS = 4.dp
  val S = 8.dp
  val M = 12.dp
  val L = 16.dp
  val XL = 24.dp
}
