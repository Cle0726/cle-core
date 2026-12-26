package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.MemoryLoadState
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.chrisbanes.haze.HazeState

/** First letter or Han character used in the Folio typographic crest; never uses a cartoon avatar. */
internal fun profileMonogram(username: String?): String {
  val clean = username.orEmpty().trim()
  if (clean.isEmpty()) return "P"
  return String(Character.toChars(clean.codePointAt(0))).uppercase()
}

internal fun shortDeviceTag(deviceId: String?): String {
  val clean = deviceId.orEmpty().trim()
  return if (clean.length <= 6) clean else clean.takeLast(6)
}

@Composable
internal fun ProfileCrest(
  monogram: String,
  size: Dp = 46.dp,
) {
  val colors = LocalGlass.current
  val accent = MaterialTheme.colorScheme.primary
  Box(
    modifier =
      Modifier
        .size(size)
        .clip(CircleShape)
        .background(colors.picked)
        .border(1.dp, accent.copy(alpha = 0.28f), CircleShape),
    contentAlignment = Alignment.Center,
  ) {
    Text(
      monogram,
      fontFamily = cormorant,
      fontSize = (size.value * 0.52f).sp,
      fontWeight = FontWeight.Medium,
      color = accent,
    )
  }
}

/** Compact typographic entry card at the top of the menu sheet. */
@Composable
internal fun ProfileHeaderCard(
  username: String,
  tierName: String?,
  hostName: String?,
  connected: Boolean,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  val source = remember { MutableInteractionSource() }
  val subtitle =
    buildList {
      tierName?.takeIf { it.isNotBlank() }?.let(::add)
      add(if (connected) "已连线 · ${hostName?.takeIf { it.isNotBlank() } ?: "当前电脑"}" else "等待连线电脑")
    }.joinToString(" · ")
  Row(
    modifier =
      Modifier
        .fillMaxWidth()
        .jelly(source, down = 0.97f)
        .clip(Radii.cell)
        .background(colors.cell)
        .border(1.dp, colors.hairline, Radii.cell)
        .clickable(interactionSource = source, indication = LocalIndication.current, onClickLabel = "用户信息", onClick = onClick)
        .padding(horizontal = 14.dp, vertical = 12.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    ProfileCrest(profileMonogram(username), size = 46.dp)
    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
      Text(username.ifBlank { "我的账号" }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        StatusDot(connected)
        Text(subtitle, style = MaterialTheme.typography.bodySmall, color = colors.inkSoft, maxLines = 1, overflow = TextOverflow.Ellipsis)
      }
    }
    Text("资料", style = MaterialTheme.typography.labelMedium, color = colors.inkSoft)
    Icon(PocketGlyph.KeyboardArrowRight, null, Modifier.size(16.dp), tint = colors.inkSoft)
  }
}

