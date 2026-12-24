package ai.openclaw.app.pinkie.ui

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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

/** The colour sets the user can pick from; the grounds and surfaces of each live in PinkieGlass. */
internal enum class Skin(
  val title: String,
  /** How it is shown in the menu. */
  val dot: Long,
  /** Her name, progress and links. */
  val accent: Long,
  val accentNight: Long,
) {
  BALLOON("气球", dot = 0xFF8FC1E6, accent = 0xFFCC2265, accentNight = 0xFFFF8FBA),
  CREAM("奶油", dot = 0xFFF0C878, accent = 0xFFCC2265, accentNight = 0xFFFF8FBA),
  PINK("粉色", dot = 0xFFF08FB5, accent = 0xFFC21F60, accentNight = 0xFFFF8FBA),
  TEAL("青绿", dot = 0xFF4FA9A4, accent = 0xFF0A635E, accentNight = 0xFF5FD4C8),
}

/** Which colours Pinkie wears. */
internal object PinkieSkin {
  private const val PREFS = "pinkie.look"
  private const val SKIN = "skin"

  // Before there were four sets there was only this switch.
  private const val TEAL = "teal"
  private var loaded = false

  var now by mutableStateOf(Skin.BALLOON)
    private set

  fun load(context: Context) {
    if (loaded) return
    loaded = true
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val saved = prefs.getString(SKIN, null)
    now = Skin.entries.firstOrNull { it.name == saved } ?: if (prefs.getBoolean(TEAL, false)) Skin.TEAL else Skin.BALLOON
  }

  fun wear(
    context: Context,
    next: Skin,
  ) {
    now = next
    context
      .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putString(SKIN, next.name)
      .apply()
  }
}

/** Her name, progress and links, in the colours that are on. */
internal fun skinAccent(night: Boolean = false): Color = Color(if (night) PinkieSkin.now.accentNight else PinkieSkin.now.accent)

/** One row of the menu: a dot for every set, the chosen one ringed. */
@Composable
internal fun SkinRow() {
  val context = LocalContext.current
  Row(
    modifier = Modifier.fillMaxWidth().height(64.dp).padding(start = 16.dp, end = 8.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(2.dp),
  ) {
    Text("配色", style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
    for (skin in Skin.entries) {
      val on = PinkieSkin.now == skin
      Box(
        modifier =
          Modifier
            .size(44.dp)
            .semantics { contentDescription = skin.title }
            .selectable(selected = on, role = Role.RadioButton) { PinkieSkin.wear(context, skin) },
        contentAlignment = Alignment.Center,
      ) {
        Box(Modifier.size(32.dp).border(2.dp, if (on) LocalGlass.current.ink else Color.Transparent, CircleShape))
        Box(Modifier.size(22.dp).background(Color(skin.dot), CircleShape))
      }
    }
  }
}
