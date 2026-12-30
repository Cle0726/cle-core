package ai.openclaw.app.pinkie.ui

import android.content.Context
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback

/**
 * Drives the motor directly. The view constants Compose maps to are silent or barely there on many
 * phones; the system's predefined effects are not. The user's own touch-vibration switch still wins.
 */
private class PinkieHaptics(
  private val context: Context,
  private val fallback: HapticFeedback,
) : HapticFeedback {
  private val vibrator: Vibrator? = context.getSystemService(VibratorManager::class.java)?.defaultVibrator

  override fun performHapticFeedback(hapticFeedbackType: HapticFeedbackType) {
    val motor = vibrator
    if (motor == null || !motor.hasVibrator()) {
      fallback.performHapticFeedback(hapticFeedbackType)
      return
    }
    val enabled =
      runCatching {
        @Suppress("DEPRECATION")
        Settings.System.getInt(context.contentResolver, Settings.System.HAPTIC_FEEDBACK_ENABLED, 1) != 0
      }.getOrDefault(true)
    if (!enabled) return
    runCatching {
      val effect = VibrationEffect.createPredefined(effectFor(hapticFeedbackType))
      if (android.os.Build.VERSION.SDK_INT >= 33) {
        motor.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_TOUCH))
      } else {
        motor.vibrate(effect)
      }
    }
  }
}

/** Passing over things ticks, deciding clicks, holding thuds, failing knocks twice. */
internal fun effectFor(type: HapticFeedbackType): Int =
  when (type) {
    HapticFeedbackType.LongPress -> VibrationEffect.EFFECT_HEAVY_CLICK
    HapticFeedbackType.Reject -> VibrationEffect.EFFECT_DOUBLE_CLICK
    HapticFeedbackType.Confirm,
    HapticFeedbackType.ToggleOn,
    HapticFeedbackType.ToggleOff,
    HapticFeedbackType.GestureThresholdActivate,
    -> VibrationEffect.EFFECT_CLICK
    else -> VibrationEffect.EFFECT_TICK
  }

@Composable
internal fun rememberPinkieHaptics(): HapticFeedback {
  val context = LocalContext.current.applicationContext
  val fallback = LocalHapticFeedback.current
  return remember(context, fallback) { PinkieHaptics(context, fallback) }
}
