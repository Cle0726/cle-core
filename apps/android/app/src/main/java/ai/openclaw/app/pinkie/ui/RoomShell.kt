package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.RoomSupport
import ai.openclaw.app.pinkie.roomStateLabel
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext

/** The side chat on screen: what the title shows and the way back. */
internal class RoomHere(
  val name: String,
  val state: String?,
  val back: () -> Unit,
)

/** Null on the main chat, on an old computer and in the phone's direct chat. */
@Composable
internal fun roomHere(
  app: NodeApp,
  viewModel: MainViewModel,
  directMode: Boolean,
): RoomHere? {
  val key by viewModel.chatSessionKey.collectAsState()
  val mainKey by viewModel.mainSessionKey.collectAsState()
  val sessions by viewModel.chatSessions.collectAsState()
  val rooms by app.pinkieRooms.rooms.collectAsState()
  val support by app.pinkieRooms.support.collectAsState()
  if (directMode || !inRoom(key, mainKey, rooms, support)) return null
  val room = rooms.firstOrNull { it.key == key }
  return RoomHere(roomName(key, mainKey, rooms, sessions), room?.let(::roomStateLabel)) {
    viewModel.switchChatSession(phoneMain(mainKey))
  }
}

/**
 * Everything the side chats add around the home screen: the drawer beside it, the links inside
 * replies, and asking the computer again when something may have changed. [footer] sits at the
 * bottom of the drawer.
 */
@Composable
internal fun RoomShell(
  app: NodeApp,
  viewModel: MainViewModel,
  connected: Boolean,
  directMode: Boolean,
  open: Boolean,
  onOpenChange: (Boolean) -> Unit,
  footer: @Composable () -> Unit,
  page: @Composable () -> Unit,
) {
  val rooms by app.pinkieRooms.rooms.collectAsState()
  val support by app.pinkieRooms.support.collectAsState()
  val key by viewModel.chatSessionKey.collectAsState()
  val mainKey by viewModel.mainSessionKey.collectAsState()
  val sessions by viewModel.chatSessions.collectAsState()
  val running by viewModel.pendingRunCount.collectAsState()
  val computer by viewModel.activeGatewayStableId.collectAsState()

  LaunchedEffect(computer) {
    if (app.roomComputer != computer) {
      app.roomComputer = computer
      app.pinkieRooms.reset()
      app.roomDrafts.clear()
      app.roomPlaces.clear()
    }
  }
  // Asked again on connecting, on coming back to the main chat and whenever a reply ends.
  LaunchedEffect(computer, connected, key == phoneMain(mainKey), running == 0) {
    if (connected) quietly { app.pinkieRooms.refresh() }
  }
  // Looking at a chat reads it.
  val unread = rooms.any { it.key == key && it.unread }
  LaunchedEffect(key, unread, open) {
    if (unread && !open) quietly { app.pinkieRooms.read(key) }
  }

  val go: (String) -> Unit = { next ->
    onOpenChange(false)
    viewModel.switchChatSession(next)
  }
  val actions =
    remember(app, viewModel) {
      RoomActions(
        refresh = { app.pinkieRooms.refresh() },
        create = { title ->
          val made = app.pinkieRooms.create(title)
          viewModel.refreshChatSessions(limit = 100)
          onOpenChange(false)
          viewModel.switchChatSession(made.key)
        },
        rename = { room, title -> app.pinkieRooms.rename(room, title) },
        archive = { app.pinkieRooms.archive(it) },
        restore = { app.pinkieRooms.restore(it) },
        delete = { room ->
          // Once the conversation is gone its row has to go too, even if the drawer closes.
          withContext(NonCancellable) {
            app.pinkieChats.delete(room) {
              if (viewModel.chatSessionKey.value == room) viewModel.switchChatSession(phoneMain(viewModel.mainSessionKey.value))
              app.roomDrafts.forget(room)
            }
            app.pinkieRooms.remove(room)
            viewModel.refreshChatSessions(limit = 100)
          }
        },
      )
    }
  val links = if (support == RoomSupport.Yes && !directMode) RoomLinks(rooms, go) else null
  CompositionLocalProvider(LocalRoomLinks provides links) {
    RoomDrawerHost(
      open = open,
      onClose = { onOpenChange(false) },
      drawer = {
        RoomDrawer(
          rooms = rooms,
          support = support,
          directMode = directMode,
          mainKey = mainKey,
          current = key,
          sessions = sessions,
          actions = actions,
          onOpen = go,
          footer = footer,
        )
      },
      page = page,
    )
  }
}
