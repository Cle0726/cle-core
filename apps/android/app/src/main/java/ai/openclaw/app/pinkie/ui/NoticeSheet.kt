package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.FileReaderText
import ai.openclaw.app.pinkie.LocalAction
import ai.openclaw.app.pinkie.LocalNotice
import ai.openclaw.app.pinkie.PinkieException
import ai.openclaw.app.pinkie.SelectedFile
import ai.openclaw.app.pinkie.Selection
import ai.openclaw.app.pinkie.recentPapers
import ai.openclaw.app.pinkie.timetable.Timetable
import android.content.Intent
import android.provider.CalendarContract
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.chrisbanes.haze.HazeState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable
internal fun NoticeSheet(
  app: NodeApp,
  timetable: Timetable,
  draft: String,
  behind: HazeState,
  onClose: () -> Unit,
) {
  val owner = remember { app.phoneData }
  val calendar = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { }
  val viewer = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { }
  val scope = rememberCoroutineScope()
  var reading by remember { mutableStateOf(false) }
  val state by app.directChat.state.collectAsState()
  val papers = remember(state.messages) { recentPapers(state.messages) }
  var paperId by remember { mutableStateOf<String?>(null) }
  var allPapers by remember { mutableStateOf(false) }
  val paper = papers.firstOrNull { it.id == paperId }
  var source by remember { mutableStateOf<String?>(null) }
  var outline by remember { mutableStateOf<String?>(null) }
  var pages by remember { mutableStateOf(emptyList<String>()) }
  var needle by remember { mutableStateOf("") }
  var page by remember { mutableIntStateOf(0) }
  var question by remember { mutableStateOf("") }
  var problem by remember { mutableStateOf<String?>(null) }
  var title by remember { mutableStateOf("") }
  var time by remember { mutableStateOf("") }
  var minutes by remember { mutableIntStateOf(30) }
  var saved by remember { mutableStateOf(false) }
  var sent by remember { mutableStateOf(false) }
  var asking by remember { mutableStateOf(false) }
  var searching by remember { mutableStateOf(false) }
  var expanded by remember { mutableStateOf(false) }
  var preview by remember { mutableStateOf(false) }
  LaunchedEffect(app.phoneData) { if (app.phoneData !== owner) onClose() }

  fun opened(text: String) {
    if (app.phoneData !== owner) return
    pages = FileReaderText.pages(text)
    problem = null
  }

  fun reviewPage(text: String) {
    source = text
    // A one-line notice can contain the entire private body. Never prefill it as a title.
    val first = text.substringBefore('\n', "").trim()
    title = first.takeIf { it.length <= 24 }.orEmpty()
    time = LocalNotice.suggest(text)
    problem = null
  }

  val picker =
    rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
      if (uri == null || app.phoneData !== owner) return@rememberLauncherForActivityResult
      reading = true
      scope.launch {
        try {
          val selected = SelectedFile.read(app.contentResolver, uri, app.cacheDir)
          if (app.phoneData !== owner) return@launch
          when (selected) {
            is Selection.Text -> opened(selected.content)
            is Selection.Preview -> {
              val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, selected.mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
              viewer.launch(Intent.createChooser(intent, "打开文件"))
              problem = null
            }
          }
        } catch (cancelled: CancellationException) {
          throw cancelled
        } catch (error: Exception) {
          problem = (error as? PinkieException)?.message ?: "没能打开文件，请重新选择。"
        } finally {
          reading = false
        }
      }
    }

  val reader = source == null && outline == null && pages.isNotEmpty()
  val heading =
    when {
      paper != null -> paper.paper.name
      outline != null -> "整理提纲"
      preview -> "整理成通知"
      sent -> "已提交"
      saved -> "待办"
      source != null -> "日程"
      reader -> "读文件"
      else -> "打开"
    }
  val haptics = LocalHapticFeedback.current

  fun back() {
    problem = null
    when {
      paperId != null -> paperId = null
      outline != null -> {
        outline = null
        expanded = false
      }
      preview -> {
        preview = false
        expanded = false
      }
      saved || sent -> onClose()
      source != null -> source = null
      asking -> asking = false
      searching -> {
        searching = false
        needle = ""
        page = 0
      }
      else -> {
        pages = emptyList()
        page = 0
        question = ""
      }
    }
  }

  // This letter supplies its own compact heading and inline navigation.
  GlassSheet(behind, onClose, "", letter = true) {
    val wide = Modifier.fillMaxWidth()
    val ink = LocalGlass.current
    val scroll = rememberScrollState()
    LaunchedEffect(heading, page) { scroll.scrollTo(0) }
    Row(wide, horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
      if (paper != null || preview || (pages.isNotEmpty() && !saved && !sent)) {
        IconButton(onClick = ::back) { Icon(PocketGlyph.KeyboardArrowLeft, "返回", tint = ink.ink) }
      } else {
        androidx.compose.foundation.layout
          .Spacer(Modifier.size(48.dp))
      }
      Text(heading, fontFamily = songti, fontWeight = FontWeight.SemiBold, color = ink.ink)
      if (reader) {
        IconButton(onClick = {
          searching = !searching
          needle = ""
          page = 0
          problem = null
        }) {
          if (searching) {
            Icon(PocketGlyph.Close, "收起查找", tint = ink.inkSoft)
          } else {
            Canvas(Modifier.size(21.dp).semantics { contentDescription = "查找" }) {
              drawCircle(ink.inkSoft, 6.dp.toPx(), Offset(9.dp.toPx(), 9.dp.toPx()), style = Stroke(1.6.dp.toPx()))
              drawLine(ink.inkSoft, Offset(13.dp.toPx(), 13.dp.toPx()), Offset(19.dp.toPx(), 19.dp.toPx()), 1.6.dp.toPx())
            }
          }
        }
      } else {
        IconButton(onClick = onClose) { Icon(PocketGlyph.Close, "关闭", tint = ink.inkSoft) }
      }
    }
    Column(wide.verticalScroll(scroll).animateContentSize(Motion.travel()).padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
      val selected = outline
      if (paper != null) {
        ComputerPaperRow(
          paper,
          onRevise = { entry, change ->
            if (owner !== app.phoneData) "对话已切换" else app.directChat.sendRevision(entry, change).also { if (it == null) onClose() }
          },
          embedded = true,
        )
      } else if (selected != null) {
        val prompt = remember(selected) { FileReaderText.outline(selected) }
        SelectionContainer {
          Text(selected, fontFamily = songti, fontSize = 16.sp, lineHeight = 30.sp, color = ink.ink)
        }
        if (prompt == null) {
          Text("这页含有无法发送的字符。", color = ink.inkSoft)
        } else {
          TextButton(onClick = { expanded = !expanded }, modifier = wide) {
            Text("仅本页 · 电脑与在线模型", Modifier.weight(1f))
            Icon(if (expanded) PocketGlyph.KeyboardArrowUp else PocketGlyph.KeyboardArrowDown, null)
          }
          if (expanded) Text(prompt, color = ink.inkSoft)
          MainPill("发送给电脑", wide) {
            if (!sent && owner === app.phoneData) {
              problem = app.directChat.sendOutline(selected)
              if (problem == null) {
                sent = true
                onClose()
              }
            }
          }
        }
      } else if (reader) {
        val matches = remember(pages, needle) { pages.indices.filter { pages[it].contains(needle.trim(), ignoreCase = true) } }
        if (searching) {
          GlassField(needle, {
            needle = it.take(80)
            page = 0
            problem = null
          }, "查找")
        }
        val index = matches.getOrNull(page)
        if (index == null) {
          Text("没有匹配项", color = ink.inkSoft)
        } else {
          val excerpt = pages[index]

          fun flip(delta: Int) {
            if (page + delta !in matches.indices) return
            page += delta
            problem = null
            haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
          }
          AnimatedContent(
            targetState = index,
            transitionSpec = {
              val direction = if (targetState > initialState) 1 else -1
              (slideInHorizontally(Motion.travel()) { direction * it / 8 } + fadeIn(Motion.fade())) togetherWith fadeOut(Motion.fade())
            },
            label = "read page",
          ) { number ->
            val content = pages.getOrNull(number).orEmpty()
            val first = content.substringBefore('\n', "").trim().takeIf { number == 0 && it.length in 1..24 }
            SelectionContainer {
              Column(
                wide.padding(horizontal = 4.dp, vertical = 10.dp).pointerInput(index, needle) {
                  var drag = 0f
                  detectHorizontalDragGestures(
                    onDragStart = { drag = 0f },
                    onDragEnd = { if (kotlin.math.abs(drag) > 56.dp.toPx()) flip(if (drag < 0) 1 else -1) },
                  ) { _, amount -> drag += amount }
                },
                verticalArrangement = Arrangement.spacedBy(14.dp),
              ) {
                if (first != null) Text(first, fontFamily = songti, fontSize = 24.sp, color = ink.ink)
                Text(if (first == null) content else content.substringAfter('\n'), fontFamily = songti, fontSize = 16.sp, lineHeight = 30.sp, color = ink.ink)
              }
            }
          }
          if (pages.size > 1) {
            Row(wide, horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
              IconButton(onClick = { flip(-1) }, enabled = page > 0) { Icon(PocketGlyph.KeyboardArrowLeft, "上一页") }
              Text("${index + 1}  /  ${pages.size}", style = MaterialTheme.typography.bodySmall, color = ink.inkSoft)
              IconButton(onClick = { flip(1) }, enabled = page < matches.lastIndex) { Icon(PocketGlyph.KeyboardArrowRight, "下一页") }
            }
          }
          if (asking) {
            Row(wide, horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
              GlassField(question, { if (it.length <= 200) question = it }, "问碧琪…", Modifier.weight(1f))
              MainPill(if (question.isBlank()) "总结本页" else "发送", enabled = excerpt.isNotBlank()) {
                if (app.phoneData === owner && app.directChat.askFile(excerpt, question.ifBlank { "总结这页的要点" })) {
                  onClose()
                } else {
                  problem = "正在阅读，请稍后再试"
                }
              }
            }
            Text("本页发给在线模型 · 问答保留在聊天", style = MaterialTheme.typography.bodySmall, color = ink.inkSoft)
          } else {
            BoxWithConstraints(wide) {
              val compact = maxWidth < 268.dp * LocalDensity.current.fontScale.coerceAtLeast(1f)
              Column(wide, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(wide, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                  QuietPill("日程", Modifier.weight(1f)) { reviewPage(excerpt) }
                  QuietPill("提纲", Modifier.weight(1f), enabled = excerpt.isNotBlank()) {
                    expanded = false
                    problem = null
                    outline = excerpt
                  }
                  if (!compact) MainPill("问碧琪", Modifier.weight(1.3f)) { asking = true }
                }
                if (compact) MainPill("问碧琪", wide) { asking = true }
              }
            }
          }
        }
      } else if (source == null) {
        MainPill("选择文件", wide, busy = reading) {
          try {
            picker.launch(SelectedFile.types)
          } catch (_: android.content.ActivityNotFoundException) {
            problem = "无法选文件，可用输入框文字"
          }
        }
        if (draft.isNotBlank()) {
          QuietPill("使用输入框文字", wide, enabled = !reading) {
            if (draft.toByteArray().size > LocalNotice.LIMIT) problem = "文字超过 64 KB" else opened(draft.trim())
          }
        }
        Text("文本 · Word · Excel · PDF · 图片", color = ink.inkSoft, style = MaterialTheme.typography.bodySmall, modifier = Modifier.align(Alignment.CenterHorizontally))
        if (papers.isNotEmpty()) {
          Row(wide, verticalAlignment = Alignment.CenterVertically) {
            Text("最近文档", Modifier.weight(1f), fontFamily = songti, color = ink.inkSoft)
            if (papers.size > 3) TextButton(onClick = { allPapers = !allPapers }) { Text(if (allPapers) "收起" else "全部") }
          }
          Column {
            (if (allPapers) papers else papers.take(3)).forEach { entry ->
              Row(
                wide
                  .clickable(enabled = !reading) {
                    problem = null
                    paperId = entry.id
                  }.padding(vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
              ) {
                Text(
                  entry.paper.content
                    .lineSequence()
                    .first(),
                  Modifier.weight(1f),
                  maxLines = 1,
                  overflow = TextOverflow.Ellipsis,
                  fontFamily = songti,
                  color = ink.ink,
                )
                Text(entry.paper.name, style = MaterialTheme.typography.bodySmall, color = ink.inkSoft)
                Icon(PocketGlyph.KeyboardArrowRight, null, Modifier.size(16.dp), tint = ink.inkSoft)
              }
            }
          }
        }
      } else {
        val review = remember(timetable, time) { LocalNotice.review(timetable, time) }
        val clean = title.trim()
        val canUse = review != null && clean.isNotBlank() && clean.length <= 80
        if (preview) {
          Text(clean, fontFamily = songti, fontSize = 24.sp, color = ink.ink)
          Text(time, color = ink.inkSoft)
          TextButton(onClick = { expanded = !expanded }, modifier = wide) {
            Text("查看发送内容", Modifier.weight(1f))
            Icon(if (expanded) PocketGlyph.KeyboardArrowUp else PocketGlyph.KeyboardArrowDown, null)
          }
          if (expanded) Text(LocalNotice.brief(clean, time), color = ink.inkSoft)
          MainPill("发送给电脑", wide, enabled = canUse) {
            if (!sent && owner === app.phoneData) {
              problem = app.directChat.sendNotice(clean, time)
              sent = problem == null
              if (sent) preview = false
            }
          }
        } else {
          if (sent || saved) {
            Text(if (sent) "已请求整理" else "已加入待办", color = ink.ok, fontSize = 20.sp)
            Text("$clean · $time", color = ink.ink)
            MainPill("完成", wide, onClick = onClose)
          } else {
            GlassField(title, { title = it.take(80) }, "活动名称")
            GlassField(time, { time = it }, "年-月-日 时:分")
            Text(review?.check ?: "例如 2027-09-08 15:00", color = if (review?.check == "开始时无课") ink.ok else ink.inkSoft)
            Text("提前提醒", color = ink.inkSoft, style = MaterialTheme.typography.bodySmall)
            Row(wide.background(ink.cell, CircleShape), horizontalArrangement = Arrangement.SpaceEvenly) {
              for (m in listOf(0, 10, 30, 60)) {
                TextButton(onClick = {
                  if (minutes != m) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                  minutes = m
                  problem = null
                }, modifier = Modifier.weight(1f).background(if (m == minutes) ink.picked else androidx.compose.ui.graphics.Color.Transparent, CircleShape)) {
                  Text(if (m == 0) "无" else "$m 分", color = if (m == minutes) ink.primary else ink.inkSoft)
                }
              }
            }
            MainPill("加入待办", wide, enabled = canUse) {
              if (!saved && review != null && owner === app.phoneData) {
                try {
                  val action = LocalAction()
                  val added = action.saveNotice(owner.todos, clean, review, minutes)
                  saved = true
                  problem = if (added) null else "已有待办，保留原提醒"
                  app.directChat.reportLocal(action.id, "加入待办：$clean", problem ?: "已加入待办 · $time")
                  haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                } catch (e: Exception) {
                  problem = (e as? PinkieException)?.message ?: "未能保存"
                }
              }
            }
          }
          if (!sent) {
            TextButton(onClick = {
              if (owner !== app.phoneData || review == null) return@TextButton
              try {
                val action = LocalAction()
                val event = action.calendar(clean, review)
                val intent =
                  Intent(Intent.ACTION_INSERT, CalendarContract.Events.CONTENT_URI)
                    .putExtra(CalendarContract.Events.TITLE, event.title)
                    .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, event.begin)
                    .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, event.end)
                calendar.launch(intent)
                // Calendar apps do not reliably report whether the user saved the event.
                app.directChat.reportLocal(action.id, "日历：$clean", "已交给系统日历，请在日历中确认。")
                problem = null
              } catch (error: Exception) {
                problem = (error as? PinkieException)?.message ?: "未找到可用的日历。"
              }
            }, modifier = wide, enabled = canUse) {
              Text("在日历中打开")
            }
            TextButton(onClick = {
              preview = true
              problem = null
            }, modifier = wide, enabled = canUse) {
              Icon(PocketGlyph.DesktopWindows, null, Modifier.size(18.dp))
              Text("电脑整理成文档", Modifier.padding(start = 8.dp))
            }
          }
        }
      }
      problem?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    }
  }
}
