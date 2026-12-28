package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.PinkieException
import ai.openclaw.app.pinkie.RoomSupport
import ai.openclaw.app.pinkie.roomStateLabel
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/** While the drawer is open the list is asked again this often. */
private const val ROOM_POLL_MS = 5_000L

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
  /** The user went to a conversation from here; the chat page has to be the one showing. */
  onWent: () -> Unit,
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
  // While the list is open it is asked again every few seconds; its looks only show what came back.
  var problem by remember { mutableStateOf<String?>(null) }
  LaunchedEffect(open, directMode) {
    if (!open || directMode) return@LaunchedEffect
    problem = null
    while (true) {
      problem =
        try {
          app.pinkieRooms.refresh()
          null
        } catch (err: PinkieException) {
          err.message
        } catch (_: IllegalStateException) {
          "电脑没有连上。"
        }
      delay(ROOM_POLL_MS)
    }
  }
  // Looking at a chat reads it.
  val unread = rooms.any { it.key == key && (it.unread || it.failed) }
  LaunchedEffect(key, unread, open) {
    if (unread && !open) quietly { app.pinkieRooms.read(key) }
  }

  val go: (String) -> Unit = { next ->
    onOpenChange(false)
    onWent()
    viewModel.switchChatSession(next)
  }
  val opened by rememberUpdatedState(go)
  val actions =
    remember(app, viewModel) {
      RoomActions(
        create = { title ->
          val made = app.pinkieRooms.create(title)
          viewModel.refreshChatSessions(limit = 100)
          opened(made.key)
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
          problem = problem,
          actions = actions,
          onOpen = go,
          footer = footer,
        )
      },
      page = page,
    )
  }
}

/** The menu lives at the foot of the drawer while the corner button opens side chats. */
@Composable
internal fun RoomMenuRow(onClick: () -> Unit) {
  Text(
    "菜单",
    style = MaterialTheme.typography.bodyLarge,
    color = LocalGlass.current.ink,
    modifier =
      Modifier
        .fillMaxWidth()
        .clip(Radii.cell)
        .clickable(onClick = onClick)
        .padding(horizontal = 14.dp, vertical = 16.dp),
  )
}
