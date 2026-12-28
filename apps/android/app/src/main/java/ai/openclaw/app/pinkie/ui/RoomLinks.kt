package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.pinkie.PinkieRoom
import ai.openclaw.app.pinkie.firstRoom
import ai.openclaw.app.pinkie.plainUnknownRooms
import ai.openclaw.app.pinkie.roomKeyOf
import ai.openclaw.app.ui.chat.LocalChatRoomLinks
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/** The side chats a reply may point at, and how to go there. */
internal class RoomLinks(
  val rooms: List<PinkieRoom>,
  val open: (String) -> Unit,
)

internal val LocalRoomLinks = compositionLocalOf<RoomLinks?> { null }

/** One of Pinkie's replies with its way into the side chats: a tag above it, and links in the words. */
@Composable
internal fun RoomReply(
  text: String,
  content: @Composable (String) -> Unit,
) {
  val links = LocalRoomLinks.current
  if (links == null) {
    content(text)
    return
  }
  val tagged = firstRoom(text, links.rooms)
  val haptics = LocalHapticFeedback.current
  val go: (String) -> Unit = { key ->
    haptics.performHapticFeedback(HapticFeedbackType.ContextClick)
    links.open(key)
  }
  Column {
    if (tagged != null) {
      val colors = LocalGlass.current
      val press = remember { MutableInteractionSource() }
      Text(
        "# ${tagged.title} ›",
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        style = MaterialTheme.typography.labelLarge,
        color = colors.ink,
        modifier =
          Modifier
            .padding(start = 6.dp)
            .jelly(press, down = 0.94f)
            .clip(CircleShape)
            .background(colors.cell)
            .border(1.dp, colors.hairline, CircleShape)
            .clickable(interactionSource = press, indication = null, onClickLabel = "进子聊天") { go(tagged.key) }
            .padding(horizontal = 12.dp, vertical = 6.dp),
      )
    }
    CompositionLocalProvider(LocalChatRoomLinks provides { destination -> roomKeyOf(destination)?.let { key -> { go(key) } } }) {
      content(plainUnknownRooms(text, links.rooms))
    }
  }
}
