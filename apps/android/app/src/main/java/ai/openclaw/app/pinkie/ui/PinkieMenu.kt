package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.MemoryLoadState
import ai.openclaw.app.pinkie.PinkieMembership
import ai.openclaw.app.pinkie.PinkieTodos
import ai.openclaw.app.pinkie.Todo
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter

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
  onProfile: () -> Unit,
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
  val memories by app.pinkieMemory.records.collectAsState()
  val memoryState by app.pinkieMemory.state.collectAsState()
  val table by app.timetable.state.collectAsState()
  val active by viewModel.activeGatewayStableId.collectAsState()
  val computer by viewModel.serverName.collectAsState()
  val action = rememberAction()
  var reading by remember(active, connected) { mutableStateOf(connected) }
  var next by remember(active) { mutableStateOf<Todo?>(null) }
  var readTodos by remember(active) { mutableStateOf(false) }

  LaunchedEffect(active, connected) {
    app.pinkieCards.invalidateTrust()
    if (connected) quietly { app.pinkieCards.refreshTrust() }
    reading = false
  }
  LaunchedEffect(active, connected, session?.deviceId) {
    if (!connected) return@LaunchedEffect
    quietly { app.pinkieMemory.syncProfile() }
    quietly { app.pinkieMemory.refresh() }
  }
  LaunchedEffect(active, connected) {
    if (!connected) return@LaunchedEffect
    quietly {
      val todos = PinkieTodos { method, params, timeout -> app.ensureRuntime().operatorRequest(method, params, timeout) }
      next = todos.list().items.firstOrNull()
      readTodos = true
    }
  }
  LaunchedEffect(Unit) { quietly { app.pinkieCards.refreshBriefing() } }
  LaunchedEffect(Unit) { quietly { app.pinkie.refreshMembership() } }

  val colors = LocalGlass.current
  val host = computer?.takeIf { it.isNotBlank() } ?: "当前电脑"
  val username = profile?.displayName?.takeIf { connected && it.isNotBlank() } ?: session?.username.orEmpty()

  Who(
    name = username.ifBlank { "我的账号" },
    avatar = profile?.avatar?.takeIf { connected }.orEmpty(),
    line = listOfNotNull(member?.name?.takeIf { it.isNotBlank() }, if (connected) host else "电脑未连接").joinToString(" · "),
    onClick = onProfile,
  )
  if (member != null) {
    member?.let { Usage(it, onPlans) }
  } else {
    Text("会员 ›", Modifier.fillMaxWidth().letterEntry(onPlans).padding(Space.M), color = colors.primary)
  }
  uninvited?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = colors.ink) }

  val todoNote =
    when {
      !connected -> Note("电脑未连接", "连上后可看")
      !readTodos -> Note("读取中", "…")
      next == null -> Note("没有要做的", "记一件 ›")
      else -> Note(listOf("下一件", next?.whenText.orEmpty()).filter { it.isNotEmpty() }.joinToString(" · "), next?.title.orEmpty())
    }
  val lesson = remember(table) { table.upcoming(LocalDateTime.now()) }
  val classNote =
    when {
      table.courses.isEmpty() -> Note("还没有课表", "导入 ›")
      lesson == null -> Note("这周没课了", "看课表 ›")
      else -> Note(listOfNotNull("下一节", lesson.start?.format(CLOCK)).joinToString(" · "), lesson.course.name)
    }
  val memoryNote =
    when {
      !connected -> Note("电脑未连接", "连上后可看")
      memoryState == MemoryLoadState.UNSUPPORTED -> Note("电脑端版本旧", "待升级")
      memoryState == MemoryLoadState.READY -> Note("记着", if (memories.size >= 200) "200+ 件事" else "${memories.size} 件事")
      else -> Note("读取中", "…")
    }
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
            }.padding(Space.S),
        ) { PinkieSwitch(on, action.busy && saving == "briefing") }
      }
    }
    StitchLine()
    val known = trust.takeIf { connected && !reading }
    SwitchRow("完全访问", on = known, enabled = !action.busy, saving = action.busy && saving == "trust") { wanted ->
      saving = "trust"
      action.run { app.pinkieCards.setFullTrust(wanted) }
    }
    val hint =
      when {
        !connected -> "连上电脑后可开"
        reading || (known == null && action.busy) -> "读取中…"
        known == null -> "没读到 · 点此重试"
        known -> "$host · 发送和删除也不再确认"
        else -> "$host · 开启后发送、删除不再逐次确认"
      }
    Text(
      hint,
      color = colors.inkSoft,
      style = MaterialTheme.typography.bodySmall,
      modifier =
        Modifier
          .fillMaxWidth()
          .clickable(enabled = connected && !reading && known == null && !action.busy) {
            saving = "trust"
            action.run { app.pinkieCards.refreshTrust() }
          }.padding(start = Space.L, end = Space.L, bottom = Space.M),
    )
    StitchLine()
    PhotoRow()
    StitchLine()
    var leaving by remember { mutableStateOf(false) }
    if (leaving) {
      Column(Modifier.padding(top = Space.M), verticalArrangement = Arrangement.spacedBy(Space.M)) {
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
  line: String,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  val press = remember { MutableInteractionSource() }
  Row(
    Modifier
      .fillMaxWidth()
      .jelly(press, down = 0.975f)
      .clickable(press, null, onClickLabel = "用户信息", role = Role.Button, onClick = onClick),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(Space.M),
  ) {
    ProfileCrest(profileMonogram(name), avatar, 58.dp)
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
  LaunchedEffect(Unit) { quietly { app.pinkie.refreshMembership() } }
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
    ProfileCrest(profileMonogram(name), profile?.avatar.orEmpty(), 40.dp)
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
