package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.DesktopProfile
import ai.openclaw.app.pinkie.PhoneUsage
import ai.openclaw.app.pinkie.caption
import ai.openclaw.app.pinkie.formatTokenUsage
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.time.LocalDate
import java.time.format.DateTimeFormatter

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
  val accent = MaterialTheme.colorScheme.primary
  val paper = if (isSystemInDarkTheme()) lerp(sheetPaper(), Color.White, 0.14f) else sheetPaper()
  Box(
    modifier =
      Modifier
        .size(width = size, height = size * 1.17f)
        .stamp(paper)
        .padding(size * 0.12f)
        .background(accent.copy(alpha = 0.10f))
        .border(1.dp, stationeryGold().copy(alpha = 0.5f)),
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
      Image(photo, "我的头像", Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
    } else {
      Text(
        monogram,
        fontFamily = cormorant,
        fontSize = (size.value * 0.56f).sp,
        fontWeight = FontWeight.Medium,
        color = accent,
      )
    }
  }
}

/** Who the user is: the picture and name shared with the computer, and what the last reply used. */
@Composable
internal fun ProfileSheet(
  app: NodeApp,
  viewModel: MainViewModel,
  connected: Boolean,
  pull: SheetPull,
  onConnect: () -> Unit,
  onClose: () -> Unit,
) {
  val session by app.pinkie.session.collectAsState()
  val computer by viewModel.serverName.collectAsState()
  val profile by app.pinkieMemory.profile.collectAsState()
  val active by viewModel.activeGatewayStableId.collectAsState()
  val username = session?.username.orEmpty().ifBlank { "我的账号" }
  val colors = LocalGlass.current
  Backdrop {
    Column(
      Modifier
        .fillMaxSize()
        .safeDrawingPadding()
        .imePadding()
        .padding(horizontal = Space.L),
    ) {
      LetterHeader("资料", "Profile", pull, onClose)
      Column(Modifier.verticalScroll(rememberScrollState()).padding(vertical = Space.M), verticalArrangement = Arrangement.spacedBy(Space.L)) {
        key(active, session?.deviceId) {
          ProfileEditor(app, if (connected) profile else null, username, connected) {
            Column(Modifier.fillMaxWidth().letterPaper().padding(Space.L), verticalArrangement = Arrangement.spacedBy(Space.M)) {
              Row(horizontalArrangement = Arrangement.spacedBy(Space.M)) {
                Text("登录账号", fontFamily = songti, color = colors.ink)
                Text(username, Modifier.weight(1f), color = colors.inkSoft, textAlign = TextAlign.End)
              }
              StitchLine()
              if (connected) {
                Text("已连接 · " + computer.orEmpty().ifBlank { "当前电脑" }, color = colors.inkSoft)
              } else {
                QuietPill("电脑未连接 · 去连接", Modifier.fillMaxWidth(), onClick = onConnect)
              }
              if (connected) {
                profile?.latestUsage?.let { usage ->
                  var more by remember { mutableStateOf(false) }
                  StitchLine()
                  Text(
                    if (more) "收起详情" else "上次回复用了多少 ›",
                    Modifier.fillMaxWidth().clickable { more = !more }.padding(vertical = Space.S),
                    color = colors.primary,
                    fontFamily = songti,
                  )
                  AnimatedVisibility(more) { UsageCell(usage) }
                }
              }
            }
          }
        }
      }
    }
  }
}

internal fun canSaveProfile(
  draft: DesktopProfile?,
  current: DesktopProfile?,
): Boolean = current != null && draft != null && draft != current && draft.displayName.isNotBlank() && draft.displayName.length <= 80

