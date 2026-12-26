package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.chat.ChatSessionEntry
import ai.openclaw.app.pinkie.PinkieCard
import ai.openclaw.app.pinkie.PinkieException
import ai.openclaw.app.pinkie.PinkieLiveState
import ai.openclaw.app.pinkie.PinkieSharedDraft
import ai.openclaw.app.pinkie.ReminderCheckJob
import ai.openclaw.app.ui.chat.friendlySessionName
import ai.openclaw.app.ui.chat.isSelectableChatSession
import ai.openclaw.app.ui.chat.outboxItemsForSession
import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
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
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.rememberHazeState
import kotlinx.coroutines.delay

private const val CARD_POLL_MS = 5_000L
private const val USAGE_POLL_MS = 120_000L

/** Typing settles before the computer is asked. */
private const val SEARCH_PAUSE_MS = 300L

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
  var plans by rememberSaveable { mutableStateOf(false) }
  val member by app.pinkie.membership.collectAsState()
  val running by viewModel.pendingRunCount.collectAsState()
  // The user closed the small window for this piece of work; the next one shows it again.
  var hiddenSince by rememberSaveable { mutableStateOf(0L) }
  val fresh = rememberFresh(viewModel)
  val takeOver = rememberAction()

  LaunchedEffect(shared) {
    if (shared != null) {
      plans = false
      fullScreen = false
      sheet = null
      openCard = null
    }
  }

  AskForReminders()
  val reminderContext = LocalContext.current
  LaunchedEffect(Unit) { ReminderCheckJob.keep(reminderContext) }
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
  // Usage moves when work runs: ask again as soon as the computer goes idle, and now and then.
  LaunchedEffect(running == 0) {
    while (true) {
      quietly { app.pinkie.refreshMembership() }
      delay(USAGE_POLL_MS)
    }
  }

  if (fullScreen) {
    LiveFullScreen(live = app.liveScreen, onClose = { fullScreen = false })
    return
  }
  val shownSince = live.windowSince()
  val behind = rememberHazeState()
  Box(modifier = Modifier.fillMaxSize()) {
    ChatPane(
      viewModel = viewModel,
      cards = cards,
      answers = app.pinkieCards,
      behind = behind,
      onOpenCard = { openCard = it },
      notice = { member?.let { UsageNotice(it, behind) { plans = true } } },
    ) { padding ->
      Desk(
        live = app.liveScreen,
        connected = connection.isConnected,
        watching = sheet == null && openCard == null && !plans,
        padding = padding,
        onOpen = { fullScreen = true },
        onTakeOver = {
          fullScreen = true
          takeOver.run { app.liveScreen.takeOver() }
        },
        // The composer takes it as a draft: filled in, not sent.
        onPick = { app.pinkieShare.offer(PinkieSharedDraft(text = it)) },
      )
    }
    val statusBar = WindowInsets.statusBars.asPaddingValues().calculateTopPadding()
    Box(Modifier.fillMaxWidth().height(statusBar + 76.dp).glassFade(behind))
    HomeBar(viewModel = viewModel, fresh = fresh, connected = connection.isConnected, behind = behind, onSessions = { sheet = HomeSheet.SESSIONS }, onScreen = { fullScreen = true }, onMenu = { sheet = HomeSheet.MENU })
    // The empty home already shows the computer; a second picture of it would be noise.
    if (!fresh && connection.isConnected && live.available && shownSince > 0 && shownSince != hiddenSince) {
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
      HomeSheet.SESSIONS -> SessionsSheet(app = app, viewModel = viewModel, behind = behind, onClose = { sheet = null })
      HomeSheet.MENU ->
        MenuSheet(
          app = app,
          behind = behind,
          onClose = { sheet = null },
          onPlans = {
            sheet = null
            plans = true
          },
        ) {
          sheet = null
          onComputers()
        }
      null -> Unit
    }
    if (plans) member?.let { PlansScreen(member = it, link = app.pinkie, onClose = { plans = false }) }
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

/** Nothing said and nothing under way: the page shows the computer instead. */
@Composable
private fun rememberFresh(viewModel: MainViewModel): Boolean {
  val messages = viewModel.chatMessages.collectAsState()
  val loading = viewModel.chatHistoryLoading.collectAsState()
  val running = viewModel.pendingRunCount.collectAsState()
  val tools = viewModel.chatPendingToolCalls.collectAsState()
  val streaming = viewModel.chatStreamingAssistantText.collectAsState()
  val outbox = viewModel.chatOutboxItems.collectAsState()
  val sessionKey = viewModel.chatSessionKey.collectAsState()
  val mainKey = viewModel.mainSessionKey.collectAsState()
  // Read inside derivedStateOf, so streaming text does not redraw the whole page.
  val fresh by remember(viewModel) {
    derivedStateOf {
      !loading.value &&
        running.value == 0 &&
        tools.value.isEmpty() &&
        streaming.value.isNullOrBlank() &&
        messages.value.none(::showsSomething) &&
        outboxItemsForSession(outbox.value, sessionKey.value, mainKey.value).isEmpty()
    }
  }
  return fresh
}

/** Three floating pieces: menu, who you are talking to, the computer. */
@Composable
private fun HomeBar(
  viewModel: MainViewModel,
  fresh: Boolean,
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
    if (fresh) {
      // The wordmark alone; it opens the conversations just like the pill does.
      val mark = remember { MutableInteractionSource() }
      Box(
        Modifier
          .jelly(mark)
          .clip(CircleShape)
          .clickable(interactionSource = mark, indication = LocalIndication.current, onClickLabel = "对话列表", onClick = onSessions)
          .padding(horizontal = 18.dp, vertical = 10.dp),
      ) {
        WordmarkTitle(Modifier.size(width = 96.dp, height = 32.dp))
      }
    } else {
      val pill = remember { MutableInteractionSource() }
      Row(
        modifier =
          Modifier
            .widthIn(max = 230.dp)
            .jelly(pill, down = 0.96f)
            .glass(behind, CircleShape)
            .clickable(interactionSource = pill, indication = LocalIndication.current, onClickLabel = "对话列表", onClick = onSessions)
            .padding(horizontal = 20.dp, vertical = 7.dp),
      ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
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
    key == mainKey || key == "main" || key.endsWith(":main") -> "Pinkie"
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

/** The chats whose shown name contains [query]; [found] is what the computer adds to the rows already here. */
internal fun searchSessions(
  known: List<ChatSessionEntry>,
  found: List<ChatSessionEntry>,
  query: String,
  mainKey: String,
): List<ChatSessionEntry> {
  val words = query.trim()
  if (words.isEmpty()) return visibleSessions(known, mainKey)
  // The computer also matches keys and model names, which nobody sees on the rows.
  return visibleSessions((known + found).distinctBy { it.key }, mainKey).filter { rowTitle(it, mainKey).contains(words, ignoreCase = true) }
}

/** The computer keeps every main conversation. */
internal fun canDeleteSession(
  key: String,
  mainKey: String,
): Boolean = key != mainKey && key != "main" && key != "global" && !key.endsWith(":main")

@Composable
private fun SessionsSheet(
  app: NodeApp,
  viewModel: MainViewModel,
  behind: HazeState,
  onClose: () -> Unit,
) {
  val sessions by viewModel.chatSessions.collectAsState()
  val mainKey by viewModel.mainSessionKey.collectAsState()
  val current by viewModel.chatSessionKey.collectAsState()
  val running by viewModel.pendingRunCount.collectAsState()
  // What was known when the sheet opened; a refresh shows next time, so rows never move under a finger.
  var known by remember { mutableStateOf(sessions) }
  var found by remember { mutableStateOf(emptyList<ChatSessionEntry>()) }
  var query by rememberSaveable { mutableStateOf("") }
  var editing by remember { mutableStateOf<ChatSessionEntry?>(null) }
  LaunchedEffect(Unit) { viewModel.refreshChatSessions(limit = 100) }
  LaunchedEffect(query) {
    if (query.isBlank()) return@LaunchedEffect
    delay(SEARCH_PAUSE_MS)
    found = viewModel.fetchChatSessionList(search = query.trim(), archived = false)
  }

  // The user's own change shows at once; the refresh keeps the title above the chat right.
  fun change(edit: (List<ChatSessionEntry>) -> List<ChatSessionEntry>) {
    known = edit(known.ifEmpty { sessions })
    found = edit(found)
    editing = null
    viewModel.refreshChatSessions(limit = 100)
  }
  val chosen = editing
  GlassSheet(behind = behind, onClose = onClose, title = if (chosen == null) "对话" else rowTitle(chosen, mainKey).take(24)) {
    if (chosen != null) {
      SessionEditor(
        title = rowTitle(chosen, mainKey),
        canDelete = canDeleteSession(chosen.key, mainKey),
        onBack = { editing = null },
        onRename = { name ->
          app.pinkieChats.rename(chosen.key, name)
          change { rows -> rows.map { if (it.key == chosen.key) it.copy(displayName = name, label = name) else it } }
        },
        onDelete = {
          app.pinkieChats.delete(chosen.key) {
            if (viewModel.chatSessionKey.value == chosen.key) viewModel.switchChatSession(viewModel.mainSessionKey.value)
            change { rows -> rows.filterNot { it.key == chosen.key } }
          }
        },
      )
    } else {
      val all = known.ifEmpty { sessions }
      val rows = searchSessions(all, found, query, mainKey)
      // The main conversation is always there, even before its first message.
      val bareMain = all.none { it.key == mainKey } && "Pinkie".contains(query.trim(), ignoreCase = true)
      GlassField(value = query, onValueChange = { query = it }, label = "搜索", modifier = Modifier.padding(bottom = 10.dp))
      LazyColumn(
        // While searching the height stays, so the field does not jump with every letter.
        modifier = Modifier.weight(1f, fill = false).fillMaxWidth().then(if (query.isBlank()) Modifier.heightIn(max = 420.dp) else Modifier.height(420.dp)),
        verticalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        if (bareMain) item { SheetRow("Pinkie", current == mainKey) { open(viewModel, mainKey, onClose) } }
        items(rows, key = { it.key }) { row -> SheetRow(rowTitle(row, mainKey), row.key == current, onLongClick = { editing = row }) { open(viewModel, row.key, onClose) } }
        if (rows.isEmpty() && !bareMain) item { Text("没有找到", color = LocalGlass.current.inkSoft, modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp)) }
      }
      MainPill(text = "新对话", enabled = running == 0, modifier = Modifier.fillMaxWidth().padding(top = 14.dp)) {
        viewModel.startNewChat()
        onClose()
      }
    }
  }
}

private enum class EditStep { CHOOSE, RENAME, DELETE }

/** What a long press on a chat opens: a new name, or deleting it after one more yes. */
@Composable
private fun SessionEditor(
  title: String,
  canDelete: Boolean,
  onBack: () -> Unit,
  onRename: suspend (String) -> Unit,
  onDelete: suspend () -> Unit,
) {
  val action = rememberAction()
  var step by remember { mutableStateOf(EditStep.CHOOSE) }
  var name by remember { mutableStateOf(title) }
  Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
    when (step) {
      EditStep.CHOOSE ->
        GlassGroup {
          MenuRow("改名") { step = EditStep.RENAME }
          if (canDelete) {
            GroupLine()
            MenuRow("删除") { step = EditStep.DELETE }
          }
        }
      EditStep.RENAME -> GlassField(value = name, onValueChange = { name = it }, label = "名字")
      EditStep.DELETE -> Text("删除后找不回来，确定删除吗？", style = MaterialTheme.typography.bodyLarge)
    }
    Problem(action.problem)
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
      val wide = Modifier.weight(1f)
      QuietPill(text = "取消", enabled = !action.busy, modifier = wide, onClick = onBack)
      when (step) {
        EditStep.CHOOSE -> Unit
        EditStep.RENAME -> MainPill(text = "保存", enabled = name.isNotBlank() && name.trim() != title, busy = action.busy, modifier = wide) { action.run { onRename(name.trim()) } }
        EditStep.DELETE -> MainPill(text = "删除", busy = action.busy, modifier = wide) { action.run { onDelete() } }
      }
    }
  }
}

private fun rowTitle(
  row: ChatSessionEntry,
  mainKey: String,
): String = sessionTitle(row.key, mainKey, listOf(row)).let { if (it == "新对话") friendlySessionName(row.key).take(24) else it }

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
  onLongClick: (() -> Unit)? = null,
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
        .background(if (selected) colors.picked else colors.cell)
        .combinedClickable(onLongClickLabel = "改名或删除".takeIf { onLongClick != null }, onLongClick = onLongClick, onClick = onClick)
        .padding(horizontal = 16.dp, vertical = 14.dp),
  )
}

