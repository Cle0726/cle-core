package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.DesktopProfile
import ai.openclaw.app.pinkie.MemoryLoadState
import ai.openclaw.app.pinkie.PhoneUsage
import ai.openclaw.app.pinkie.formatTokenUsage
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.util.Base64
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.chrisbanes.haze.HazeState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream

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
  avatar: String = "",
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
    val photo =
      remember(avatar) {
        if (avatar.isBlank() || avatar.length > 98304) {
          null
        } else {
          runCatching {
            val bytes = Base64.decode(avatar, Base64.DEFAULT)
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            if (bounds.outWidth == 192 && bounds.outHeight == 192) BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap() else null
          }.getOrNull()
        }
      }
    if (photo != null) {
      Image(photo, "我的头像", Modifier.size(size))
    } else {
      Text(
        monogram,
        fontFamily = cormorant,
        fontSize = (size.value * 0.52f).sp,
        fontWeight = FontWeight.Medium,
        color = accent,
      )
    }
  }
}

/** Compact typographic entry card at the top of the menu sheet. */
@Composable
internal fun ProfileHeaderCard(
  username: String,
  avatar: String,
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
    ProfileCrest(profileMonogram(username), avatar, 46.dp)
    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
      Text(username.ifBlank { "我的账号" }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        StatusDot(connected)
        Text(subtitle, style = MaterialTheme.typography.bodySmall, color = colors.inkSoft, maxLines = 1, overflow = TextOverflow.Ellipsis)
      }
    }
    Text("个人资料", style = MaterialTheme.typography.labelMedium, color = colors.inkSoft)
    Icon(PocketGlyph.KeyboardArrowRight, null, Modifier.size(16.dp), tint = colors.inkSoft)
  }
}

