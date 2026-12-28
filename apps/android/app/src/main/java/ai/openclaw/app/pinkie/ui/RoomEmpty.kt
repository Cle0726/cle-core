package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch

private val ROOM_OPENERS = listOf("帮我理一下下一步", "列个要做的清单", "现在进展到哪了")

/** A side chat nobody has written in: its name, what it was opened for, and first lines sent as they read. */
@Composable
internal fun RoomEmpty(
  name: String,
  about: String,
  key: String,
  viewModel: MainViewModel,
  modifier: Modifier = Modifier,
) {
  val colors = LocalGlass.current
  var sending by remember(key) { mutableStateOf(false) }
  Column(
    verticalArrangement = Arrangement.spacedBy(Space.M),
    modifier =
      modifier
        .fillMaxWidth()
        .padding(horizontal = Space.XL)
        .lift(Radii.card)
        .clip(Radii.card)
        .background(colors.float)
        .topLight(Radii.card)
        .padding(Space.L),
  ) {
    Column(Modifier.padding(horizontal = Space.XS), verticalArrangement = Arrangement.spacedBy(Space.XS)) {
      Text(name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, color = colors.ink)
      if (about.isNotBlank()) Text(about, style = MaterialTheme.typography.bodyMedium, color = colors.inkSoft)
    }
    GlassGroup {
      ROOM_OPENERS.forEachIndexed { index, line ->
        if (index > 0) GroupLine()
        Text(
          line,
          style = MaterialTheme.typography.bodyLarge,
          color = colors.ink,
          modifier =
            Modifier
              .fillMaxWidth()
              .clickable(enabled = !sending) {
                sending = true
                viewModel.viewModelScope.launch {
                  try {
                    viewModel.sendChatKeeping(line, emptyList(), key)
                  } finally {
                    sending = false
                  }
                }
              }.padding(horizontal = Space.L, vertical = Space.L),
        )
      }
    }
  }
}
