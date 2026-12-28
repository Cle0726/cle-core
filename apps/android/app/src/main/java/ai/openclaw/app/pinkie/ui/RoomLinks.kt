package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.pinkie.PinkieRoom
import ai.openclaw.app.pinkie.plainUnknownRooms
import ai.openclaw.app.pinkie.roomKeyOf
import ai.openclaw.app.ui.chat.LocalChatRoomLinks
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback

/** The side chats a reply may point at, and how to go there. */
internal class RoomLinks(
  val rooms: List<PinkieRoom>,
  val open: (String) -> Unit,
)

internal val LocalRoomLinks = compositionLocalOf<RoomLinks?> { null }

/** One of Pinkie's replies with its links into the side chats; one to a chat not on the list is plain words. */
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
  val haptics = LocalHapticFeedback.current
  val go: (String) -> Unit = { key ->
    haptics.performHapticFeedback(HapticFeedbackType.ContextClick)
    links.open(key)
  }
  CompositionLocalProvider(LocalChatRoomLinks provides { destination -> roomKeyOf(destination)?.let { key -> { go(key) } } }) {
    content(plainUnknownRooms(text, links.rooms))
  }
}