/** One tap asks first; signing out means typing the account in again. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun SignOutRow(
  action: Action,
  onSignOut: () -> Unit,
  row: @Composable (ask: () -> Unit) -> Unit,
) {
  var asking by remember { mutableStateOf(false) }
  if (!asking) {
    row { asking = true }
    return
  }
  // The two buttons may open below the fold of a full sheet.
  val into = remember { BringIntoViewRequester() }
  LaunchedEffect(Unit) { into.bringIntoView() }
  Column(modifier = Modifier.fillMaxWidth().bringIntoViewRequester(into).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
    Text("退出后需要重新输入账号登录，确定退出吗？", style = MaterialTheme.typography.bodyMedium)
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
      QuietPill(text = "取消", enabled = !action.busy, modifier = Modifier.weight(1f)) { asking = false }
      MainPill(text = "确认退出", busy = action.busy, modifier = Modifier.weight(1f), onClick = onSignOut)
    }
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
  onBack: () -> Unit,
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

  LaunchedEffect(connected, computer) {
    if (connected) {
      quietly { app.pinkieCards.refreshTrust() }
      quietly { app.pinkieMemory.refresh() }
    }
  }
  LaunchedEffect(Unit) { quietly { app.pinkie.refreshMembership() } }

  val profile by app.pinkieMemory.profile.collectAsState()
  val active by viewModel.activeGatewayStableId.collectAsState()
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
    // Opened from the menu, so back returns there.
    BackHandler(onBack = onBack)
    Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
      androidx.compose.runtime.key(active, connected, session?.deviceId) {
        ProfileEditor(app, if (connected) profile else null, username, connected)
      }
      GlassGroup {
        Row(
          modifier = Modifier.fillMaxWidth().padding(16.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
          Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("登录账号 · $username", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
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

      if (connected) profile?.latestUsage?.let { UsageCell(it) }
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
        SignOutRow(action, onSignOut = { action.run { app.pinkie.signOut() } }) { ask -> ProfileInfoRow("退出登录", "从这台手机退出当前账号", ask) }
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

@Composable
private fun ProfileEditor(
  app: NodeApp,
  current: DesktopProfile?,
  username: String,
  connected: Boolean,
) {
  val scope = rememberCoroutineScope()
  val context = LocalContext.current
  var draft by remember { mutableStateOf<DesktopProfile?>(null) }
  var progress by remember { mutableStateOf("") }
  var note by remember { mutableStateOf("") }
  val busy = progress.isNotEmpty()

  suspend fun sync(change: DesktopProfile?) {
    if (busy) return
    progress = if (change == null) "正在读取电脑资料…" else "正在保存到电脑…"
    note = ""
    try {
      app.pinkieMemory.syncProfile(change)
      draft = null
      note = if (change == null) "" else "已保存到这台电脑"
    } catch (e: CancellationException) {
      throw e
    } catch (_: Exception) {
      note = if (change == null) "无法读取，请检查连接或升级电脑端" else "未确认保存，请重新读取后核对"
    } finally {
      progress = ""
    }
  }
  LaunchedEffect(Unit) { if (connected) sync(null) }
  val record = draft ?: current
  val pick =
    rememberLauncherForActivityResult(PickVisualMedia()) { uri ->
      if (uri != null && record != null && !busy) {
        scope.launch {
          progress = "正在裁剪头像…"
          note = ""
          try {
            val avatar =
              withContext(Dispatchers.IO) {
                val source = ImageDecoder.createSource(context.contentResolver, uri)
                val bitmap =
                  ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
                    decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                    val scale = 768.0 / maxOf(info.size.width, info.size.height, 768)
                    decoder.setTargetSize(maxOf(1, (info.size.width * scale).toInt()), maxOf(1, (info.size.height * scale).toInt()))
                  }
                val side = minOf(bitmap.width, bitmap.height)
                val square = Bitmap.createBitmap(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side)
                val stream = ByteArrayOutputStream()
                check(Bitmap.createScaledBitmap(square, 192, 192, true).compress(Bitmap.CompressFormat.JPEG, 86, stream))
                Base64.encodeToString(stream.toByteArray(), Base64.NO_WRAP)
              }
            draft = record.copy(avatar = avatar)
          } catch (e: CancellationException) {
            throw e
          } catch (_: Exception) {
            note = "照片无法读取，请换一张"
          } finally {
            progress = ""
          }
        }
      }
    }
  GlassGroup {
    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        ProfileCrest(profileMonogram(record?.displayName ?: username), record?.avatar.orEmpty(), 64.dp)
        Column {
          Text("个人资料", style = MaterialTheme.typography.titleLarge)
          Text(if (connected) "与当前电脑共用 · 不改登录账号" else "连接电脑后可更换头像和昵称", style = MaterialTheme.typography.bodySmall)
        }
      }
      if (record != null && !busy) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          QuietPill("更换头像") { pick.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) }
          if (record.avatar.isNotEmpty()) QuietPill("移除") { draft = record.copy(avatar = "") }
        }
        GlassField(value = record.displayName, onValueChange = {
          if (it.length <= 80) {
            draft = record.copy(displayName = it)
            note = ""
          }
        }, label = "昵称")
        Text("手机对话 · 回复风格", style = MaterialTheme.typography.labelLarge)
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
          for ((value, label) in listOf("auto" to "自动", "short" to "简洁", "steps" to "分步")) {
            val select = {
              draft = record.copy(style = value)
              note = ""
            }
            if (value == record.style) {
              MainPill(label, Modifier.weight(1f), onClick = select)
            } else {
              QuietPill(label, Modifier.weight(1f), onClick = select)
            }
          }
        }
      }
      if (busy || note.isNotBlank()) Text(progress.ifEmpty { note }, style = MaterialTheme.typography.bodyMedium)
      if (connected && !busy) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          QuietPill(if (draft == null) "重新读取" else "放弃更改") {
            if (draft != null) {
              draft = null
              note = ""
            } else {
              scope.launch { sync(null) }
            }
          }
          if (record != null) {
            MainPill("保存资料", Modifier.weight(1f), enabled = record != current && record.displayName.isNotBlank()) {
              scope.launch { sync(record) }
            }
          }
        }
      }
    }
  }
}

@Composable
internal fun UsageCell(usage: PhoneUsage) {
  GlassGroup {
    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
      Text("手机对话 · 上一轮", style = MaterialTheme.typography.labelLarge, color = LocalGlass.current.inkSoft)
      Text("模型 ${usage.calls} 次  ·  工具 ${usage.tools} 次", style = MaterialTheme.typography.titleLarge)
      formatTokenUsage(usage)?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
      Text("60 秒内最多 ${usage.peak60s} 次模型调用 · 报错 ${usage.errors} 次", style = MaterialTheme.typography.bodySmall)
      Text("电脑工具 ${usage.computer} 次 · 命令 ${usage.commands} 次 · 批量计划 ${usage.batchSteps} 步", style = MaterialTheme.typography.bodyMedium)
      if (usage.reads > 0) Text("状态读取 ${usage.reads} 次，其中连续相同请求 ${usage.repeats} 次")
      if (usage.toolErrors + usage.unconfirmed + usage.unfinished > 0) {
        Text("工具报错 ${usage.toolErrors} 次 · 待核实 ${usage.unconfirmed} 次 · 模型缺少结束记录 ${usage.unfinished} 次")
      }
      usage.recent?.let { r ->
        GroupLine()
        Text("近 ${r.turns} 轮共 ${r.calls} 次模型调用", style = MaterialTheme.typography.titleMedium)
        if (r.computerTurns > 0) Text("含电脑操作的 ${r.computerTurns} 轮共调用模型 ${r.computerCalls} 次")
      }
      Text("仅统计手机独立对话，不含画面刷新。调用次数不是账单。", style = MaterialTheme.typography.bodySmall, color = LocalGlass.current.inkSoft)
    }
  }
}
