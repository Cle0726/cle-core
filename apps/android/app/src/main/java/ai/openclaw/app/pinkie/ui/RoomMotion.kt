package ai.openclaw.app.pinkie.ui

import android.animation.ValueAnimator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember

/** True when the phone is set to remove animations: pages change in place then. */
@Composable
internal fun stillMotion(): Boolean = remember { !ValueAnimator.areAnimatorsEnabled() }
