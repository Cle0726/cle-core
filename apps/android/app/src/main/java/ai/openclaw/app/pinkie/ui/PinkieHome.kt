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
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.DesktopWindows
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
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
  var sheet by rememberSaveable { mutableStateOf<HomeSheet?>(null) }
  var openCard by remember { mutableStateOf<PinkieCard?>(null) }
  var fullScreen by rememberSaveable { mutableStateOf(false) }
  // The user closed the small window for this piece of work; the next one shows it again.
  var hiddenSince by rememberSaveable { mutableStateOf(0L) }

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
  Box(modifier = Modifier.fillMaxSize().safeDrawingPadding().imePadding()) {
    Column(modifier = Modifier.fillMaxSize()) {
      HomeBar(viewModel = viewModel, connected = connection.isConnected, onSessions = { sheet = HomeSheet.SESSIONS }, onScreen = { fullScreen = true }, onMenu = { sheet = HomeSheet.MENU })
      ChatPane(viewModel = viewModel, cards = cards, onOpenCard = { openCard = it }, modifier = Modifier.weight(1f))
    }
    if (connection.isConnected && live.available && shownSince > 0 && shownSince != hiddenSince) {
      LiveMiniWindow(live = app.liveScreen, onOpen = { fullScreen = true }, onClose = { hiddenSince = shownSince }, modifier = Modifier.align(Alignment.TopEnd).padding(top = 64.dp, end = 12.dp))
    }
  }

  openCard?.let { card -> CardSheet(cards = app.pinkieCards, card = card, onClose = { openCard = null }) }
  when (sheet) {
    HomeSheet.SESSIONS -> SessionsSheet(viewModel = viewModel, onClose = { sheet = null })
    HomeSheet.MENU ->
      MenuSheet(app = app, onClose = { sheet = null }) {
        sheet = null
        onComputers()
      }
    null -> Unit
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
private fun AskForReminders() {
  if (Build.VERSION.SDK_INT < 33) return
  val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
  // Android itself stops asking after the user said no twice.
  LaunchedEffect(Unit) { ask.launch(Manifest.permission.POST_NOTIFICATIONS) }
}

@Composable
private fun HomeBar(
  viewModel: MainViewModel,
  connected: Boolean,
  onSessions: () -> Unit,
  onScreen: () -> Unit,
  onMenu: () -> Unit,
) {
  val sessionKey by viewModel.chatSessionKey.collectAsState()
  val sessions by viewModel.chatSessions.collectAsState()
  val mainKey by viewModel.mainSessionKey.collectAsState()
  val running by viewModel.pendingRunCount.collectAsState()
  Row(modifier = Modifier.fillMaxWidth().padding(start = 8.dp, end = 4.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
    IconButton(onClick = onMenu) { Icon(Icons.Default.Menu, contentDescription = "菜单") }
    Row(
      modifier =
        Modifier
          .weight(1f)
          .clip(RoundedCornerShape(12.dp))
          .clickable(onClick = onSessions)
          .padding(horizontal = 6.dp, vertical = 4.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      Image(painterResource(R.drawable.pinkie_avatar), contentDescription = null, modifier = Modifier.size(34.dp).clip(RoundedCornerShape(11.dp)))
      Column(modifier = Modifier.weight(1f, fill = false)) {
        Text(sessionTitle(sessionKey, mainKey, sessions), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
          StatusDot(connected)
          Text(
            when {
              !connected -> "正在连接电脑"
              running > 0 -> "正在干活"
              else -> "电脑在线"
            },
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
        }
      }
      Icon(Icons.Default.ExpandMore, contentDescription = "对话列表", modifier = Modifier.size(20.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    IconButton(onClick = onScreen, enabled = connected) { Icon(Icons.Default.DesktopWindows, contentDescription = "看电脑") }
    IconButton(onClick = { viewModel.startNewChat() }, enabled = connected && running == 0) { Icon(Icons.Default.Edit, contentDescription = "新对话") }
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

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SessionsSheet(
  viewModel: MainViewModel,
  onClose: () -> Unit,
) {
  val sessions by viewModel.chatSessions.collectAsState()
  val mainKey by viewModel.mainSessionKey.collectAsState()
  val current by viewModel.chatSessionKey.collectAsState()
  LaunchedEffect(Unit) { viewModel.refreshChatSessions(limit = 100) }
  ModalBottomSheet(onDismissRequest = onClose) {
    val rows = visibleSessions(sessions, mainKey)
    LazyColumn(modifier = Modifier.fillMaxWidth().heightIn(max = 520.dp).navigationBarsPadding()) {
      if (rows.none { it.key == mainKey }) item { SessionRow("碧琪", current == mainKey) { open(viewModel, mainKey, onClose) } }
      items(rows, key = { it.key }) { row -> SessionRow(rowTitle(row, mainKey, sessions), row.key == current) { open(viewModel, row.key, onClose) } }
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
private fun SessionRow(
  title: String,
  selected: Boolean,
  onClick: () -> Unit,
) {
  Text(
    title,
    maxLines = 1,
    overflow = TextOverflow.Ellipsis,
    color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
    modifier = Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 24.dp, vertical = 14.dp),
  )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MenuSheet(
  app: NodeApp,
  onClose: () -> Unit,
  onComputers: () -> Unit,
) {
  val session by app.pinkie.session.collectAsState()
  val action = rememberAction()
  val points by produceState<Long?>(null) { quietly { value = app.pinkie.points() } }
  ModalBottomSheet(onDismissRequest = onClose) {
    Column(modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 12.dp)) {
      Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(session?.username.orEmpty(), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
        points?.let { Text("$it 积分", color = MaterialTheme.colorScheme.onSurfaceVariant) }
      }
      SessionRow("我的电脑", selected = false, onClick = onComputers)
      SessionRow("退出登录", selected = false) { action.run { app.pinkie.signOut() } }
      Box(modifier = Modifier.padding(horizontal = 24.dp)) { Problem(action.problem) }
    }
  }
}
