package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.R
import ai.openclaw.app.chat.ChatSessionEntry
import ai.openclaw.app.pinkie.PinkieCard
import ai.openclaw.app.pinkie.PinkieException
import ai.openclaw.app.pinkie.PinkieLiveState
import ai.openclaw.app.ui.chat.friendlySessionName
import ai.openclaw.app.ui.chat.isSelectableChatSession
import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.DesktopWindows
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.rememberHazeState
import kotlinx.coroutines.delay

private const val CARD_POLL_MS = 5_000L

private enum class HomeSheet { SESSIONS, MENU }

@Composable
internal fun HomeScreen(
  app: NodeApp,
  viewModel: MainViewModel,
  onComputers: () -> Unit,
) {
  val connection by viewModel.gatewayConnectionDisplay.collectAsState()
  val live by app.liveScreen.state.collectAsState()
  val cards by app.pinkieCards.waiting.collectAsState()
  val shared by app.pinkieShare.pending.collectAsState()
  var sheet by rememberSaveable { mutableStateOf<HomeSheet?>(null) }
  var openCard by remember { mutableStateOf<PinkieCard?>(null) }
  var fullScreen by rememberSaveable { mutableStateOf(false) }
  // The user closed the small window for this piece of work; the next one shows it again.
  var hiddenSince by rememberSaveable { mutableStateOf(0L) }

  LaunchedEffect(shared) {
    if (shared != null) {
      fullScreen = false
      sheet = null
      openCard = null
    }
  }

  AskForReminders()
  LaunchedEffect(connection.isConnected) {
    if (!connection.isConnected) return@LaunchedEffect
    app.liveScreen.followState()
  }
  LaunchedEffect(connection.isConnected) {
    while (connection.isConnected) {
      quietly { app.pinkieCards.refresh() }
      delay(CARD_POLL_MS)
    }
  }

  if (fullScreen) {
    LiveFullScreen(live = app.liveScreen, onClose = { fullScreen = false })
    return
  }
  val shownSince = live.windowSince()
  val behind = rememberHazeState()
  Box(modifier = Modifier.fillMaxSize()) {
    ChatPane(viewModel = viewModel, cards = cards, behind = behind, onOpenCard = { openCard = it })
    val statusBar = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    Box(Modifier.fillMaxWidth().height(statusBar + 76.dp).glassFade(behind))
    HomeBar(viewModel = viewModel, connected = connection.isConnected, behind = behind, onSessions = { sheet = HomeSheet.SESSIONS }, onScreen = { fullScreen = true }, onMenu = { sheet = HomeSheet.MENU })
    if (connection.isConnected && live.available && shownSince > 0 && shownSince != hiddenSince) {
      LiveMiniWindow(
        live = app.liveScreen,
        onOpen = { fullScreen = true },
        onClose = { hiddenSince = shownSince },
        modifier =
          Modifier
            .align(Alignment.TopEnd)
            .statusBarsPadding()
            .padding(top = 74.dp, end = 14.dp),
      )
    }
    openCard?.let { card -> CardSheet(cards = app.pinkieCards, card = card, behind = behind, onClose = { openCard = null }) }
    when (sheet) {
      HomeSheet.SESSIONS -> SessionsSheet(viewModel = viewModel, behind = behind, onClose = { sheet = null })
      HomeSheet.MENU ->
        MenuSheet(app = app, behind = behind, onClose = { sheet = null }) {
          sheet = null
          onComputers()
        }
      null -> Unit
    }
  }
}

/** When the current reason to show the small window began; 0 when there is none. */
private fun PinkieLiveState.windowSince(): Long = working?.since?.coerceAtLeast(1) ?: control?.since?.coerceAtLeast(1) ?: 0

internal suspend fun quietly(block: suspend () -> Unit) {
  try {
    block()
  } catch (_: PinkieException) {
    // Shown elsewhere or retried by the caller.
  } catch (_: IllegalStateException) {
    // Not connected right now.
  }
}

@Composable
internal fun AskForReminders() {
  if (Build.VERSION.SDK_INT < 33) return
  val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
  // Android itself stops asking after the user said no twice.
  LaunchedEffect(Unit) { ask.launch(Manifest.permission.POST_NOTIFICATIONS) }
}

