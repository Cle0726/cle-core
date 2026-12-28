package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.pinkie.PinkieRoom
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZoneId

/**
 * A side chat nobody has written in, as a fresh sheet: its name, what the main chat opened it for, and
 * one first line that follows from that.
 */
@Composable
internal fun RoomEmpty(
  room: PinkieRoom,
  viewModel: MainViewModel,
  modifier: Modifier = Modifier,
) {
  val colors = LocalGlass.current
  val gold = stationeryGold()
  var sending by remember(room.key) { mutableStateOf(false) }
  val opener = roomOpener(room.about)
  val line = 30.sp
  Column(
    modifier
      .fillMaxWidth()
      .verticalScroll(rememberScrollState())
      .padding(horizontal = Space.XL, vertical = Space.M)
      .letterPaper(airmail = true)
      .padding(horizontal = 22.dp, vertical = Space.XL),
  ) {
    Row(verticalAlignment = Alignment.Top) {
      Text(
        room.title,
        Modifier.weight(1f).padding(top = Space.XS),
        fontFamily = songti,
        fontWeight = FontWeight.Bold,
        fontSize = 27.sp,
        lineHeight = 36.sp,
        color = colors.ink,
      )
      if (room.createdAt > 0) {
        val day = Instant.ofEpochMilli(room.createdAt).atZone(ZoneId.systemDefault()).toLocalDate()
        Postmark("${day.monthValue}·${day.dayOfMonth}", "开启", Modifier.alpha(0.8f))
      }
    }
    // Ruled like writing paper: what it was opened for is written on the lines, or they wait empty.
    Text(
      room.about,
      Modifier
        .fillMaxWidth()
        .padding(top = Space.M)
        .drawBehind {
          val step = line.toPx()
          var y = step - 1.dp.toPx()
          while (y <= size.height) {
            drawLine(gold.copy(alpha = 0.4f), Offset(0f, y), Offset(size.width, y), strokeWidth = 1.dp.toPx())
            y += step
          }
        },
      minLines = if (room.about.isBlank()) 2 else 3,
      fontFamily = songti,
      fontSize = 16.sp,
      lineHeight = line,
      color = colors.ink,
    )
    PaperKey(opener.label, Modifier.fillMaxWidth().padding(top = Space.XL), enabled = !sending) {
      sending = true
      viewModel.viewModelScope.launch {
        try {
          viewModel.sendChatKeeping(opener.words, emptyList(), room.key)
        } finally {
          sending = false
        }
      }
    }
  }
}
