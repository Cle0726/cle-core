package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.PinkieMembership
import ai.openclaw.app.pinkie.todoWhen
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter

// The server checks the active subscription too. Never put a device key in the launch URL.
internal fun cloudWorkspaceUrl(plan: String?): String? = if (plan == "dev" || plan == "max") "https://api.cle0726.cv/cloud/" else null

private val CLOCK = DateTimeFormatter.ofPattern("HH:mm")

/** What one of the four stamps says: a quiet line, and the thing itself. */
private data class Note(
  val small: String,
  val words: String,
)

/**
 * The account and everything the menu holds, as one letter: who, how much of the week is used, four
 * stamps for the pages, then the paper, the two switches, the picture and the way out.
 */
@Composable
internal fun AccountMenu(
  app: NodeApp,
  viewModel: MainViewModel,
  connected: Boolean,
  onClose: () -> Unit,
  onProfile: (GrowFrom) -> Unit,
  onMemory: () -> Unit,
  onPlans: (GrowFrom) -> Unit,
  onGuide: () -> Unit,
  onBriefing: (GrowFrom) -> Unit,
  onTodos: (GrowFrom) -> Unit,
  onComputers: () -> Unit,
) {
  val session by app.pinkie.session.collectAsState()
  val member by app.pinkie.membership.collectAsState()
  val uninvited by app.pinkie.uninvited.collectAsState()
  val trust by app.pinkieCards.fullTrust.collectAsState()
  val briefing by app.pinkieCards.briefing.collectAsState()
  val profile by app.pinkieMemory.profile.collectAsState()
  val phone = app.phoneData
  val memories by phone.memories.records.collectAsState()
  val table by app.timetable.state.collectAsState()
  val active by viewModel.activeGatewayStableId.collectAsState()
  val computer by viewModel.serverName.collectAsState()
  val action = rememberAction()
  var reading by remember(active, connected) { mutableStateOf(connected) }
  val todoItems by phone.todos.items.collectAsState()
  val next = todoItems.firstOrNull { !it.done }

  LaunchedEffect(active, connected) {
    app.pinkieCards.invalidateTrust()
    if (connected) quietly { app.pinkieCards.refreshTrust() }
    reading = false
  }
  LaunchedEffect(active, connected, session?.deviceId) {
    if (session == null) return@LaunchedEffect
    quietly {
      app.pinkieMemory.syncCloudProfile(
        connected = connected,
        fetchCloud = { app.pinkie.profile() },
        saveCloud = { app.pinkie.saveProfile(it) },
      )
    }
  }
  LaunchedEffect(Unit) { quietly { app.pinkieCards.refreshBriefing() } }
  LaunchedEffect(Unit) { quietly { app.pinkie.refreshMembership(passive = true) } }

  val colors = LocalGlass.current
  val host = computer?.takeIf { it.isNotBlank() } ?: "当前电脑"
  val username = profile?.displayName?.takeIf { it.isNotBlank() } ?: session?.username.orEmpty()

  Who(
    name = username.ifBlank { "我的账号" },
    avatar = profile?.avatar.orEmpty(),
    accent = profile?.accent ?: "rose",
    line = listOfNotNull(member?.name?.takeIf { it.isNotBlank() }, if (connected) host else "电脑未连接").joinToString(" · "),
    onClick = onProfile,
  )
  if (member != null) {
    member?.let { Usage(it, onPlans) }
  } else {
    Text("会员 ›", Modifier.fillMaxWidth().letterEntry(onPlans).padding(Space.M), color = colors.primary)
  }
  val cloudUrl = cloudWorkspaceUrl(member?.plan)
  if (cloudUrl != null) {
    val browser = LocalUriHandler.current
    Text(
      "云端对话  ·  电脑离线也能继续  ›",
      Modifier.fillMaxWidth().clickable(role = Role.Button) { browser.openUri(cloudUrl) }.padding(Space.M),
      fontFamily = songti,
      color = colors.primary,
    )
  }
  uninvited?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = colors.ink) }

  val todoNote =
    when {
      next == null -> Note("没有要做的", "记一件 ›")
      else -> Note(listOf("下一件", todoWhen(next.due, next.timed, System.currentTimeMillis())).filter { it.isNotEmpty() }.joinToString(" · "), next.title)
    }
  val lesson = remember(table) { table.upcoming(LocalDateTime.now()) }
  val classNote =
    when {
      table.courses.isEmpty() -> Note("还没有课表", "导入 ›")
      lesson == null -> Note("这周没课了", "看课表 ›")
      else -> Note(listOfNotNull("下一节", lesson.start?.format(CLOCK)).joinToString(" · "), lesson.course.name)
    }
  val memoryNote = Note("记着", "${memories.size} 件事")
  val deskNote = if (connected) Note("已连接", host) else Note("还没连上", "去连接 ›")

  Column(verticalArrangement = Arrangement.spacedBy(Space.S)) {
    Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(Space.S)) {
      Ticket("待办", PocketGlyph.FactCheck, todoNote, Modifier.weight(1f).fillMaxHeight(), onTodos)
      Ticket("课表", PocketGlyph.CalendarMonth, classNote, Modifier.weight(1f).fillMaxHeight()) {
        onClose()
        app.timetable.shown.value = true
      }
    }
    Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(Space.S)) {
      Ticket("记忆", PocketGlyph.MenuBook, memoryNote, Modifier.weight(1f).fillMaxHeight()) { onMemory() }
      Ticket("电脑", PocketGlyph.DesktopWindows, deskNote, Modifier.weight(1f).fillMaxHeight()) { onComputers() }
    }
  }

  Column {
    SkinRow()
    StitchLine()
    var saving by remember { mutableStateOf("") }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
      Text("每日早晚报 ›", Modifier.weight(1f).letterEntry(onBriefing).padding(Space.L), fontFamily = songti, color = colors.ink)
      briefing?.let { on ->
        Box(
          Modifier
            .clickable(enabled = !action.busy, role = Role.Switch) {
              saving = "briefing"
              action.run { app.pinkieCards.setBriefing(!on) }
            }.padding(start = Space.S, top = Space.S, end = Space.L, bottom = Space.S),
        ) { PinkieSwitch(on, action.busy && saving == "briefing") }
      }
    }
    StitchLine()
    val known = trust.takeIf { connected && !reading }
    if (known != null) {
      SwitchRow("完全访问", on = known, enabled = !action.busy, saving = action.busy && saving == "trust") { wanted ->
        saving = "trust"
        action.run { app.pinkieCards.setFullTrust(wanted) }
      }
    } else {
      val retry = connected && !reading && !action.busy
      Row(
        Modifier
          .fillMaxWidth()
          .clickable(enabled = retry) {
            saving = "trust"
            action.run { app.pinkieCards.refreshTrust() }
          }.padding(Space.L),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Text("完全访问", Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, color = colors.ink)
        Text(
          when {
            !connected -> "未连接"
            retry -> "重试 ›"
            else -> "读取中…"
          },
          color = if (retry) colors.primary else colors.inkSoft,
          style = MaterialTheme.typography.bodySmall,
        )
      }
    }
    StitchLine()
    PhotoRow()
    StitchLine()
    UpdateRow()
    StitchLine()
    var leaving by remember { mutableStateOf(false) }
    // The question opens under the fold of a sheet that scrolls: bring its two keys into sight.
    val asked = remember { BringIntoViewRequester() }
    LaunchedEffect(leaving) {
      if (!leaving) return@LaunchedEffect
      withFrameNanos { }
      asked.bringIntoView()
    }
    if (leaving) {
      // The room below is part of what is brought into sight: the keys' lower lip is drawn past their bounds.
      Column(Modifier.padding(top = Space.M).bringIntoViewRequester(asked).padding(bottom = Space.S), verticalArrangement = Arrangement.spacedBy(Space.M)) {
        Text("退出后要重新登录，确定吗？", style = MaterialTheme.typography.bodyMedium, color = colors.ink)
        Row(horizontalArrangement = Arrangement.spacedBy(Space.M)) {
          QuietPill(text = "取消", enabled = !action.busy, modifier = Modifier.weight(1f)) { leaving = false }
          MainPill(text = "确认退出", busy = action.busy, modifier = Modifier.weight(1f)) { action.run { app.pinkie.signOut() } }
        }
      }
    } else {
      Row(Modifier.fillMaxWidth()) {
        Foot("使用引导", colors.inkSoft, onGuide)
        Box(Modifier.weight(1f))
        Foot("退出登录", MaterialTheme.colorScheme.primary) { leaving = true }
      }
    }
    Problem(action.problem)
  }
}

