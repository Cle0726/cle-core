package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.chat.ChatMessage
import ai.openclaw.app.pinkie.PhoneScene
import ai.openclaw.app.pinkie.PhoneTask
import ai.openclaw.app.pinkie.PhoneTaskProgress
import ai.openclaw.app.pinkie.PhoneTaskStatus
import ai.openclaw.app.pinkie.PocketFile
import ai.openclaw.app.pinkie.PocketShelf
import ai.openclaw.app.pinkie.PocketWorkClient
import ai.openclaw.app.pinkie.caption
import android.graphics.BitmapFactory
import android.text.format.Formatter
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Date

/** One reading per computer, retained only while its home screen is alive. */
internal class DeskHistory {
  data class Reading(
    val session: String,
    val shelf: PocketShelf,
    val at: Date,
  )

  private var last: Reading? = null

  fun store(
    session: String,
    shelf: PocketShelf,
    at: Date,
  ) {
    last = Reading(session, shelf, at)
  }

  fun read(session: String): Reading? = last?.takeIf { it.session == session }
}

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

internal fun deskCardTitle(
  waiting: Int,
  waitingTitle: String?,
  activity: String,
): String = if (waiting > 0) waitingTitle?.takeIf { it.isNotBlank() } ?: "有 $waiting 项待处理" else activity

/** What the user said to start a turn: the last words of theirs from around the time it began. */
internal fun turnTitle(
  messages: List<ChatMessage>,
  since: Long,
): String? =
  messages
    .lastOrNull { message ->
      val at = message.timestampMs ?: return@lastOrNull false
      message.role.equals("user", ignoreCase = true) && at in (since - TITLE_BEFORE_MS)..(since + TITLE_AFTER_MS) && showsSomething(message)
    }?.content
    ?.firstOrNull { it.type == "text" }
    ?.text
    ?.let { it.trim().replace(SENT_STAMP, "") }
    ?.takeIf { it.isNotBlank() && automaticNote(it) == null }
    ?.lineSequence()
    ?.first()
    ?.take(40)