/** Dedicated user profile & account overview sheet in the same Folio glass language. */
@Composable
internal fun ProfileSheet(
  app: NodeApp,
  viewModel: MainViewModel,
  connected: Boolean,
  behind: HazeState,
  onClose: () -> Unit,
  onPlans: () -> Unit,
  onMemory: () -> Unit,
  onComputers: () -> Unit,
  onTimetable: () -> Unit,
  onGuide: () -> Unit,
) {
  val session by app.pinkie.session.collectAsState()
  val member by app.pinkie.membership.collectAsState()
  val uninvited by app.pinkie.uninvited.collectAsState()
  val trust by app.pinkieCards.fullTrust.collectAsState()
  val memories by app.pinkieMemory.records.collectAsState()
  val memoryState by app.pinkieMemory.state.collectAsState()
  val table by app.timetable.state.collectAsState()
  val computer by viewModel.serverName.collectAsState()
  val action = rememberAction()
  var confirmSignOut by remember { mutableStateOf(false) }

  LaunchedEffect(connected, computer) {
    if (connected) {
      quietly { app.pinkieCards.refreshTrust() }
      quietly { app.pinkieMemory.refresh() }
    }
  }
  LaunchedEffect(Unit) { quietly { app.pinkie.refreshMembership() } }

  val username = session?.username.orEmpty().ifBlank { "我的账号" }
  val host = computer?.takeIf { it.isNotBlank() } ?: "当前电脑"
  val deviceTag = shortDeviceTag(session?.deviceId)
  val memorySummary =
    when {
      !connected -> "连上电脑后可查看"
      memoryState == MemoryLoadState.UNSUPPORTED -> "待升级电脑端"
      memoryState == MemoryLoadState.READY -> if (memories.size >= 200) "200+ 条手机记忆" else "${memories.size} 条手机记忆"
      memoryState == MemoryLoadState.LOADING -> "正在同步记忆…"
      else -> "点此查看与管理"
    }
  val trustSummary =
    when {
      !connected -> "未连接"
      trust == true -> "$host · 完全访问已开启"
      trust == false -> "$host · 关键步骤确认"
      else -> host
    }
  val tableSummary =
    if (table.courses.isEmpty()) {
      "尚未导入课表"
    } else {
      val school = table.school.ifBlank { "已导入课表" }
      "$school · ${table.courses.size} 门课"
    }

  GlassSheet(behind = behind, onClose = onClose, title = "用户信息") {
    Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
      GlassGroup {
        Row(
          modifier = Modifier.fillMaxWidth().padding(16.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
          ProfileCrest(profileMonogram(username), size = 56.dp)
          Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(username, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
              StatusDot(connected)
              Text(if (connected) "已连线 · $host" else "当前未连线电脑", style = MaterialTheme.typography.bodySmall, color = LocalGlass.current.inkSoft)
            }
            if (deviceTag.isNotEmpty()) {
              Text("本机设备 · #$deviceTag", style = MaterialTheme.typography.labelSmall, color = LocalGlass.current.inkSoft)
            }
          }
        }
      }

      member?.let { MembershipCell(it, onPlans) }
      uninvited?.let {
        GlassGroup { Text(it, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(16.dp)) }
      }

      GlassGroup {
        ProfileInfoRow("我的电脑", trustSummary, onComputers)
        GroupLine()
        ProfileInfoRow("手机记忆", memorySummary, onMemory)
        GroupLine()
        ProfileInfoRow("大学课表", tableSummary, onTimetable)
      }
      GlassGroup {
        SkinRow()
        GroupLine()
        PhotoRow()
      }

      GlassGroup {
        ProfileInfoRow("使用引导", "随时重温手势与接管练习", onGuide)
        GroupLine()
        if (confirmSignOut) {
          Column(modifier = Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("退出后需要重新输入账号登录，确定退出吗？", style = MaterialTheme.typography.bodyMedium)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
              QuietPill(text = "取消", enabled = !action.busy, modifier = Modifier.weight(1f)) { confirmSignOut = false }
              MainPill(text = "确认退出", busy = action.busy, modifier = Modifier.weight(1f)) { action.run { app.pinkie.signOut() } }
            }
          }
        } else {
          ProfileInfoRow("退出登录", "从这台手机退出当前账号") { confirmSignOut = true }
        }
      }
      Problem(action.problem)
    }
  }
}

@Composable
private fun ProfileInfoRow(
  title: String,
  detail: String,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  val source = remember { MutableInteractionSource() }
  Row(
    modifier =
      Modifier
        .fillMaxWidth()
        .jelly(source, down = 0.97f)
        .clickable(interactionSource = source, indication = LocalIndication.current, onClick = onClick)
        .padding(horizontal = 16.dp, vertical = 14.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
      Text(title, style = MaterialTheme.typography.bodyLarge)
      Text(detail, style = MaterialTheme.typography.bodySmall, color = colors.inkSoft, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
    Icon(PocketGlyph.KeyboardArrowRight, null, Modifier.size(16.dp), tint = colors.inkSoft)
  }
}
