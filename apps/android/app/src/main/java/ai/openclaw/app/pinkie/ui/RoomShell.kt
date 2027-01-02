package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.chat.ChatSessionEntry
import ai.openclaw.app.pinkie.PinkieException
import ai.openclaw.app.pinkie.PinkieRoom
import ai.openclaw.app.pinkie.RoomSupport
import ai.openclaw.app.pinkie.roomStateLabel
import ai.openclaw.app.pinkie.unlistedRooms
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalFocusManager
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/** While the drawer is open the list is asked again this often. */
private const val ROOM_POLL_MS = 5_000L

/** How long to wait before each new try while a reply points at a chat the list does not have. */
private val ROOM_BEHIND_MS = longArrayOf(500L, 2_000L, 5_000L, 15_000L)

/** The side chat on screen: what the title shows and the way back. */
internal class RoomHere(
  val name: String,
  val state: String?,
  val working: Boolean,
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
  return RoomHere(roomName(key, mainKey, rooms, sessions), room?.let(::roomStateLabel), room?.working == true && !room.archived) {
    viewModel.switchChatSession(phoneMain(mainKey))
  }
}

/**
 * Everything the side chats add around the home screen: the drawer beside it, the links inside
 * replies, and asking the computer again when something may have changed.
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
  page: @Composable () -> Unit,
) {
  val rooms by app.pinkieRooms.rooms.collectAsState()
  val support by app.pinkieRooms.support.collectAsState()
  val key by viewModel.chatSessionKey.collectAsState()
  val mainKey by viewModel.mainSessionKey.collectAsState()
  val sessions by viewModel.chatSessions.collectAsState()
  val running by viewModel.pendingRunCount.collectAsState()
  val computer by viewModel.activeGatewayStableId.collectAsState()
  val focus = LocalFocusManager.current
  // The keyboard of the page behind would cover the account bar at the foot of the panel.
  LaunchedEffect(open) { if (open) focus.clearFocus() }

  val messages by viewModel.chatMessages.collectAsState()
  // What the main chat said last, kept while a side chat is on screen.
  var mainLine by remember(computer) { mutableStateOf<RoomLine?>(null) }
  LaunchedEffect(key, mainKey, messages) {
    if (key == phoneMain(mainKey)) lastLine(messages)?.let { mainLine = it }
  }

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
  // The title service runs after the reply. Only revisit the visible, still unnamed room.
  val needsTopic =
    connected &&
      !directMode &&
      !open &&
      running == 0 &&
      rooms.any { it.key == key && it.title == "新对话" && it.last.isNotBlank() }
  LaunchedEffect(computer, key, needsTopic) {
    if (!needsTopic) return@LaunchedEffect
    for (pause in longArrayOf(1_500L, 4_000L, 9_000L)) {
      delay(pause)
      quietly { app.pinkieRooms.refreshTopic(key) }
    }
  }
  // That timing can miss a chat the reply itself just made, which would leave its link as plain words.
  // So a link to an unlisted chat asks again on its own; one that was deleted is given up on.
  val behind =
    remember(messages, rooms) {
      messages
        .filter { it.role == "assistant" }
        .flatMapTo(HashSet()) { message -> message.content.flatMap { unlistedRooms(it.text.orEmpty(), rooms) } }
    }
  LaunchedEffect(computer, connected, directMode, behind) {
    if (!connected || directMode || behind.isEmpty() || support == RoomSupport.No) return@LaunchedEffect
    for (pause in ROOM_BEHIND_MS) {
      delay(pause)
      quietly { app.pinkieRooms.refresh() }
    }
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
        } catch (err: CancellationException) {
          throw err
        } catch (err: PinkieException) {
          err.message
        } catch (_: IllegalStateException) {
          "电脑没有连上"
        } catch (_: Exception) {
          "暂时没读到子聊天"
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
        create = {
          val made = app.pinkieRooms.createForTopic(phoneMain(viewModel.mainSessionKey.value))
          viewModel.refreshChatSessions(limit = 100)
          opened(made.key)
        },
        rename = { room, title -> app.pinkieRooms.rename(room, title) },
        archive = { app.pinkieRooms.archive(it) },
        restore = { app.pinkieRooms.restore(it) },
        refresh = { app.pinkieRooms.refresh() },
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
  val panel = RoomPanel(rooms, support, directMode, connected, mainKey, key, sessions, mainLine, problem, actions, go)
  CompositionLocalProvider(LocalRoomLinks provides links, LocalRoomPanel provides panel, content = page)
}

/** What the list of side chats shows and does; the panel it sits in belongs to the home screen. */
internal class RoomPanel(
  val rooms: List<PinkieRoom>,
  val support: RoomSupport,
  val directMode: Boolean,
  val connected: Boolean,
  val mainKey: String,
  val current: String,
  val sessions: List<ChatSessionEntry>,
  val mainLine: RoomLine?,
  /** Why the list could not be read just now. */
  val problem: String?,
  val actions: RoomActions,
  val open: (String) -> Unit,
)

internal val LocalRoomPanel = compositionLocalOf<RoomPanel?> { null }