@Composable
private fun Foot(
  words: String,
  color: Color,
  onClick: () -> Unit,
) {
  Box(Modifier.heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onClick).padding(horizontal = Space.L), contentAlignment = Alignment.Center) {
    Text(words, fontFamily = songti, style = MaterialTheme.typography.labelLarge, color = color)
  }
}

@Composable
private fun Who(
  name: String,
  avatar: String,
  accent: String,
  line: String,
  onClick: (GrowFrom) -> Unit,
) {
  val colors = LocalGlass.current
  Row(
    Modifier.fillMaxWidth().letterEntry(onClick),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Space.M),
  ) {
    ProfileCrest(profileMonogram(name), avatar, 58.dp, accent = accent)
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Space.XS)) {
      Text(name, fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 20.sp, color = colors.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
      Text(line, style = MaterialTheme.typography.bodySmall, color = colors.inkSoft, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
    Text("资料 ›", fontFamily = songti, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
  }
}

/** The week's usage; the way to a bigger tier stands beside it and does not shout. */
@Composable
private fun Usage(
  member: PinkieMembership,
  onUpgrade: (GrowFrom) -> Unit,
) {
  val colors = LocalGlass.current
  val wine = MaterialTheme.colorScheme.primary
  val out = member.usedPercent >= 100
  val dates =
    listOfNotNull(
      member.resetsAt?.let { "${shortDate(it)}重置" },
      member.expiresAt?.let { "${shortDate(it)}到期" },
    ).joinToString(" · ")
  Column {
    Row(verticalAlignment = Alignment.CenterVertically) {
      Column(Modifier.weight(1f)) {
        Text(if (out) "本周用量已用完" else "本周用量", fontFamily = songti, style = MaterialTheme.typography.labelLarge, color = colors.inkSoft)
        Text(
          "${member.usedPercent}%",
          fontFamily = cormorant,
          fontStyle = FontStyle.Italic,
          fontWeight = FontWeight.Medium,
          fontSize = 46.sp,
          color = if (out) MaterialTheme.colorScheme.error else wine,
        )
      }
      Box(
        Modifier
          .heightIn(min = 40.dp)
          .border(1.dp, wine.copy(alpha = 0.6f), CircleShape)
          .letterEntry(onUpgrade)
          .padding(horizontal = 20.dp),
        contentAlignment = Alignment.Center,
      ) { Text("升级", fontFamily = songti, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelLarge, color = wine) }
    }
    RibbonProgress(member.usedPercent)
    if (dates.isNotEmpty()) Text(dates, style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
  }
}

/** One of the four stamps. What it opens grows out of it. */
@Composable
private fun Ticket(
  title: String,
  icon: ImageVector,
  note: Note,
  modifier: Modifier,
  onOpen: (GrowFrom) -> Unit,
) {
  val colors = LocalGlass.current
  val press = remember { MutableInteractionSource() }
  val corner = with(LocalDensity.current) { Radii.PAPER.toPx() }
  var place by remember { mutableStateOf(Rect.Zero) }
  Column(
    modifier
      .onGloballyPositioned { place = it.boundsInWindow() }
      .jelly(press, down = 0.96f)
      .stamp(sheetPaper())
      .clickable(press, null, role = Role.Button) { onOpen(GrowFrom(place, corner)) }
      .padding(horizontal = Space.M, vertical = Space.M),
    verticalArrangement = Arrangement.spacedBy(Space.XS),
  ) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      Text(title, Modifier.weight(1f), fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 17.sp, color = colors.ink, maxLines = 1)
      Icon(icon, null, Modifier.size(22.dp), tint = stationeryGold())
    }
    Text(note.small, style = MaterialTheme.typography.bodySmall, color = colors.inkSoft, maxLines = 1, overflow = TextOverflow.Ellipsis)
    Text(note.words, fontFamily = songti, style = MaterialTheme.typography.bodyMedium, color = colors.ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
  }
}

/** The bar at the foot of the panel: who is signed in; the menu grows out of it. */
@Composable
internal fun AccountBar(
  app: NodeApp,
  onOpen: (GrowFrom) -> Unit,
) {
  val session by app.pinkie.session.collectAsState()
  val member by app.pinkie.membership.collectAsState()
  val profile by app.pinkieMemory.profile.collectAsState()
  val colors = LocalGlass.current
  val press = remember { MutableInteractionSource() }
  val corner = with(LocalDensity.current) { Radii.CELL.toPx() }
  var place by remember { mutableStateOf(Rect.Zero) }
  LaunchedEffect(Unit) { quietly { app.pinkie.refreshMembership(passive = true) } }
  LaunchedEffect(session?.deviceId) {
    if (session != null && profile == null) {
      quietly {
        app.pinkieMemory.syncCloudProfile(
          connected = false,
          fetchCloud = { app.pinkie.profile() },
          saveCloud = { app.pinkie.saveProfile(it) },
        )
      }
    }
  }
  val name = profile?.displayName?.takeIf { it.isNotBlank() } ?: session?.username.orEmpty()
  Row(
    Modifier
      .fillMaxWidth()
      .onGloballyPositioned { place = it.boundsInWindow() }
      .jelly(press, down = 0.975f)
      .lift(Radii.cell, Lift.Resting)
      .background(sheetPaper(), Radii.cell)
      .clickable(press, null, onClickLabel = "打开菜单", role = Role.Button) { onOpen(GrowFrom(place, corner)) }
      .padding(horizontal = Space.M, vertical = Space.M),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Space.M),
  ) {
    ProfileCrest(profileMonogram(name), profile?.avatar.orEmpty(), 40.dp, accent = profile?.accent ?: "rose")
    Column(Modifier.weight(1f)) {
      Text(name.ifBlank { "我的账号" }, fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 16.sp, color = colors.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
      member?.let {
        val line = listOf(it.name, usageText(it.usedPercent)).filter { part -> part.isNotBlank() }.joinToString(" · ")
        Text(line, style = MaterialTheme.typography.bodySmall, color = colors.inkSoft, maxLines = 1, overflow = TextOverflow.Ellipsis)
      }
    }
    Icon(PocketGlyph.KeyboardArrowUp, null, Modifier.size(18.dp), tint = colors.inkSoft)
  }
}