private const val TITLE_BEFORE_MS = 90_000L
private const val TITLE_AFTER_MS = 5_000L
private val SENT_STAMP = Regex("^\\[\\w{3} \\d{4}-[^\\]]{6,34}]\\s*")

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
    ClippingDesk(messages, playbooks.filter { it.kind == "saved" }, pick, onReturn)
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
  onConnect: (() -> Unit)? = null,
  waitingTitle: String? = null,
  history: DeskHistory? = null,
  said: (Long) -> String? = { null },
  clips: @Composable () -> Unit,
) {
  val live by screen.state.collectAsState()
  val colors = LocalGlass.current
  var tab by remember { mutableIntStateOf(start) }
  var progress by remember { mutableStateOf(PhoneTaskProgress(session)) }
  val saved = remember(session, history) { if (connected) null else history?.read(session) }
  var shelf by remember(session) { mutableStateOf(saved?.shelf) }
  var asking by remember { mutableStateOf(false) }
  var readAt by remember(session) { mutableStateOf(saved?.at) }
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
  Row(Modifier.fillMaxWidth().padding(bottom = Space.M), horizontalArrangement = Arrangement.spacedBy(Space.S)) {
    listOf("任务", "作品", "摘录").forEachIndexed { index, name ->
      StampChip(name, tab == index, Modifier.weight(1f)) {
        run = null
        tab = index
      }
    }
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
          val received = mergePocketShelf(shelf, result, next.task)
          val at = Date()
          shelf = received
          readAt = at
          history?.store(target, received, at)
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

  val turns = shelf?.tasks.orEmpty()
  val active = turns.firstOrNull()?.takeIf { it.state == "running" }
  val failed = progress.failures > 0
  val retry = {
    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
    progress = progress.poke()
  }
  val results = shelf?.files.orEmpty().filter { (run == null || it.run == run) && it.title.contains(query.trim(), ignoreCase = true) }
  LazyColumn(
    contentPadding = PaddingValues(top = Space.S, bottom = Space.XL),
    verticalArrangement = Arrangement.spacedBy(Space.M),
  ) {
    if (!connected || failed) {
      item {
        Column(Modifier.fillMaxWidth().letterPaper().padding(20.dp), verticalArrangement = Arrangement.spacedBy(Space.M)) {
          Row(verticalAlignment = Alignment.CenterVertically) {
            Text(if (connected) "没取到记录" else "电脑未连接", Modifier.weight(1f), fontFamily = songti, fontSize = 21.sp, fontWeight = FontWeight.Bold, color = colors.ink)
            Postmark("?", if (connected) "重试" else "未连接")
          }
          if (shelf != null) {
            StitchLine()
            readAt?.let { Text("上次读取 · " + taskTime(it.time), color = colors.inkSoft, style = MaterialTheme.typography.bodySmall) }
            turns.firstOrNull()?.takeIf { tab == 0 && (!connected || active == null) }?.let {
              Text(said(it.since) ?: deskTaskName(it.stage), fontFamily = songti, fontWeight = FontWeight.Bold, color = colors.ink)
              Text(stepSummary(it.steps, it.failed, it.state == "running"), color = colors.inkSoft, style = MaterialTheme.typography.bodySmall)
            }
          }
          if (connected) {
            QuietPill("重试", Modifier.fillMaxWidth(), busy = asking, onClick = retry)
          } else if (onConnect != null) {
            QuietPill("重新连接", Modifier.fillMaxWidth(), onClick = onConnect)
          }
        }
      }
    }
    if (tab == 0) {
      val working = pending || live.working != null || active != null || live.control != null
      if (connected && (working || waiting > 0)) {
        item {
          val title =
            deskHeadline(
              liveLabel = if (live.control != null || live.working != null) liveLabel(live) else null,
              takenOver = live.control != null,
              working = live.working != null,
              taskStatus = taskStatus,
              pending = pending,
              toolStatus = status,
            )
          Box(Modifier.fillMaxWidth().padding(bottom = Space.XL)) {
            Column(Modifier.fillMaxWidth().letterPaper(true).padding(20.dp), verticalArrangement = Arrangement.spacedBy(Space.S)) {
              Text(if (waiting > 0) "等你确认" else "正在做", color = colors.primary, fontFamily = songti, letterSpacing = 2.sp)
              val activity = active?.stage?.takeIf { live.control == null && it.isNotBlank() } ?: title
              Text(deskCardTitle(waiting, waitingTitle, activity), fontFamily = songti, fontSize = 24.sp, fontWeight = FontWeight.Bold, color = colors.ink)
              if (active != null) Text(taskTime(active.since) + " 开始 · " + stepSummary(active.steps, active.failed, true), color = colors.inkSoft, style = MaterialTheme.typography.bodySmall)
              active?.taskUsage?.let { usage ->
                Text("本次任务用量 · " + usage.caption(), style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
              }
              val wine = colors.primary
              val sewn = remember { Animatable(0f) }
              LaunchedEffect(Unit) { sewn.animateTo(1f, tween(700)) }
              Canvas(Modifier.fillMaxWidth().height(22.dp)) {
                val thread =
                  Path().apply {
                    moveTo(0f, center.y)
                    cubicTo(size.width * 0.28f, size.height * 1.5f, size.width * 0.39f, -center.y, size.width * 0.67f, center.y)
                    quadraticTo(size.width * 0.88f, size.height, size.width, center.y)
                  }
                val dash = PathEffect.dashPathEffect(floatArrayOf(7.dp.toPx(), 5.dp.toPx()))
                clipRect(right = size.width * sewn.value) {
                  drawPath(thread, wine, style = Stroke(width = 1.5.dp.toPx(), pathEffect = dash))
                }
              }
              if (waiting > 0) TextButton(onClick = onReturn) { Text("返回处理 $waiting 项确认") }
              if (live.available) Spacer(Modifier.height(Space.XL))
            }
            if (live.available) {
              val mine = live.control?.mine == true
              SealButton(if (mine) "继续" else "接管", if (mine) "继续操作" else "接管电脑", true, Modifier.align(Alignment.BottomEnd).offset(-Space.L, Space.XL), onTake)
            }
          }
        }
      } else if (connected && !failed && shelf != null && turns.isEmpty()) {
        item { DeskEmpty(onReturn) }
      }
      val past = if (!connected || active != null || failed) turns.drop(1) else turns
      if (past.isNotEmpty()) {
        item {
          RuleHead(if (connected) "做过的" else "任务", colors.ink)
          Column(Modifier.fillMaxWidth().letterPaper().padding(horizontal = Space.L)) {
            past.forEachIndexed { index, turn ->
              if (index > 0) StitchLine()
              val count = shelf?.files?.count { it.run == turn.id } ?: 0
              Column(Modifier.padding(vertical = Space.M), verticalArrangement = Arrangement.spacedBy(Space.XS)) {
                Row(horizontalArrangement = Arrangement.spacedBy(Space.S)) {
                  Text(said(turn.since) ?: deskTaskName(turn.stage), Modifier.weight(1f), maxLines = 2, fontFamily = songti, fontWeight = FontWeight.Bold, color = colors.ink)
                  Text(taskTime(turn.since), color = colors.inkSoft, style = MaterialTheme.typography.bodySmall)
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                  // After the computer restarts, the step counts of older work are no longer known.
                  val steps = if (turn.restored) "" else stepSummary(turn.steps, turn.failed, turn.state == "running")
                  Text(steps, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = if (turn.failed > 0) MaterialTheme.colorScheme.error else colors.inkSoft)
                  if (count > 0) {
                    TextButton(onClick = {
                      query = ""
                      run = turn.id
                      tab = 1
                    }) { Text("$count 件作品 ›") }
                  }
                }
                turn.taskUsage?.let { usage ->
                  Text("本次任务用量 · " + usage.caption(), style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
                }
              }
            }
          }
        }
      }
      // An empty desk has one thing to do; taking over stays on the screen key at the top.
      if (connected && !working && waiting == 0 && live.available && turns.isNotEmpty()) item { QuietPill("接管电脑", Modifier.fillMaxWidth(), onClick = onTake) }
    } else {
      item {
        if (run != null) TextButton(onClick = { run = null }) { Text("仅看本轮 · 显示全部作品") }
        SearchLine(query, "搜索作品名或扩展名") { query = it }
      }
      if (results.isEmpty() && shelf != null && connected && !failed) {
        item {
          if (query.isEmpty()) {
            EmptyLetter("作品", "还没有作品", PocketGlyph.FolderOpen) {
              SealButton("去做", "去说一件事", true, Modifier.align(Alignment.BottomEnd).offset(-Space.L, Space.XL), onReturn)
            }
          } else {
            DeskBlank("没有匹配的文件", PocketGlyph.FolderOpen)
          }
        }
      }
      items(results, key = { it.versionKey }) { file ->
        val press = remember { MutableInteractionSource() }
        Row(
          Modifier
            .fillMaxWidth()
            .jelly(press, down = 0.965f)
            .parcelTag()
            .clickable(press, LocalIndication.current, enabled = connected && file.ready) { opened = file }
            .padding(start = 36.dp, end = Space.L, top = Space.M, bottom = Space.M),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(Space.S),
        ) {
          Column(Modifier.weight(1f)) {
            Text(file.title, maxLines = 2, overflow = TextOverflow.Ellipsis, fontFamily = songti, fontWeight = FontWeight.Bold, color = if (file.ready) colors.ink else colors.inkSoft)
            val size = Formatter.formatShortFileSize(context, file.size)
            val label = if (file.ready) size else file.unavailable
            Text("$label · 版本 " + file.v, color = colors.inkSoft, style = MaterialTheme.typography.bodySmall)
          }
          if (connected && foreground && file.canPreviewImage()) WorkPrint(client, file, session)
        }
      }
    }
  }
}

internal fun deskTaskName(stage: String): String = stage.trim().removeSuffix(" · 已结束").ifBlank { "任务" }

internal fun stepSummary(
  steps: Int,
  failed: Int,
  running: Boolean,
): String =
  when {
    failed > 0 -> "有 $failed 步没成"
    running -> "已经做了 $steps 步"
    steps > 0 -> "$steps 步做完"
    else -> "已结束"
  }

internal fun taskTime(
  since: Long,
  zone: ZoneId = ZoneId.systemDefault(),
  today: LocalDate = LocalDate.now(zone),
): String {
  val at = Instant.ofEpochMilli(since).atZone(zone)
  val clock = at.format(DateTimeFormatter.ofPattern("HH:mm"))
  return when (at.toLocalDate()) {
    today -> clock
    today.minusDays(1) -> "昨天 $clock"
    else -> "${at.monthValue} 月 ${at.dayOfMonth} 日"
  }
}

@Composable
internal fun DeskBlank(
  title: String,
  icon: androidx.compose.ui.graphics.vector.ImageVector,
) {
  Column(
    Modifier.fillMaxWidth().letterPaper().padding(vertical = Space.XL, horizontal = Space.L),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.spacedBy(Space.M),
  ) {
    androidx.compose.material3.Icon(icon, null, Modifier.size(54.dp).stamp(sheetPaper()).padding(Space.M), tint = stationeryGold())
    Text(title, color = LocalGlass.current.ink, fontFamily = songti)
  }
}

@Composable
private fun DeskEmpty(onReturn: () -> Unit) {
  val gold = stationeryGold()
  Column(
    Modifier
      .fillMaxWidth()
      .background(sheetPaper().copy(alpha = 0.62f), Radii.paper)
      .drawBehind {
        val dash = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 4.dp.toPx()))
        drawRoundRect(
          gold.copy(alpha = 0.55f),
          cornerRadius =
            androidx.compose.ui.geometry
              .CornerRadius(Radii.PAPER.toPx()),
          style = Stroke(1.dp.toPx(), pathEffect = dash),
        )
      }.padding(vertical = 56.dp, horizontal = Space.L),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.spacedBy(Space.XL),
  ) {
    Canvas(Modifier.size(94.dp, 56.dp)) {
      drawRect(gold, style = Stroke(1.5.dp.toPx()))
      val flap = Offset(center.x, size.height * 0.62f)
      drawLine(gold, Offset.Zero, flap, 1.5.dp.toPx())
      drawLine(gold, Offset(size.width, 0f), flap, 1.5.dp.toPx())
    }
    Text("这次开机还没有记录", color = LocalGlass.current.ink, fontWeight = FontWeight.Bold, fontFamily = songti, fontSize = 18.sp)
    QuietPill("去说一件事", Modifier.fillMaxWidth(0.7f), onClick = onReturn)
  }
}

@Composable
internal fun Modifier.parcelTag(): Modifier {
  val gold = stationeryGold()
  val paper = sheetPaper()
  return drawBehind {
    val tip = 20.dp.toPx()
    val tag =
      Path().apply {
        moveTo(0f, center.y)
        lineTo(tip, 0f)
        lineTo(size.width, 0f)
        lineTo(size.width, size.height)
        lineTo(tip, size.height)
        close()
      }
    translate(top = 3.dp.toPx()) { drawPath(tag, Color.Black.copy(alpha = 0.09f)) }
    drawPath(tag, paper)
    drawCircle(gold, 4.dp.toPx(), Offset(tip, center.y), style = Stroke(1.dp.toPx()))
  }
}

internal fun PocketFile.canPreviewImage(): Boolean = ready && size in 1L..(20L * 1024 * 1024) && safeName.substringAfterLast('.').lowercase() in setOf("png", "jpg", "jpeg", "webp", "gif", "bmp")

@Composable
private fun WorkPrint(
  client: PocketWorkClient,
  file: PocketFile,
  session: String,
) {
  val cache = LocalContext.current.cacheDir
  val picture by produceState<ImageBitmap?>(null, file.sha, session) {
    value =
      try {
        withContext(Dispatchers.IO) {
          val copy = client.fetch(file, session, cache) {}
          try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(copy.path, bounds)
            val options = BitmapFactory.Options().apply { inSampleSize = (maxOf(bounds.outHeight, bounds.outWidth) / 192).coerceAtLeast(1) }
            BitmapFactory.decodeFile(copy.path, options)?.asImageBitmap()
          } finally {
            copy.delete()
            copy.parentFile?.delete()
          }
        }
      } catch (cancel: CancellationException) {
        throw cancel
      } catch (_: Exception) {
        null
      }
  }
  picture?.let {
    Image(
      it,
      null,
      Modifier
        .rotate(3f)
        .size(56.dp)
        .lift(Radii.paper)
        .background(sheetPaper())
        .padding(Space.XS),
      contentScale = ContentScale.Crop,
    )
  }
}
