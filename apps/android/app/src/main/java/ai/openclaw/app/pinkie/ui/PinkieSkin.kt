package ai.openclaw.app.pinkie.ui

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

/** Which colours Pinkie wears: her own pink, or the teal of the desktop's project mode. */
internal object PinkieSkin {
  private const val PREFS = "pinkie.look"
  private const val TEAL = "teal"
  private var loaded = false

  var teal by mutableStateOf(false)
    private set

  fun load(context: Context) {
    if (loaded) return
    loaded = true
    teal = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(TEAL, false)
  }

  fun wear(
    context: Context,
    next: Boolean,
  ) {
    teal = next
    context
      .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putBoolean(TEAL, next)
      .apply()
  }
}

/** A colour drawn by hand, in whichever skin is on. */
internal fun brand(
  pink: Long,
  teal: Long,
): Color = Color(if (PinkieSkin.teal) teal else pink)

/** One row of the menu: two dots, the chosen one ringed. */
@Composable
internal fun SkinRow() {
  val context = LocalContext.current
  Row(
    modifier = Modifier.fillMaxWidth().height(64.dp).padding(start = 16.dp, end = 8.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(2.dp),
  ) {
    Text("配色", style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
    for ((teal, name) in listOf(false to "粉色", true to "青绿")) {
      val on = PinkieSkin.teal == teal
      Box(
        modifier =
          Modifier
            .size(44.dp)
            .semantics { contentDescription = name }
            .selectable(selected = on, role = Role.RadioButton) { PinkieSkin.wear(context, teal) },
        contentAlignment = Alignment.Center,
      ) {
        // Each dot is that skin's accent, as it looks right now.
        val dark = isSystemInDarkTheme()
        val colour =
          Color(
            when {
              teal -> if (dark) 0xFF5FD4C8 else 0xFF0C756F
              else -> if (dark) 0xFFFF8FBA else 0xFFC22566
            },
          )
        Box(Modifier.size(32.dp).border(2.dp, if (on) colour else Color.Transparent, CircleShape))
        Box(Modifier.size(22.dp).background(colour, CircleShape))
      }
    }
  }
}
