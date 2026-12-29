package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.PhoneScene
import ai.openclaw.app.pinkie.PhoneTask
import ai.openclaw.app.pinkie.PhoneTaskProgress
import ai.openclaw.app.pinkie.PhoneTaskStatus
import ai.openclaw.app.pinkie.PocketFile
import ai.openclaw.app.pinkie.PocketShelf
import ai.openclaw.app.pinkie.PocketWorkClient
import ai.openclaw.app.pinkie.caption
import android.text.format.Formatter
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import java.text.DateFormat
import java.util.Date

internal fun latestPhoneTask(shelf: PocketShelf?): PhoneTask? {
  val turn = shelf?.tasks?.firstOrNull() ?: return null
  return PhoneTask(
    id = turn.id,
    state = turn.state,
    stage = turn.stage,
    steps = turn.steps,
    failed = turn.failed,
    hasWork = shelf.files.any { it.run == turn.id },
  )
}

/** Keeps an already-ended task from reverting to running when a stale list arrives late. */
internal fun mergePocketShelf(
  previous: PocketShelf?,
  incoming: PocketShelf,
  accepted: PhoneTask?,
): PocketShelf {
  val top = incoming.tasks.firstOrNull() ?: return incoming
  if (accepted != null && accepted.id == top.id && accepted.state != "running" && top.state == "running") {
    val kept = previous?.tasks?.firstOrNull { it.id == top.id && it.state == accepted.state }
    if (kept != null) {
      return incoming.copy(tasks = listOf(kept) + incoming.tasks.drop(1))
    }
  }
  return incoming
}

internal fun deskHeadline(
  liveLabel: String?,
  takenOver: Boolean,
  working: Boolean,
  taskStatus: PhoneTaskStatus,
  pending: Boolean,
  toolStatus: String,
): String =
  when {
    takenOver -> liveLabel ?: taskStatus.text ?: "电脑接管中"
    working && !liveLabel.isNullOrBlank() -> liveLabel
    else -> taskStatus.text ?: if (pending) toolStatus else "当前没有电脑操作"
  }

internal fun deskSubtitle(
  connected: Boolean,
  failures: Int,
  hasShelf: Boolean,
  tab: Int,
): String =
  when {
    !connected -> "电脑未连接"
    failures >= 3 && !hasShelf -> "工作台暂不可用，请检查电脑版本和手机访问开关。"
    failures >= 3 -> "暂时读不到最新进度，点刷新重试。"
    !hasShelf -> "正在读取电脑记录…"
    tab == 0 -> "当前对话 · 电脑启动后最近 20 轮"
    else -> "当前对话 · 最近 60 件作品"
  }

@Composable
internal fun PocketDesk(
  app: NodeApp,
  model: MainViewModel,
  session: String,
  start: Int,
  connected: Boolean,
  foreground: Boolean,
  pending: Boolean,
  status: String,
  waiting: Int,
  pick: (String) -> Unit,
  onReturn: () -> Unit,
  onTake: () -> Unit,
  replying: Boolean = false,
) {
  val client = remember { PocketWorkClient { method, params, timeout -> app.ensureRuntime().operatorRequest(method, params, timeout) } }
  PocketDeskContent(client, app.liveScreen, session, start, connected, foreground, pending, status, waiting, onReturn, onTake, replying) {
    val playbooks by app.pinkieMemory.playbooks.collectAsState()
    val messages by model.chatMessages.collectAsState()
    LaunchedEffect(connected) {
      if (connected) quietly { app.pinkieMemory.refreshPlaybooks() }
    }
    ClippingDesk(messages, playbooks.filter { it.kind == "saved" }, pick)
  }
}

