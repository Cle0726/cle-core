package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.chat.ChatSessionEntry
import ai.openclaw.app.pinkie.ComputerResult
import ai.openclaw.app.pinkie.DirectChatState
import ai.openclaw.app.pinkie.DirectComputer
import ai.openclaw.app.pinkie.MemoryLoadState
import ai.openclaw.app.pinkie.PhoneTodoBook
import ai.openclaw.app.pinkie.PinkieCard
import ai.openclaw.app.pinkie.PinkieException
import ai.openclaw.app.pinkie.PinkieLiveState
import ai.openclaw.app.pinkie.PinkieSharedDraft
import ai.openclaw.app.pinkie.RoomSupport
import ai.openclaw.app.pinkie.submitComputerTask
import ai.openclaw.app.pinkie.todoForNotice
import ai.openclaw.app.ui.chat.friendlySessionName
import ai.openclaw.app.ui.chat.isSelectableChatSession
import android.Manifest
import android.os.Build
import android.util.Log
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.rememberHazeState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.yield

// Only UI reads stop when the activity is hidden. The gateway and background
// reminders (including approval cards) have their own lifetimes.
internal suspend fun Flow<Lifecycle.State>.whileHomeVisible(read: suspend () -> Unit) {
  map { it.isAtLeast(Lifecycle.State.STARTED) }
    .distinctUntilChanged()
    .collectLatest { visible -> if (visible) read() }
}

private const val CARD_POLL_MS = 5_000L
private const val USAGE_POLL_MS = 120_000L

/** Typing settles before the computer is asked. */
private const val SEARCH_PAUSE_MS = 300L

private enum class HomeSheet { SESSIONS, MENU, GUIDE, TOOLS }

/** Where the to-do page grew from, and the to-do a reminder was about. */
private data class TodosAt(
  val from: GrowFrom,
  val focus: String,
)

/** What covers the whole screen on top of the chat. */
private enum class HomeCover { SCREEN, }

internal fun offerDirectChat(
  connected: Boolean,
  routing: MemoryLoadState,
): Boolean = !connected || routing == MemoryLoadState.FAILED || routing == MemoryLoadState.UNSUPPORTED

internal fun canReturnToComputer(
  hasComputer: Boolean,
  preferPhoneChat: Boolean,
  summarize: Boolean,
): Boolean = hasComputer && preferPhoneChat && !summarize

