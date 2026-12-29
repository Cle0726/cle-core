package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.pinkie.PinkieRoom
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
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
import androidx.compose.ui.layout.layout
import androidx.compose.ui.text.TextLayoutResult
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
) = LetterType { RoomSheet(room, viewModel, modifier) }

@Composable
private fun RoomSheet(
  room: PinkieRoom,
  viewModel: MainViewModel,
  modifier: Modifier,
) {
  val colors = LocalGlass.current
  val gold = stationeryGold()
  var sending by remember(room.key) { mutableStateOf(false) }
  val opener = roomOpener(room.about)
  Column(
    modifier
      .fillMaxWidth()
      .verticalScroll(rememberScrollState())
      .padding(start = 28.dp, end = 28.dp, top = 34.dp, bottom = Space.XL)
      .letterPaper(airmail = true)
      .padding(start = 22.dp, end = 22.dp, top = 26.dp, bottom = 22.dp),
  ) {
    Box(Modifier.fillMaxWidth()) {
      Text(
        room.title,
        Modifier.fillMaxWidth().padding(end = 84.dp),
        fontFamily = songti,
        fontWeight = FontWeight.Bold,
        fontSize = 29.sp,
        lineHeight = 36.sp,
        color = colors.ink,
      )
      if (room.createdAt > 0) {
        val day = Instant.ofEpochMilli(room.createdAt).atZone(ZoneId.systemDefault()).toLocalDate()
        // Stuck in the corner: it takes no height, so the words start right under the name.
        Postmark(
          "${day.monthValue}·${day.dayOfMonth}",
          "开启",
          Modifier
            .align(Alignment.TopEnd)
            .offset(x = 16.dp, y = (-4).dp)
            .layout { measurable, constraints ->
              val stamp = measurable.measure(constraints)
              layout(stamp.width, 0) { stamp.place(0, 0) }
            }.alpha(0.8f),
        )
      }
    }
    // Ruled like writing paper: what it was opened for is written on the lines, or they wait empty.
    var set by remember(room.key) { mutableStateOf<TextLayoutResult?>(null) }
    Text(
      room.about,
      Modifier
        .fillMaxWidth()
        .padding(top = 14.dp)
        .drawBehind {
          // Large text is not scaled evenly, so the rules take their places from the lines as set.
          val words = set ?: return@drawBehind
          val last = words.lineCount - 1
          val step = (words.getLineBottom(last) - words.getLineTop(last)).coerceAtLeast(1f)
          var row = 0
          var y = words.getLineBottom(0)
          while (y <= size.height + 1.dp.toPx()) {
            drawLine(gold.copy(alpha = 0.4f), Offset(0f, y - 1.dp.toPx()), Offset(size.width, y - 1.dp.toPx()), strokeWidth = 1.dp.toPx())
            row++
            y = if (row <= last) words.getLineBottom(row) else y + step
          }
        },
      onTextLayout = { set = it },
      minLines = 3,
      fontFamily = songti,
      fontSize = 16.sp,
      lineHeight = 30.sp,
      color = colors.ink,
    )
    PaperKey(opener.label, Modifier.fillMaxWidth().padding(top = 22.dp), enabled = !sending, height = 50.dp) {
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
