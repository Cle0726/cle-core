package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch

private const val ROOM_OPENER = "帮我理一下下一步"

/** A side chat nobody has written in: its name, and a first line that is sent as it reads. */
@Composable
internal fun RoomEmpty(
  name: String,
  key: String,
  viewModel: MainViewModel,
  modifier: Modifier = Modifier,
) {
  var sending by remember(key) { mutableStateOf(false) }
  Column(modifier, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
    Text(
      name,
      style = MaterialTheme.typography.titleLarge,
      fontWeight = FontWeight.SemiBold,
      color = LocalGlass.current.ink,
      textAlign = TextAlign.Center,
      modifier = Modifier.padding(horizontal = 24.dp),
    )
    QuietPill(text = ROOM_OPENER, busy = sending) {
      sending = true
      viewModel.viewModelScope.launch {
        try {
          viewModel.sendChatKeeping(ROOM_OPENER, emptyList(), key)
        } finally {
          sending = false
        }
      }
    }
  }
}