@Composable
internal fun HomeScreen(
  app: NodeApp,
  viewModel: MainViewModel,
  hasComputer: Boolean,
  onComputers: () -> Unit,
) {
  val connection by viewModel.gatewayConnectionDisplay.collectAsState()
  val chat = app.directChat
  val directState by chat.state.collectAsState()
  val phoneDraft = rememberSaveable(chat) { mutableStateOf("") }
  var preferPhoneChat by rememberSaveable { mutableStateOf(true) }
  var activeComputerTask by remember { mutableStateOf<DispatchedComputerTask?>(null) }
  val live by app.liveScreen.state.collectAsState()
  val cards by app.pinkieCards.waiting.collectAsState()
  val shared by app.pinkieShare.pending.collectAsState()
  val summarize = shared?.let { it.external && it.files.isEmpty() && it.text.isNotBlank() } == true
  val directMode = !hasComputer || preferPhoneChat || summarize
  val chatMessages by viewModel.chatMessages.collectAsState()
  val activePlan by app.pinkiePlan.plan.collectAsState()
  val chatSessionKey by viewModel.chatSessionKey.collectAsState()
  val chatError by viewModel.chatError.collectAsState()
  var sheet by rememberSaveable { mutableStateOf<HomeSheet?>(null) }
  var openCard by remember { mutableStateOf<PinkieCard?>(null) }
  // What the open card and the menu grew out of, so they can go back there.
  var cardFrom by remember { mutableStateOf<GrowFrom?>(null) }
  var menuFrom by remember { mutableStateOf<GrowFrom?>(null) }
  // Open while this is set: where the to-do page grew from, and the one it was opened for.
  var todosAt by remember { mutableStateOf<TodosAt?>(null) }
  val gateway by viewModel.activeGatewayStableId.collectAsState()
  val deskHistory = remember(gateway) { DeskHistory() }
  val postbox = remember(gateway) { Postbox() }
  var profileAt by remember { mutableStateOf<GrowFrom?>(null) }
  var post by remember { mutableStateOf<GrowFrom?>(null) }
  // The phone's own list, kept per computer: another computer's must never show.
  val phone = app.phoneData
  val todos = remember(phone) { PhoneTodoBook(phone.todos) }
  val todoItems by phone.todos.items.collectAsState()
  var fullScreen by rememberSaveable { mutableStateOf(false) }
  var plans by remember { mutableStateOf<GrowFrom?>(null) }
  var tab by rememberSaveable { mutableStateOf(HomeTab.CHAT) }
  val roomSupport by app.pinkieRooms.support.collectAsState()
  // With the computer off the panel still says side chats need it.
  val roomsEntry = if (directMode) hasComputer else roomSupport == RoomSupport.Yes
  val here = roomHere(app, viewModel, directMode)
  val deck = rememberDeck({ tab }) { tab = it }
  val member by app.pinkie.membership.collectAsState()
  val running by viewModel.pendingRunCount.collectAsState()
  // The user closed the small window for this piece of work; the next one shows it again.
  var hiddenSince by rememberSaveable { mutableStateOf(0L) }
  var expandedSince by rememberSaveable { mutableStateOf(0L) }
  var takeOnOpen by remember { mutableStateOf(false) }
  val tools by viewModel.chatPendingToolCalls.collectAsState()
  val approvals by viewModel.execApprovals.collectAsState()
  val table by app.timetable.state.collectAsState()
  val owner = LocalLifecycleOwner.current
  val lifecycle by owner.lifecycle.currentStateFlow.collectAsState()
  val window = LocalWindowInfo.current.containerSize
  val density = LocalDensity.current
  val tallEnough = with(density) { window.height.toDp() >= 560.dp }
  val typing = WindowInsets.ime.getBottom(density) > 0
  val enoughRoom = tallEnough && !typing
  val focusManager = LocalFocusManager.current
  val start = live.working?.since?.coerceAtLeast(1) ?: 0L
  val activeDesk = live.showWorkWindow(connection.isConnected, hiddenSince)
  val expanded = activeDesk && showDesk(expandedSince != start, cards.isNotEmpty() || approvals.isNotEmpty(), enoughRoom)
  val watching = lifecycle == Lifecycle.State.RESUMED && sheet == null && openCard == null && todosAt == null && post == null && profileAt == null && plans == null && !fullScreen && tab == HomeTab.CHAT
  GiftLetters(app.pinkie, member, eligible = watching && !typing && !expanded && approvals.isEmpty())
  val pick: (String) -> Unit = { app.pinkieShare.offer(PinkieSharedDraft(text = it)) }
  LaunchedEffect(start) {
    if (start == 0L) {
      expandedSince = 0L
      hiddenSince = 0L
    }
  }

  LaunchedEffect(shared) {
    if (summarize) preferPhoneChat = true
    if (shared != null) {
      plans = null
      post = null
      profileAt = null
      fullScreen = false
      takeOnOpen = false
      sheet = null
      tab = HomeTab.CHAT
      openCard = null
      todosAt = null
    }
  }

  val dispatchScope = rememberCoroutineScope()
  DisposableEffect(chat, viewModel) {
    chat.setComputerBridge(
      availability = {
        when {
          !viewModel.gatewayConnectionDisplay.value.isConnected || !viewModel.chatHealthOk.value -> DirectComputer.OFFLINE
          activeComputerTask != null || viewModel.pendingRunCount.value > 0 -> DirectComputer.BUSY
          else -> DirectComputer.READY
        }
      },
      onDispatch = { task ->
        val busy = activeComputerTask != null || viewModel.pendingRunCount.value > 0
        val online = viewModel.gatewayConnectionDisplay.value.isConnected && viewModel.chatHealthOk.value
        if (busy || !online) {
          false
        } else {
          val baseline =
            viewModel.chatMessages.value
              .lastOrNull { it.role.equals("assistant", ignoreCase = true) && showsSomething(it) }
              ?.id
          val taskId =
            java.util.UUID
              .randomUUID()
              .toString()
          val room = viewModel.chatSessionKey.value
          val startedAt = System.currentTimeMillis()
          app.pinkiePlan.beginDirectTask(room, taskId, startedAt)
          activeComputerTask =
            DispatchedComputerTask(
              id = taskId,
              title = task.title,
              sessionKey = room,
              startedAtMs = startedAt,
              baselineAssistantId = baseline,
            )
          dispatchScope.launch {
            yield()
            if (activeComputerTask?.id != taskId) return@launch
            val problem =
              submitComputerTask(
                expectedRoom = room,
                activeRoom = viewModel.chatSessionKey.value,
                ready = viewModel.gatewayConnectionDisplay.value.isConnected && viewModel.chatHealthOk.value && viewModel.pendingRunCount.value == 0,
              ) {
                viewModel.sendChatKeeping(task.prompt, emptyList(), taskId)
              }
            val current = activeComputerTask?.takeIf { it.id == taskId } ?: return@launch
            if (problem != null) {
              activeComputerTask = null
              chat.appendComputerResult(task.title, problem, "$taskId:delivery", ComputerResult.FAILED)
            } else {
              activeComputerTask = current.copy(accepted = true)
            }
          }
          true
        }
      },
    )
    onDispose { chat.setComputerBridge(availability = { DirectComputer.OFFLINE }, onDispatch = { false }) }
  }
  LaunchedEffect(connection.isConnected, chatSessionKey, activeComputerTask) {
    val task = activeComputerTask ?: return@LaunchedEffect
    if (task.sessionKey != chatSessionKey) {
      activeComputerTask = null
      chat.appendComputerResult(task.title, "已切换对话，请在原电脑对话查看结果。", "${task.id}:room", ComputerResult.FAILED)
    } else if (!connection.isConnected) {
      activeComputerTask = null
      chat.appendComputerResult(
        title = task.title,
        text = "电脑连接断开了，任务暂未拿到结果，等电脑重新连上后再试。",
        runKey = "${task.id}:offline",
        result = ComputerResult.OFFLINE,
      )
    }
  }
  LaunchedEffect(running, chatMessages, chatError, activeComputerTask, chatSessionKey) {
    val task = activeComputerTask ?: return@LaunchedEffect
    if (task.sessionKey != chatSessionKey || !connection.isConnected) return@LaunchedEffect
    if (running > 0) {
      if (!task.sawRunning) activeComputerTask = task.copy(sawRunning = true)
      return@LaunchedEffect
    }
    if (!task.accepted) return@LaunchedEffect
    val assistants = chatMessages.filter { it.role.equals("assistant", ignoreCase = true) && showsSomething(it) }
    val finished =
      if (task.baselineAssistantId != null) {
        val idx = assistants.indexOfLast { it.id == task.baselineAssistantId }
        if (idx >= 0) assistants.drop(idx + 1).lastOrNull() else null
      } else {
        assistants.lastOrNull()
      }
    val reply =
      finished
        ?.content
        ?.mapNotNull { it.text }
        ?.joinToString("\n")
        ?.trim()
        .orEmpty()
    if (finished != null && reply.isNotEmpty()) {
      activeComputerTask = null
      chat.appendComputerResult(task.title, reply, "${task.id}:${finished.id}", ComputerResult.forReply(reply))
      if (connection.isConnected) app.pinkiePlan.refresh(chatSessionKey)
    } else {
      // The terminal event can arrive before the transcript has refreshed.
      delay(if (task.sawRunning) 3_000L else 15_000L)
      if (activeComputerTask?.id != task.id || viewModel.pendingRunCount.value > 0) return@LaunchedEffect
      activeComputerTask = null
      val note = if (chatError.isNullOrBlank()) "暂未拿到回复，请查看原电脑对话。没有自动重发。" else "电脑执行未完成，请查看原电脑对话。"
      chat.appendComputerResult(task.title, note, "${task.id}:error", ComputerResult.FAILED)
    }
  }
  LaunchedEffect(tools, chatSessionKey, connection.isConnected, directMode) {
    if (!directMode) return@LaunchedEffect
    app.pinkiePlan.applyLiveToolCalls(tools, chatSessionKey)
    if (connection.isConnected && activeComputerTask != null && tools.none { it.name == "plan_update" }) {
      app.pinkiePlan.refresh(chatSessionKey)
    }
  }

  AskForReminders()
  LaunchedEffect(connection.isConnected, gateway, owner) {
    app.liveScreen.clear()
    if (!connection.isConnected) return@LaunchedEffect
    owner.lifecycle.currentStateFlow.whileHomeVisible { app.liveScreen.followState() }
  }
  LaunchedEffect(connection.isConnected) {
    while (connection.isConnected) {
      quietly { app.pinkieCards.refresh() }
      delay(CARD_POLL_MS)
    }
  }
  // Usage moves when work runs: ask again as soon as the computer goes idle, and now and then.
  LaunchedEffect(running == 0, owner) {
    var resumed = false
    owner.lifecycle.currentStateFlow.whileHomeVisible {
      // Starting work cannot yet change its usage. Returning to the screen may
      // reuse a recent result, but a newly finished run must read through.
      if (running > 0 && !resumed) delay(USAGE_POLL_MS)
      val passive = resumed
      resumed = true
      quietly { app.pinkie.refreshMembership(passive = passive) }
      while (true) {
        delay(USAGE_POLL_MS)
        quietly { app.pinkie.refreshMembership() }
      }
    }
  }

  val behind = rememberHazeState()
  val sheets = remember { Cover() }
  val foldDesk: (Boolean) -> Unit = { next ->
    if (tallEnough && cards.isEmpty() && approvals.isEmpty()) {
      // The keyboard only takes the room for the moment: put it away and open where it is.
      if (typing) focusManager.clearFocus()
      expandedSince = if (next) 0L else start
    } else {
      fullScreen = true
    }
  }
  val cover =
    when {
      fullScreen -> HomeCover.SCREEN
      else -> null
    }
  val uncover = {
    takeOnOpen = false
    fullScreen = false
    plans = null
  }
  val home: @Composable () -> Unit = {
    Box(modifier = Modifier.fillMaxSize()) {
      Box(
        modifier =
          Modifier
            .fillMaxSize()
            .deckGesture(sheet == null && cover == null && openCard == null && todosAt == null && live.control == null) { open ->
              menuFrom = null
              sheet = if (open) HomeSheet.MENU else null
            }.outOfFocus(sheets),
      ) {
        BackHandler(enabled = tab != HomeTab.CHAT) { tab = HomeTab.CHAT }
        if (directMode) {
          BackHandler(enabled = watching && canReturnToComputer(hasComputer, preferPhoneChat, summarize)) {
            preferPhoneChat = false
          }
          DirectChatPane(
            app = app,
            draft = phoneDraft,
            onTools = { sheet = HomeSheet.TOOLS },
            state = directState,
            timetable = table,
            behind = behind,
            notice = { member?.let { UsageNotice(it, behind) { from -> plans = from } } },
            cards = cards,
            answers = app.pinkieCards,
            approvals = approvals,
            activePlan =
              app.pinkiePlan.directPlan(
                activePlan,
                activeComputerTask?.id ?: directState.messages.lastOrNull()?.runKey,
                if (activeComputerTask == null) directState.messages.lastOrNull()?.timestampMs else null,
              ),
            computerConnected = connection.isConnected,
            activeTask = activeComputerTask,
            computerStatus = if (activeComputerTask != null) toolStatusLabel(tools, if (connection.isConnected && live.control != null) liveLabel(live) else null) else null,
            openedCard = openCard?.id,
            onOpenCard = { card, from ->
              cardFrom = from
              openCard = card
            },
            onResolveApproval = { id, decision -> viewModel.resolveExecApproval(id, decision) },
            onOpenScreen = { fullScreen = true },
            onStopComputerTask = {
              activeComputerTask?.let { task ->
                if (viewModel.chatSessionKey.value == task.sessionKey) viewModel.abortChat()
                activeComputerTask = null
                chat.appendComputerResult(title = task.title, text = "已向电脑请求停止任务。", runKey = "${task.id}:stopped", result = ComputerResult.STOPPED)
              }
            },
            onSchedule = { app.timetable.shown.value = true },
            onComputers = { onComputers() },
            schedule = { NextClass(table) { app.timetable.shown.value = true } },
          )
        } else {
          val roomKey by viewModel.chatSessionKey.collectAsState()
          RoomPage(
            room = roomKey.takeIf { here != null },
            canBack = tab == HomeTab.CHAT && sheet == null && openCard == null && todosAt == null && post == null && profileAt == null,
            onBack = { here?.back?.invoke() },
          ) {
            ChatPane(
              activeDesk = activeDesk,
              expanded = expanded,
              onFold = foldDesk,
              schedule = { NextClass(table) { app.timetable.shown.value = true } },
              viewModel = viewModel,
              cards = cards,
              answers = app.pinkieCards,
              behind = behind,
              onOpenCard = { card, from ->
                cardFrom = from
                openCard = card
              },
              openedCard = openCard?.id,
              // One line above the composer: the way to chat from the phone while the computer is away,
              // otherwise where the week stands.
              notice = {
                val routing by app.pinkieMemory.routing.collectAsState()
                if (offerDirectChat(connection.isConnected, routing)) {
                  Text(
                    "手机直连 ›",
                    style = MaterialTheme.typography.labelMedium,
                    color = LocalGlass.current.ink,
                    modifier =
                      Modifier
                        .onPage(HomeTab.CHAT)
                        .lift(CircleShape)
                        .background(sheetPaper(), CircleShape)
                        .clickable { preferPhoneChat = true }
                        .padding(horizontal = 14.dp, vertical = 8.dp),
                  )
                } else {
                  member?.let { UsageNotice(it, behind) { from -> plans = from } }
                }
              },
              ongoing = running > 0 || live.working != null,
              controlLabel = if (connection.isConnected && live.control != null) liveLabel(live) else null,
              onChats = { sheet = HomeSheet.SESSIONS },
              onSchedule = { app.timetable.shown.value = true },
            ) {
              Desk(
                live = app.liveScreen,
                connected = connection.isConnected,
                watching = watching && activeDesk,
                expanded = expanded,
                task = if (running > 0) toolStatusLabel(tools) else null,
                onSessions = { sheet = HomeSheet.SESSIONS },
                onFold = foldDesk,
                onOpen = { fullScreen = true },
                onTakeOver = {
                  takeOnOpen = true
                  fullScreen = true
                },
              )
            }
          }
        }
        // The other pages, side by side with the chat; the bar and the dock stay where they are.
        DeckPage(HomeTab.WORK) {
          val session by viewModel.chatSessionKey.collectAsState()
          val streaming by viewModel.chatStreamingAssistantText.collectAsState()
          Column(Modifier.fillMaxSize().padding(horizontal = Space.L, vertical = Space.M)) {
            Workbench(
              app = app,
              history = deskHistory,
              viewModel = viewModel,
              session = session,
              onConnect = onComputers,
              connected = connection.isConnected,
              foreground = lifecycle == Lifecycle.State.RESUMED,
              pending = running > 0,
              status = toolStatusLabel(tools),
              waiting = cards.size + approvals.size,
              waitingTitle = if (approvals.isNotEmpty()) "想运行这条命令" else cards.firstOrNull()?.title,
              pick = {
                tab = HomeTab.CHAT
                pick(it)
              },
              onReturn = { tab = HomeTab.CHAT },
              onTake = {
                takeOnOpen = true
                fullScreen = true
              },
              replying = !streaming.isNullOrBlank(),
            )
          }
        }
        DeckPage(HomeTab.MEMORY) {
          MemorySheet(app = app, behind = behind)
        }
        HomeBar(
          titleVisible = watching,
          pending = running > 0 || activeComputerTask != null,
          live = live,
          cards = cards,
          approval = approvals.isNotEmpty(),
          tool = tools.lastOrNull()?.name,
          action = memoryAction(tools.lastOrNull()),
          viewModel = viewModel,
          connected = connection.isConnected,
          directMode = directMode,
          directState = directState,
          hasComputerTask = activeComputerTask != null,
          behind = behind,
          onSessions = { sheet = HomeSheet.SESSIONS },
          onScreen = { fullScreen = true },
          onComputers = onComputers,
          onMenu = { from ->
            menuFrom = from
            sheet = HomeSheet.MENU
          },
          rooms = roomsEntry,
          room = here,
        )
        if (activeDesk && !expanded && watching) {
          BoxWithConstraints(
            modifier =
              Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding()
                .padding(top = 130.dp, bottom = 82.dp),
            contentAlignment = Alignment.TopEnd,
          ) {
            if (maxHeight >= 118.dp) {
              LiveMiniWindow(live = app.liveScreen, room = IntSize(constraints.maxWidth, constraints.maxHeight), onOpen = { fullScreen = true }, onClose = {
                hiddenSince = start
              })
            }
          }
        }
      }
      Presence(openCard) { card ->
        // A reminder carries no id: its title says which to-do it was.
        var about by remember(card.id) { mutableStateOf<String?>(null) }
        LaunchedEffect(card.id, connection.isConnected) {
          if (card.isNotice) quietlyAny { about = todoForNotice(card.title, todos.list().items) }
        }
        CompositionLocalProvider(LocalGrowFrom provides cardFrom) {
          CardSheet(
            cards = app.pinkieCards,
            card = card,
            behind = behind,
            onClose = { openCard = null },
            onTodos =
              about?.let { focus ->
                {
                  openCard = null
                  cardFrom?.let { todosAt = TodosAt(it, focus) }
                }
              },
          )
        }
      }
      if (sheet == HomeSheet.GUIDE) {
        Dialog(
          onDismissRequest = { sheet = null },
          properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
        ) { FirstLetter(returning = true) { sheet = null } }
      }
      Presence(sheet?.takeIf { it != HomeSheet.GUIDE }) { which ->
        when (which) {
          HomeSheet.SESSIONS ->
            SessionsSheet(
              app = app,
              viewModel = viewModel,
              directMode = directMode,
              connected = connection.isConnected,
              behind = behind,
              onUsePhone = {
                preferPhoneChat = true
                sheet = null
              },
              onUseComputer = {
                preferPhoneChat = false
                sheet = null
              },
              onComputers = onComputers,
              onClose = { sheet = null },
            )
          HomeSheet.MENU ->
            CompositionLocalProvider(LocalGrowFrom provides menuFrom) {
              val rooms = LocalRoomPanel.current?.takeIf { roomsEntry }
              MenuSheet(
                app = app,
                viewModel = viewModel,
                connected = connection.isConnected,
                behind = behind,
                onClose = { sheet = null },
                onProfile = {
                  sheet = null
                  profileAt = it
                },
                onMemory = {
                  sheet = null
                  tab = HomeTab.MEMORY
                },
                onGuide = { sheet = HomeSheet.GUIDE },
                onPlans = {
                  sheet = null
                  plans = it
                },
                onBriefing = {
                  sheet = null
                  post = it
                },
                onTodos = { from ->
                  sheet = null
                  todosAt = TodosAt(from, "")
                },
                onComputers = {
                  sheet = null
                  onComputers()
                },
                chats = rooms?.let { panel -> { RoomList(panel) } },
              )
            }
          HomeSheet.TOOLS -> NoticeSheet(app, table, phoneDraft.value, behind) { sheet = null }
          HomeSheet.GUIDE -> Unit
        }
      }
      Presence(profileAt) { from ->
        GrowingPage(from, { profileAt = null }) { pull ->
          ProfileSheet(app, viewModel, connection.isConnected, pull, onComputers) { profileAt = null }
        }
      }
      Presence(post) { from ->
        GrowingPage(from, { post = null }) { pull ->
          BriefingScreen(app, postbox, connection.isConnected, pull, onComputers) { post = null }
        }
      }
      Presence(plans) { from ->
        GrowingPage(from, { plans = null }) { pull -> PlansScreen(member, app.pinkie, pull) { plans = null } }
      }
      Presence(todosAt) { open ->
        GrowingPage(open.from, onClose = { todosAt = null }) { pull ->
          TodoScreen(todos, todoItems, open.focus, onClose = { todosAt = null }, pull = pull)
        }
      }
    }
  }
  CompositionLocalProvider(LocalDeck provides deck, LocalCover provides sheets) {
    val beside: @Composable () -> Unit = {
      RoomShell(
        app = app,
        viewModel = viewModel,
        connected = connection.isConnected,
        directMode = directMode,
        open = sheet == HomeSheet.MENU && roomsEntry,
        onOpenChange = { open -> if (!open) sheet = null },
        onWent = { tab = HomeTab.CHAT },
        page = home,
      )
    }
    PageStack(page = cover, onBack = uncover, under = beside) { shown ->
      when (shown) {
        HomeCover.SCREEN -> LiveFullScreen(live = app.liveScreen, takeOnOpen = takeOnOpen, onClose = uncover)
      }
    }
  }
}

