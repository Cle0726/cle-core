package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.R
import android.content.Context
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
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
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
  /** The day paper as it looks just under the top bar, for words that fade out there. */
  val brim: Long,
  /** The page after dark, head and foot; cards and panels keep their tint from [dusk]. */
  val veil: Long = dusk,
  val floor: Long = night,
) {
  Folio("花笺", 0xFFCADCEA, 0xFFFBF8F1, 0xFFF6D2B7, 0xFF742741, 0xFF822744, 0xFFFFBACB, 0xFF2B2030, 0xFF1D1621, 0xFFF5F1EC, veil = 0xFF3E3841, floor = 0xFF342C34),
  Mist("海风", 0xFFBDD8EF, 0xFFEDF1FA, 0xFFF9E6D6, 0xFF233552, 0xFF345E92, 0xFFA3CEFF, 0xFF16283F, 0xFF262334, 0xFFF4F2EE),
  Pine("松雨", 0xFFA9D9D0, 0xFFEBF4ED, 0xFFF6E8CE, 0xFF183E3B, 0xFF14665D, 0xFF77DECB, 0xFF102F30, 0xFF242920, 0xFFF5F0E4),
  Iris("鸢尾", 0xFFCBBFE8, 0xFFF2F0FB, 0xFFF8DFDA, 0xFF3F325A, 0xFF69518E, 0xFFCFC1FF, 0xFF29213E, 0xFF2C212F, 0xFFEDE6EE),
  ;

  val artwork: Int
    get() =
      when (this) {
        Folio -> R.drawable.pinkie_folio
        Mist -> R.drawable.pinkie_haze
        Pine -> R.drawable.pinkie_pine
        Iris -> R.drawable.pinkie_iris
      }

  /** After dark only the pen strokes of the paper are left, so none of the day's sky greys the page. */
  val nightArtwork: Int
    get() =
      when (this) {
        Folio -> R.drawable.pinkie_folio_night
        Mist -> R.drawable.pinkie_haze_night
        Pine -> R.drawable.pinkie_pine_night
        Iris -> R.drawable.pinkie_iris_night
      }

  fun stops(dark: Boolean): List<Color> = if (dark) listOf(Color(veil), lerp(Color(veil), Color(floor), 0.5f), Color(floor)) else listOf(Color(sky), Color(mist), Color(ground))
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

/** The four writing papers, as envelopes; the one in use is sealed. */
@Composable
internal fun SkinRow() {
  val context = LocalContext.current
  val haptics = LocalHapticFeedback.current
  val dark = isSystemInDarkTheme()
  Row(
    modifier = Modifier.fillMaxWidth().height(66.dp).padding(start = Space.L, end = Space.S),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(2.dp),
  ) {
    Text(PinkieSkin.light.title, fontFamily = songti, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
    for (light in Light.entries) {
      val on = PinkieSkin.light == light
      val paper = listOf(Color(light.sky), Color(light.ground)) // paper stays paper after dark
      val wax = Color(if (dark) light.glint else light.accent)
      Box(
        modifier =
          Modifier
            .size(width = 50.dp, height = 48.dp)
            .semantics { contentDescription = "配色 · ${light.title}" }
            .selectable(selected = on, role = Role.RadioButton) {
              if (!on) {
                PinkieSkin.wear(context, light)
                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
              }
            },
        contentAlignment = Alignment.Center,
      ) {
        Box(
          Modifier
            .size(width = 46.dp, height = 36.dp)
            .border(1.5.dp, if (on) wax else Color.Transparent, Radii.paper)
            .padding(3.dp)
            .clip(Radii.paper)
            .drawBehind {
              drawRect(Brush.verticalGradient(paper))
              val fold = Color.White.copy(alpha = 0.8f)
              val middle = Offset(size.width / 2f, size.height * 0.62f)
              drawLine(fold, Offset.Zero, middle, strokeWidth = 1.dp.toPx())
              drawLine(fold, Offset(size.width, 0f), middle, strokeWidth = 1.dp.toPx())
              if (on) {
                drawCircle(Color(0xFFFFF3EA), 6.dp.toPx(), middle)
                drawCircle(wax, 4.5.dp.toPx(), middle)
              }
            },
        )
      }
    }
  }
}