/** Three floating pieces: menu, who you are talking to, the computer. */
@Composable
private fun HomeBar(
  viewModel: MainViewModel,
  connected: Boolean,
  behind: HazeState,
  onSessions: () -> Unit,
  onScreen: () -> Unit,
  onMenu: () -> Unit,
) {
  val sessionKey by viewModel.chatSessionKey.collectAsState()
  val sessions by viewModel.chatSessions.collectAsState()
  val mainKey by viewModel.mainSessionKey.collectAsState()
  val running by viewModel.pendingRunCount.collectAsState()
  Row(
    modifier =
      Modifier
        .fillMaxWidth()
        .statusBarsPadding()
        .padding(horizontal = 14.dp, vertical = 8.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.SpaceBetween,
  ) {
    RoundButton(Icons.Default.Menu, "菜单", behind, onClick = onMenu)
    Row(
      modifier =
        Modifier
          .widthIn(max = 230.dp)
          .glass(behind, CircleShape)
          .clickable(onClickLabel = "对话列表", onClick = onSessions)
          .padding(start = 6.dp, end = 16.dp, top = 5.dp, bottom = 5.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
      Image(painterResource(R.drawable.pinkie_avatar), contentDescription = null, modifier = Modifier.size(36.dp).clip(CircleShape))
      Column {
        Text(sessionTitle(sessionKey, mainKey, sessions), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
          StatusDot(connected)
          Text(
            when {
              !connected -> "正在连接电脑"
              running > 0 -> "正在干活"
              else -> "电脑在线"
            },
            style = MaterialTheme.typography.labelSmall,
            color = LocalGlass.current.inkSoft,
          )
        }
      }
    }
    RoundButton(Icons.Default.DesktopWindows, "看电脑", behind, enabled = connected, onClick = onScreen)
  }
}

internal fun sessionTitle(
  key: String,
  mainKey: String,
  sessions: List<ChatSessionEntry>,
): String {
  val entry = sessions.firstOrNull { it.key == key }
  val named = listOf(entry?.displayName, entry?.label).firstOrNull { !it.isNullOrBlank() }
  return when {
    named != null -> named
    key == mainKey || key == "main" || key.endsWith(":main") -> "碧琪"
    else -> "新对话"
  }
}

/** Chats the user started or can continue; machine-made ones stay out of the way. */
internal fun visibleSessions(
  sessions: List<ChatSessionEntry>,
  mainKey: String,
): List<ChatSessionEntry> {
  val internal = Regex(":(?:subagent|cron|heartbeat|acp|internal-session-effects)(?::|$)")
  return sessions
    .filter { it.archived != true && !internal.containsMatchIn(it.key) && (it.key == mainKey || isSelectableChatSession(it.key, mainKey)) }
    .sortedWith(compareByDescending<ChatSessionEntry> { it.pinned == true }.thenByDescending { it.updatedAtMs ?: 0L })
}

@Composable
private fun SessionsSheet(
  viewModel: MainViewModel,
  behind: HazeState,
  onClose: () -> Unit,
) {
  val sessions by viewModel.chatSessions.collectAsState()
  val mainKey by viewModel.mainSessionKey.collectAsState()
  val current by viewModel.chatSessionKey.collectAsState()
  val running by viewModel.pendingRunCount.collectAsState()
  LaunchedEffect(Unit) { viewModel.refreshChatSessions(limit = 100) }
  GlassSheet(behind = behind, onClose = onClose, title = "对话") {
    val rows = visibleSessions(sessions, mainKey)
    LazyColumn(modifier = Modifier.fillMaxWidth().heightIn(max = 420.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
      if (rows.none { it.key == mainKey }) item { SheetRow("碧琪", current == mainKey) { open(viewModel, mainKey, onClose) } }
      items(rows, key = { it.key }) { row -> SheetRow(rowTitle(row, mainKey, sessions), row.key == current) { open(viewModel, row.key, onClose) } }
    }
    MainPill(text = "新对话", enabled = running == 0, modifier = Modifier.fillMaxWidth().padding(top = 14.dp)) {
      viewModel.startNewChat()
      onClose()
    }
  }
}

private fun rowTitle(
  row: ChatSessionEntry,
  mainKey: String,
  sessions: List<ChatSessionEntry>,
): String = sessionTitle(row.key, mainKey, sessions).let { if (it == "新对话") friendlySessionName(row.key).take(24) else it }

private fun open(
  viewModel: MainViewModel,
  key: String,
  onClose: () -> Unit,
) {
  viewModel.switchChatSession(key)
  onClose()
}

@Composable
private fun SheetRow(
  title: String,
  selected: Boolean,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  Text(
    title,
    maxLines = 1,
    overflow = TextOverflow.Ellipsis,
    style = MaterialTheme.typography.bodyLarge,
    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
    modifier =
      Modifier
        .fillMaxWidth()
        .clip(Radii.cell)
        .background(if (selected) colors.mine else colors.cell)
        .clickable(onClick = onClick)
        .padding(horizontal = 16.dp, vertical = 14.dp),
  )
}

@Composable
private fun MenuSheet(
  app: NodeApp,
  behind: HazeState,
  onClose: () -> Unit,
  onComputers: () -> Unit,
) {
  val session by app.pinkie.session.collectAsState()
  val action = rememberAction()
  val points by produceState<Long?>(null) { quietly { value = app.pinkie.points() } }
  val trust by app.pinkieCards.fullTrust.collectAsState()
  LaunchedEffect(Unit) { quietly { app.pinkieCards.refreshTrust() } }
  GlassSheet(behind = behind, onClose = onClose, title = session?.username.orEmpty()) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
      points?.let { Text("剩余 $it 积分", color = LocalGlass.current.inkSoft, modifier = Modifier.padding(start = 4.dp)) }
      GlassGroup {
        // Unknown until the computer says; no switch rather than a wrong one.
        trust?.let { on ->
          SwitchRow("完全授权", on = on, enabled = !action.busy) { wanted -> action.run { app.pinkieCards.setFullTrust(wanted) } }
          GroupLine()
        }
        MenuRow("课表") {
          onClose()
          app.timetable.shown.value = true
        }
        GroupLine()
        MenuRow("我的电脑", onClick = onComputers)
        GroupLine()
        MenuRow("退出登录") { action.run { app.pinkie.signOut() } }
      }
      Problem(action.problem)
    }
  }
}

@Composable
internal fun SwitchRow(
  title: String,
  on: Boolean,
  enabled: Boolean,
  onChange: (Boolean) -> Unit,
) {
  Row(
    modifier =
      Modifier
        .fillMaxWidth()
        .toggleable(value = on, enabled = enabled, role = Role.Switch, onValueChange = onChange)
        .padding(horizontal = 16.dp, vertical = 4.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Text(title, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
    Switch(checked = on, onCheckedChange = null, modifier = Modifier.padding(vertical = 12.dp))
  }
}

@Composable
private fun MenuRow(
  title: String,
  onClick: () -> Unit,
) {
  Text(
    title,
    style = MaterialTheme.typography.bodyLarge,
    modifier =
      Modifier
        .fillMaxWidth()
        .clickable(onClick = onClick)
        .padding(horizontal = 16.dp, vertical = 16.dp),
  )
}
