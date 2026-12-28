package ai.openclaw.app.pinkie.ui

import android.animation.ValueAnimator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.geometry.Rect

/** True when the phone is set to remove animations: pages change in place then. */
@Composable
internal fun stillMotion(): Boolean = remember { !ValueAnimator.areAnimatorsEnabled() }

/** The row a side chat is being opened from; read once by the page as it comes in. */
internal object RoomGrow {
  var from: Rect? = null
}
