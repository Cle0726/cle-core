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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

/** Each light has its own dusk, not just a different button tint. */
internal enum class Light(
  val title: String,
  val sky: Long,
  val mist: Long,
  val ground: Long,
  val ink: Long,
  val accent: Long,
  val glint: Long,
  val dusk: Long,
  val night: Long,
) {
  Folio("花笺", 0xFFCADCEA, 0xFFFBF8F1, 0xFFF6D2B7, 0xFF742741, 0xFF822744, 0xFFFFBACB, 0xFF2D2632, 0xFF362229),
  Mist("晴岚", 0xFFBDD8EF, 0xFFEDF1FA, 0xFFF9E6D6, 0xFF233552, 0xFF345E92, 0xFFA3CEFF, 0xFF16283F, 0xFF262334),
  Pine("松雨", 0xFFA9D9D0, 0xFFEBF4ED, 0xFFF6E8CE, 0xFF183E3B, 0xFF14665D, 0xFF77DECB, 0xFF102F30, 0xFF242920),
  Iris("鸢尾", 0xFFCBBFE8, 0xFFF2F0FB, 0xFFF8DFDA, 0xFF3F325A, 0xFF69518E, 0xFFCFC1FF, 0xFF29213E, 0xFF2C212F),
  ;

  fun stops(dark: Boolean): List<Color> = if (dark) listOf(Color(dusk), Color(0xFF121923), Color(night)) else listOf(Color(sky), Color(mist), Color(ground))
}

internal fun savedLight(
  name: String?,
  teal: Boolean,
): Light = Light.entries.find { it.name == name } ?: if (teal) Light.Pine else Light.Folio

internal object PinkieSkin {
  private const val PREFS = "pinkie.look"
  private var loaded = false
  var light by mutableStateOf(Light.Folio)
    private set

  fun load(context: Context) {
    if (loaded) return
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    light = savedLight(prefs.getString("light", null), prefs.getBoolean("teal", false))
    loaded = true
  }

  fun wear(
    context: Context,
    next: Light,
  ) {
    light = next
    context
      .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putString("light", next.name)
      .apply()
  }
}

internal fun accent(dark: Boolean = false): Color = Color(if (dark) PinkieSkin.light.glint else PinkieSkin.light.accent)

@Composable
internal fun SkinRow() {
  val context = LocalContext.current
  Row(
    modifier = Modifier.fillMaxWidth().height(66.dp).padding(start = 16.dp, end = 8.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(2.dp),
  ) {
    Text(PinkieSkin.light.title, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
    for (light in Light.entries) {
      val on = PinkieSkin.light == light
      Box(
        modifier =
          Modifier
            .size(44.dp)
            .semantics { contentDescription = "配色 · ${light.title}" }
            .selectable(selected = on, role = Role.RadioButton) { PinkieSkin.wear(context, light) },
        contentAlignment = Alignment.Center,
      ) {
        val colors = light.stops(isSystemInDarkTheme())
        Box(Modifier.size(38.dp).border(2.dp, if (on) LocalGlass.current.ink else Color.Transparent, CircleShape))
        Box(Modifier.size(30.dp).background(Brush.linearGradient(listOf(colors.first(), colors.last(), Color(light.ink))), CircleShape))
      }
    }
  }
}