// Online is not permission to start streaming. Manual viewing uses the top-right button.
internal fun PinkieLiveState.showWorkWindow(
  connected: Boolean,
  hiddenSince: Long,
): Boolean {
  val operation = working ?: return false
  return connected && available && control == null && operation.since.coerceAtLeast(1) != hiddenSince
}

/** For what only adds a button: an old computer, or a reply that cannot be read, just leaves it out. */
private suspend fun quietlyAny(block: suspend () -> Unit) {
  try {
    block()
  } catch (e: CancellationException) {
    throw e
  } catch (_: Exception) {
  }
}

internal suspend fun quietly(block: suspend () -> Unit) {
  try {
    block()
  } catch (e: CancellationException) {
    throw e
  } catch (e: PinkieException) {
    // Shown elsewhere or retried by the caller.
    runCatching { Log.d("PinkieHome", "quietly ignored PinkieException: ${e.message}") }
  } catch (_: IllegalStateException) {
    // Not connected right now.
  } catch (e: Exception) {
    runCatching { Log.w("PinkieHome", "quietly ignored ${e.javaClass.simpleName}: ${e.message}") }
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
  titleVisible: Boolean,
  pending: Boolean,
  live: PinkieLiveState,
  cards: List<PinkieCard>,
  approval: Boolean,
  tool: String?,
  action: String?,
  viewModel: MainViewModel,
  connected: Boolean,
  directMode: Boolean,
  directState: DirectChatState,
  hasComputerTask: Boolean,
  behind: HazeState,
  onSessions: () -> Unit,
  onScreen: () -> Unit,
  onComputers: () -> Unit,
  onMenu: (GrowFrom) -> Unit,
  /** The corner opens the side chats as well as the menu. */
  rooms: Boolean,
  room: RoomHere?,
) {
  var menuAt by remember { mutableStateOf(Rect.Zero) }
  val sessionKey by viewModel.chatSessionKey.collectAsState()
  val sessions by viewModel.chatSessions.collectAsState()
  val mainKey by viewModel.mainSessionKey.collectAsState()
  val streaming by viewModel.chatStreamingAssistantText.collectAsState()
  val barCue = if (directMode) "direct-phone" else sessionKey
  val barScope = if (directMode) "手机对话" else chatScope(sessionKey)
  val barSemantic = if (connected) "电脑在线" else "手机对话"
  val clickLabel =
    if (directMode) {
      "Pinkie 对话 · 手机对话"
    } else {
      "Pinkie 对话列表 · " + chatScope(sessionKey) + " · " + sessionTitle(sessionKey, mainKey, sessions)
    }
  val state =
    if (directMode) {
      if (directState.sending) {
        signature(
          pending = true,
          operating = false,
          controlled = false,
          connected = true,
          replying = !directState.streamingText.isNullOrBlank(),
        )
      } else if (connected && (hasComputerTask || pending || approval || cards.isNotEmpty())) {
        signature(
          pending = hasComputerTask || pending,
          operating = live.working != null,
          controlled = live.control != null,
          connected = true,
          waiting = approval || cards.isNotEmpty(),
          tool = tool,
          action = action,
          replying = false,
        )
      } else {
        Signature.Name
      }
    } else {
      signature(
        pending = pending,
        operating = live.working?.session == sessionKey,
        controlled = live.control != null,
        connected = connected,
        waiting = approval || cards.any { !it.isNotice && (it.session.isBlank() || it.session == sessionKey) },
        tool = tool,
        action = action,
        replying = !streaming.isNullOrBlank(),
      )
    }
  val activeTool = if (directMode) tool.takeIf { hasComputerTask || pending } else tool
  Row(
    modifier =
      Modifier
        .fillMaxWidth()
        .statusBarsPadding()
        .padding(horizontal = 14.dp, vertical = 8.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.SpaceBetween,
  ) {
    Box(Modifier.onGloballyPositioned { menuAt = it.boundsInWindow() }) {
      RoundButton(PocketGlyph.Menu, if (rooms) "子聊天" else "菜单", behind) { onMenu(GrowFrom(menuAt, menuAt.height / 2f)) }
    }
    val pill = remember { MutableInteractionSource() }
    AnimatedContent(
      targetState = LocalDeck.current?.selected ?: HomeTab.CHAT,
      transitionSpec = { fadeIn(Motion.fade()) togetherWith fadeOut(Motion.fade()) },
      contentAlignment = Alignment.Center,
      modifier = Modifier.weight(1f, fill = false),
      label = "title",
    ) { shownTab ->
      if (shownTab != HomeTab.CHAT) {
        Box(Modifier.height(64.dp).padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
          PageTitle(if (shownTab == HomeTab.MEMORY) "记忆" else shownTab.title, if (shownTab == HomeTab.MEMORY) "Memory" else "Desk")
        }
      } else if (!directMode && room != null) {
        val liveCaption = state.caption(barScope, activeTool).takeIf { state.busy }
        RoomTitle(room.name, room.state, busy = state.busy, liveState = liveCaption, onBack = room.back)
      } else {
        Column(
          modifier =
            Modifier
              .launchLetter()
              .jelly(pill, down = 0.96f)
              .clickable(interactionSource = pill, indication = LocalIndication.current, onClickLabel = clickLabel, onClick = onSessions)
              .clearAndSetSemantics { contentDescription = barSemantic }
              .height(64.dp)
              .padding(horizontal = 12.dp),
          horizontalAlignment = Alignment.CenterHorizontally,
          verticalArrangement = Arrangement.Center,
        ) {
          var ending by remember(barCue, connected, directMode) { mutableStateOf<Signature?>(null) }
          LaunchedEffect(sessionKey, connected, directMode) {
            if (connected && !directMode) {
              viewModel.chatRunEndings.collect { event ->
                if (event.session == sessionKey) ending = signatureEnding(event.state)
              }
            }
          }
          var seenDirectEnding by remember(barCue) { mutableStateOf(directState.lastEnding?.seq ?: 0L) }
          LaunchedEffect(directMode, directState.lastEnding?.seq) {
            val event = directState.lastEnding
            if (directMode && event != null && event.seq != seenDirectEnding) {
              seenDirectEnding = event.seq
              ending = signatureEnding(event.state)
            }
          }
          LaunchedEffect(barCue, state, ending) {
            val result = ending ?: return@LaunchedEffect
            // The owned terminal event and the pending-count update can arrive one frame apart.
            if (state == Signature.Name) delay(result.endingMs) else delay(100)
            ending = null
          }
          androidx.compose.runtime.key(barCue) {
            RibbonTitle(
              cue = barCue,
              visible = titleVisible,
              state = if (state == Signature.Name) ending ?: state else state,
              scope = barScope,
              tool = activeTool,
            )
          }
        }
      }
    }
    Box {
      RoundButton(
        PocketGlyph.DesktopWindows,
        if (connected) "看电脑" else "连电脑",
        behind,
        enabled = true,
        onClick = if (connected) onScreen else onComputers,
      )
      if (connected) {
        Box(
          modifier =
            Modifier
              .align(Alignment.TopEnd)
              .offset(x = (-2).dp, y = 2.dp)
              .size(9.dp)
              .clip(CircleShape)
              .background(LocalGlass.current.ok)
              .border(1.5.dp, sheetPaper(), CircleShape),
        )
      }
    }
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
    key == phoneMain(mainKey) -> "手机主对话"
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
    .filter { it.archived != true && !internal.containsMatchIn(it.key) && (it.key == mainKey || it.key == phoneMain(mainKey).substringBeforeLast(":") + ":main" || isSelectableChatSession(it.key, mainKey)) }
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
): Boolean = key != mainKey && !key.endsWith(":pinkie-phone") && key != "main" && key != "global" && !key.endsWith(":main")

@Composable
private fun SessionsSheet(
  app: NodeApp,
  viewModel: MainViewModel,
  directMode: Boolean,
  connected: Boolean,
  behind: HazeState,
  onUsePhone: () -> Unit,
  onUseComputer: () -> Unit,
  onComputers: () -> Unit,
  onClose: () -> Unit,
) {
  if (directMode) {
    val directState by app.directChat.state.collectAsState()
    GlassSheet(behind = behind, onClose = onClose, title = "对话") {
      Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SheetRow("手机对话 · 随时可用", selected = true) { onClose() }
        Text(
          if (connected) "电脑已在线：日常聊天由手机快速回复，电脑任务会自动派给电脑执行。" else "日常聊天直接在手机进行，后台自动检测电脑连接状态。",
          style = MaterialTheme.typography.bodySmall,
          color = LocalGlass.current.inkSoft,
          modifier = Modifier.padding(horizontal = 4.dp),
        )
        if (connected) {
          QuietPill(text = "查看电脑对话记录", modifier = Modifier.fillMaxWidth(), onClick = onUseComputer)
        }
        MainPill(text = "开始新手机对话", enabled = !directState.sending, modifier = Modifier.fillMaxWidth()) {
          app.directChat.reset()
          onClose()
        }
        QuietPill(text = if (connected) "管理电脑连接" else "连接电脑", modifier = Modifier.fillMaxWidth()) {
          onClose()
          onComputers()
        }
      }
    }
    return
  }
  val sessions by viewModel.chatSessions.collectAsState()
  val mainKey by viewModel.mainSessionKey.collectAsState()
  val current by viewModel.chatSessionKey.collectAsState()
  val running by viewModel.pendingRunCount.collectAsState()
  // What was known when the sheet opened; a refresh shows next time, so rows never move under a finger.
  var known by remember { mutableStateOf(sessions) }
  var found by remember { mutableStateOf(emptyList<ChatSessionEntry>()) }
  var query by rememberSaveable { mutableStateOf("") }
  var searching by remember { mutableStateOf(false) }
  var editing by remember { mutableStateOf<ChatSessionEntry?>(null) }
  LaunchedEffect(Unit) { viewModel.refreshChatSessions(limit = 100) }
  LaunchedEffect(query) {
    if (query.isBlank()) {
      searching = false
      return@LaunchedEffect
    }
    found = emptyList()
    searching = true
    try {
      delay(SEARCH_PAUSE_MS)
      quietly { found = viewModel.fetchChatSessionList(search = query.trim(), archived = false) }
    } finally {
      searching = false
    }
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
            if (viewModel.chatSessionKey.value == chosen.key) viewModel.switchChatSession(phoneMain(mainKey))
            change { rows -> rows.filterNot { it.key == chosen.key } }
          }
        },
      )
    } else {
      val all = known.ifEmpty { sessions }
      val phone = phoneMain(mainKey)
      val desktop = phone.substringBeforeLast(":") + ":main"
      val rows = searchSessions(all, found, query, mainKey).filterNot { it.key == phone || it.key == desktop }
      val showPhone = "手机主对话 · 手机记忆".contains(query.trim())
      val showDesktop = "电脑主对话 · 电脑记忆".contains(query.trim()) || sessionTitle(desktop, mainKey, all).contains(query.trim(), ignoreCase = true)
      SheetRow("返回手机对话", selected = false, onClick = onUsePhone)
      GlassField(value = query, onValueChange = { query = it }, label = "搜索", modifier = Modifier.padding(top = 10.dp, bottom = 10.dp))
      if (searching) {
        Text("正在搜索对话…", style = MaterialTheme.typography.labelMedium, color = LocalGlass.current.inkSoft, modifier = Modifier.padding(start = 6.dp, bottom = 8.dp))
      }
      LazyColumn(
        // While searching the height stays, so the field does not jump with every letter.
        modifier = Modifier.weight(1f, fill = false).fillMaxWidth().then(if (query.isBlank()) Modifier.heightIn(max = 420.dp) else Modifier.height(420.dp)),
        verticalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        if (showPhone) item { SheetRow("手机主对话 · 手机记忆", current == phone) { open(viewModel, phone, onClose) } }
        if (showDesktop) item { SheetRow("电脑主对话 · 电脑记忆", current == desktop) { open(viewModel, desktop, onClose) } }
        items(rows, key = { it.key }) { row -> SheetRow(chatScope(row.key) + " · " + rowTitle(row, mainKey), row.key == current, onLongClick = { editing = row }) { open(viewModel, row.key, onClose) } }
        if (rows.isEmpty() && !showPhone && !showDesktop && !searching) item { Text("没有找到", color = LocalGlass.current.inkSoft, modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp)) }
      }
      MainPill(text = "新对话", enabled = running == 0, modifier = Modifier.fillMaxWidth().padding(top = 14.dp)) {
        viewModel.switchChatSession("$phone-" + java.util.UUID.randomUUID())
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

/**
 * The panel at the top left. With [chats] it holds the conversations, and the account bar at its foot
 * opens the menu out of itself; without them it is the menu.
 */
@Composable
private fun MenuSheet(
  app: NodeApp,
  viewModel: MainViewModel,
  connected: Boolean,
  behind: HazeState,
  onClose: () -> Unit,
  onProfile: (GrowFrom) -> Unit,
  onMemory: () -> Unit,
  onPlans: (GrowFrom) -> Unit,
  onGuide: () -> Unit,
  onBriefing: (GrowFrom) -> Unit,
  onTodos: (GrowFrom) -> Unit,
  onComputers: () -> Unit,
  chats: (@Composable () -> Unit)? = null,
) {
  val opener = LocalGrowFrom.current
  val from = remember { opener }
  var menu by remember { mutableStateOf<GrowFrom?>(null) }
  val body: @Composable () -> Unit = {
    AccountMenu(app, viewModel, connected, onClose, onProfile, onMemory, onPlans, onGuide, onBriefing, onTodos, onComputers)
  }
  GlassDrawer(behind = behind, from = from, onClose = onClose, title = "", ground = if (chats == null) Modifier else Modifier.letterGround()) {
    if (chats == null) {
      Column(Modifier.imePadding().navigationBarsPadding().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Space.L)) { body() }
    } else {
      // Naming, renaming and searching bring the keyboard up: the list and the account bar stay above it.
      Column(Modifier.weight(1f).imePadding()) {
        val scroll = rememberScrollState()
        Box(Modifier.weight(1f)) {
          Column(Modifier.fillMaxSize().verticalScroll(scroll)) { chats() }
          if (scroll.canScrollForward) LetterFoot(Modifier.align(Alignment.BottomCenter))
        }
        Box(Modifier.navigationBarsPadding()) { AccountBar(app) { menu = it } }
      }
    }
  }
  Presence(menu) { over ->
    CompositionLocalProvider(LocalGrowFrom provides over) {
      GlassSheet(behind = behind, onClose = { menu = null }, title = "账号") {
        Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding(), verticalArrangement = Arrangement.spacedBy(Space.L)) { body() }
      }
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
    if (on != null) PinkieSwitch(checked = on, saving = saving)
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