@Composable
internal fun PocketDeskContent(
  client: PocketWorkClient,
  screen: ai.openclaw.app.pinkie.PinkieLiveScreen,
  session: String,
  start: Int,
  connected: Boolean,
  foreground: Boolean,
  pending: Boolean,
  status: String,
  waiting: Int,
  onReturn: () -> Unit,
  onTake: () -> Unit,
  replying: Boolean = false,
  clips: @Composable () -> Unit,
) {
  val live by screen.state.collectAsState()
  val colors = LocalGlass.current
  var tab by remember { mutableIntStateOf(start) }
  var progress by remember { mutableStateOf(PhoneTaskProgress(session)) }
  var shelf by remember { mutableStateOf<PocketShelf?>(null) }
  var asking by remember { mutableStateOf(false) }
  var run by remember { mutableStateOf<String?>(null) }
  var opened by remember { mutableStateOf<PocketFile?>(null) }
  var query by remember { mutableStateOf("") }
  var wasConnected by remember { mutableStateOf(connected) }
  var wasForeground by remember { mutableStateOf(foreground) }
  var wasPending by remember { mutableStateOf(pending) }
  val haptic = LocalHapticFeedback.current
  val context = LocalContext.current
  LaunchedEffect(session) {
    if (progress.session != session) {
      progress = progress.opened(session)
      shelf = null
      run = null
      opened = null
      query = ""
    }
  }
  LaunchedEffect(connected) {
    if (!wasConnected && connected) {
      progress = progress.reconnected()
    } else if (wasConnected && !connected) {
      opened = null
    }
    wasConnected = connected
  }
  LaunchedEffect(foreground) {
    if (!wasForeground && foreground) progress = progress.poke()
    wasForeground = foreground
  }
  LaunchedEffect(pending) {
    if (wasPending != pending) progress = progress.poke()
    wasPending = pending
  }
  val file = opened
  if (file != null) {
    BackHandler { opened = null }
    PocketPreview(client, file, session) { opened = null }
    return
  }
  WorkTabs(tab) {
    run = null
    tab = it
  }
  if (tab == 2) {
    clips()
    return
  }
  val scene =
    PhoneScene(
      pending = pending,
      replying = replying,
      takenOver = live.control != null,
      foreground = foreground,
      connected = connected,
    )
  val currentScene by rememberUpdatedState(scene)
  val taskStatus = progress.status(scene)
  LaunchedEffect(session, connected, foreground, tab != 2, opened == null) {
    if (!connected || !foreground || tab == 2 || opened != null) return@LaunchedEffect
    while (true) {
      val wait = progress.status(currentScene).refreshAfterMs
      if (wait == null) {
        snapshotFlow { progress.status(currentScene).refreshAfterMs }.first { it != null }
        continue
      }
      if (wait > 0L) {
        withTimeoutOrNull(wait) {
          snapshotFlow { progress.status(currentScene).refreshAfterMs }.first { it == null || it == 0L }
        }
        if (progress.status(currentScene).refreshAfterMs == null) continue
      }
      val gen = progress.generation
      val target = progress.session
      progress = progress.requested()
      asking = true
      try {
        val result = client.list(target)
        ensureActive()
        asking = false
        val latest = progress
        val next = latest.received(gen, latestPhoneTask(result))
        if (gen == latest.generation) {
          shelf = mergePocketShelf(shelf, result, next.task)
        }
        progress = next
      } catch (error: CancellationException) {
        asking = false
        progress = progress.cancelled(gen)
        throw error
      } catch (_: Exception) {
        asking = false
        progress = progress.failed(gen)
      }
    }
  }
  Row(verticalAlignment = Alignment.CenterVertically) {
    Text(
      deskSubtitle(connected, progress.failures, shelf != null, tab),
      modifier = Modifier.weight(1f),
      style = MaterialTheme.typography.bodySmall,
      color = colors.inkSoft,
    )
    TextButton(enabled = connected && !asking, onClick = {
      haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
      progress = progress.poke()
    }) {
      if (connected && asking) CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp) else Text("刷新")
    }
  }
  if (tab == 0) {
    val activeWork = (pending || live.working != null || progress.task?.state == "running") && live.control == null
    Row(
      Modifier.fillMaxWidth().background(colors.cell, Radii.cell).padding(12.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
      if (activeWork) CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
      Column(Modifier.weight(1f)) {
        Text(
          deskHeadline(
            liveLabel = if (live.control != null || live.working != null) liveLabel(live) else null,
            takenOver = live.control != null,
            working = live.working != null,
            taskStatus = taskStatus,
            pending = pending,
            toolStatus = status,
          ),
          style = MaterialTheme.typography.titleSmall,
          color = colors.ink,
          maxLines = 2,
          overflow = TextOverflow.Ellipsis,
        )
        if (waiting > 0) TextButton(onClick = onReturn) { Text("返回处理 $waiting 项确认") }
      }
      Button(enabled = connected && live.available, onClick = onTake) {
        Text(if (live.control?.mine == true) "继续操作" else "接管电脑")
      }
    }
    val turns = shelf?.tasks.orEmpty()
    LazyColumn(Modifier.heightIn(min = 130.dp).padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
      if (shelf != null && turns.isEmpty()) item { Text("本次启动后还没有执行记录", color = colors.inkSoft) }
      items(turns, key = { it.id }) { turn ->
        val count = shelf?.files?.count { it.run == turn.id } ?: 0
        Column(Modifier.fillMaxWidth().background(colors.cell, Radii.cell).padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
          Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            StatusDot(turn.state == "running")
            Text(turn.stage, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, color = colors.ink)
            Text(DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(turn.since)), color = colors.inkSoft, style = MaterialTheme.typography.bodySmall)
          }
          if (!turn.restored) {
            Text("工具成功 " + turn.steps + " 次 · 失败 " + turn.failed + " 次", style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
          }
          turn.taskUsage?.let { usage ->
            Text("本次任务用量 · " + usage.caption(), style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
          }
          if (count > 0) {
            TextButton(onClick = {
              query = ""
              run = turn.id
              tab = 1
              haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
            }) { Text("查看本轮 $count 件作品 →") }
          }
        }
      }
    }
  } else {
    if (run != null) TextButton(onClick = { run = null }) { Text("仅看本轮 · 显示全部作品") }
    GlassField(query, { query = it }, "搜索作品名或扩展名")
    val results = shelf?.files.orEmpty().filter { (run == null || it.run == run) && it.title.contains(query.trim(), ignoreCase = true) }
    LazyColumn(Modifier.heightIn(min = 130.dp).padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
      if (results.isEmpty() && shelf != null) item { Text(if (query.isEmpty()) "没有可显示的作品" else "没有匹配的文件", color = colors.inkSoft) }
      items(results, key = { it.versionKey }) { item ->
        val press = remember { MutableInteractionSource() }
        Row(
          Modifier
            .fillMaxWidth()
            .jelly(press, down = 0.965f)
            .clip(Radii.cell)
            .background(colors.cell)
            .clickable(press, LocalIndication.current, enabled = item.ready) {
              haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
              opened = item
            }.padding(14.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
          Icon(PocketGlyph.FolderOpen, null, Modifier.size(22.dp), tint = MaterialTheme.colorScheme.primary)
          Column(Modifier.weight(1f)) {
            Text(item.title, maxLines = 2, overflow = TextOverflow.Ellipsis, color = colors.ink)
            val size = Formatter.formatShortFileSize(context, item.size)
            val label = if (item.ready) size else item.unavailable
            Text("$label · 版本 " + item.v, color = colors.inkSoft, style = MaterialTheme.typography.bodySmall)
          }
          if (item.ready) Icon(PocketGlyph.KeyboardArrowRight, null, Modifier.size(16.dp), tint = colors.inkSoft)
        }
      }
    }
  }
}

@Composable
private fun WorkTabs(
  tab: Int,
  choose: (Int) -> Unit,
) {
  val haptic = LocalHapticFeedback.current
  val colors = LocalGlass.current
  BoxWithConstraints(Modifier.fillMaxWidth().background(colors.cell, CircleShape).padding(3.dp)) {
    val width = maxWidth / 3
    val x by animateDpAsState(width * tab, spring(0.79f, 490f), label = "desk tab")
    Box(
      Modifier
        .offset(x = x)
        .width(width)
        .height(44.dp)
        .background(colors.glassFallback, CircleShape),
    )
    Row {
      listOf("任务", "作品", "摘录").forEachIndexed { index, title ->
        val press = remember { MutableInteractionSource() }
        Box(
          Modifier
            .weight(1f)
            .height(44.dp)
            .jelly(press, down = 0.9f)
            .clip(CircleShape)
            .glint()
            .semantics { selected = tab == index }
            .clickable(press, LocalIndication.current) {
              if (tab != index) haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
              choose(index)
            },
          contentAlignment = Alignment.Center,
        ) {
          Text(
            title,
            color = if (tab == index) MaterialTheme.colorScheme.primary else colors.inkSoft,
            fontWeight = if (tab == index) androidx.compose.ui.text.font.FontWeight.SemiBold else androidx.compose.ui.text.font.FontWeight.Normal,
          )
        }
      }
    }
  }
}