@Composable
private fun MenuSheet(
  app: NodeApp,
  behind: HazeState,
  onClose: () -> Unit,
  onPlans: () -> Unit,
  onComputers: () -> Unit,
) {
  val session by app.pinkie.session.collectAsState()
  val action = rememberAction()
  val member by app.pinkie.membership.collectAsState()
  val uninvited by app.pinkie.uninvited.collectAsState()
  val trust by app.pinkieCards.fullTrust.collectAsState()
  val briefing by app.pinkieCards.briefing.collectAsState()
  LaunchedEffect(Unit) { quietly { app.pinkieCards.refreshTrust() } }
  LaunchedEffect(Unit) { quietly { app.pinkieCards.refreshBriefing() } }
  LaunchedEffect(Unit) { quietly { app.pinkie.refreshMembership() } }
  GlassSheet(behind = behind, onClose = onClose, title = session?.username.orEmpty()) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
      // The panel grows upwards from the bottom, so the rows below never move under a finger.
      member?.let { MembershipCell(it, onPlans) }
      uninvited?.let {
        GlassGroup { Text(it, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp)) }
      }
      GlassGroup {
        var saving by remember { mutableStateOf("") }
        SwitchRow("完全授权", on = trust, enabled = !action.busy, saving = action.busy && saving == "trust") { wanted ->
          saving = "trust"
          action.run { app.pinkieCards.setFullTrust(wanted) }
        }
        GroupLine()
        SwitchRow("每日早晚报", on = briefing, enabled = !action.busy, saving = action.busy && saving == "briefing") { wanted ->
          saving = "briefing"
          action.run { app.pinkieCards.setBriefing(wanted) }
        }
        GroupLine()
        MenuRow("课表") {
          onClose()
          app.timetable.shown.value = true
        }
        GroupLine()
        MenuRow("我的电脑", onClick = onComputers)
        GroupLine()
        SkinRow()
        GroupLine()
        MenuRow("退出登录") { action.run { app.pinkie.signOut() } }
      }
      Problem(action.problem)
    }
  }
}

/** [on] is null until the computer says; then no switch rather than a wrong one, in a row of the same height. */
@Composable
internal fun SwitchRow(
  title: String,
  on: Boolean?,
  enabled: Boolean,
  saving: Boolean = false,
  onChange: (Boolean) -> Unit,
) {
  val haptics = LocalHapticFeedback.current
  Row(
    modifier =
      Modifier
        .fillMaxWidth()
        .height(64.dp)
        .then(
          if (on == null) {
            Modifier
          } else {
            Modifier.toggleable(value = on, enabled = enabled, role = Role.Switch) { next ->
              haptics.performHapticFeedback(if (next) HapticFeedbackType.ToggleOn else HapticFeedbackType.ToggleOff)
              onChange(next)
            }
          },
        ).padding(horizontal = 16.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Text(title, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
    if (on != null) {
      Switch(
        checked = on,
        onCheckedChange = null,
        thumbContent =
          if (saving) {
            { CircularProgressIndicator(modifier = Modifier.size(12.dp), strokeWidth = 1.5.dp) }
          } else {
            null
          },
      )
    }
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