@Composable
private fun ProfileEditor(
  app: NodeApp,
  current: DesktopProfile?,
  username: String,
  connected: Boolean,
  account: @Composable () -> Unit,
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
      if (change != null) draft = null
      note = if (change == null) "" else "已保存到这台电脑"
    } catch (e: CancellationException) {
      throw e
    } catch (_: Exception) {
      note = if (change == null) "没读到资料" else "没存上"
    } finally {
      progress = ""
    }
  }
  LaunchedEffect(connected) { if (connected) sync(null) }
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
  val colors = LocalGlass.current
  val canEdit = connected && !busy
  Column(Modifier.fillMaxWidth().letterPaper().padding(Space.L)) {
    Row(horizontalArrangement = Arrangement.spacedBy(Space.M), verticalAlignment = Alignment.CenterVertically) {
      ProfileCrest(profileMonogram(record?.displayName ?: username), record?.avatar.orEmpty(), 86.dp)
      Column(Modifier.weight(1f)) {
        Text("昵称", color = colors.inkSoft, style = MaterialTheme.typography.bodySmall)
        BasicTextField(
          value = record?.displayName ?: username,
          onValueChange = {
            if (record != null && it.length <= 80) {
              draft = record.copy(displayName = it)
              note = ""
            }
          },
          enabled = record != null && canEdit,
          modifier = Modifier.fillMaxWidth().semantics { contentDescription = "昵称" }.padding(vertical = Space.S),
          textStyle = MaterialTheme.typography.titleLarge.copy(fontFamily = songti, fontWeight = FontWeight.Bold, color = colors.ink),
          cursorBrush = SolidColor(colors.primary),
          maxLines = 4,
        )
        Box(Modifier.fillMaxWidth().height(1.dp).background(stationeryGold()))
        if (record != null && connected) {
          Row {
            TextButton(enabled = canEdit, onClick = { pick.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) }) { Text("换头像") }
            if (record.avatar.isNotEmpty()) TextButton(enabled = canEdit, onClick = { draft = record.copy(avatar = "") }) { Text("移除") }
          }
        }
      }
    }
    Postmark(LocalDate.now().format(DateTimeFormatter.ofPattern("M·d")), "资料", Modifier.align(Alignment.End))
  }
  if (record != null) {
    Text("回复风格", fontFamily = songti, fontWeight = FontWeight.Bold, color = colors.ink)
    Row(horizontalArrangement = Arrangement.spacedBy(Space.S)) {
      for ((value, label) in listOf("auto" to "自动", "short" to "简洁", "steps" to "分步")) {
        StampChip(label, value == record.style, Modifier.weight(1f), enabled = canEdit) {
          draft = record.copy(style = value)
          note = ""
        }
      }
    }
  }
  account()
  if (busy || note.isNotBlank()) {
    Text(progress.ifEmpty { note }, color = if (note.startsWith("没")) MaterialTheme.colorScheme.error else colors.inkSoft, style = MaterialTheme.typography.bodyMedium)
  }
  if (connected && draft == null && note == "没读到资料") {
    QuietPill("重新读取", Modifier.fillMaxWidth(), enabled = !busy) { scope.launch { sync(null) } }
  }
  if (connected && draft != null) {
    Row(horizontalArrangement = Arrangement.spacedBy(Space.M), verticalAlignment = Alignment.CenterVertically) {
      QuietPill("放弃更改", Modifier.weight(1f), enabled = !busy) {
        draft = null
        note = ""
      }
      if (record != null) {
        SealButton(if (note == "没存上") "重试" else "保存", "保存资料", !busy && canSaveProfile(draft, current)) {
          scope.launch { sync(record) }
        }
      }
    }
  }
}

@Composable
internal fun UsageCell(usage: PhoneUsage) {
  GlassGroup {
    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
      usage.taskUsage?.let { task ->
        Text("最近发起的手机任务", style = MaterialTheme.typography.labelLarge, color = LocalGlass.current.inkSoft)
        Text(task.caption(), style = MaterialTheme.typography.titleLarge)
        if (task.parts.size > 1) {
          task.parts.forEach { Text(it.caption(), style = MaterialTheme.typography.bodySmall) }
        }
        usage.today?.let { Text("今天 · " + it.caption(), style = MaterialTheme.typography.bodyMedium) }
        usage.last7Days?.let { Text("近 7 天 · " + it.caption(), style = MaterialTheme.typography.bodyMedium) }
        GroupLine()
      }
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
      Text("不代表账号实际扣额", style = MaterialTheme.typography.bodySmall, color = LocalGlass.current.inkSoft)
    }
  }
}
