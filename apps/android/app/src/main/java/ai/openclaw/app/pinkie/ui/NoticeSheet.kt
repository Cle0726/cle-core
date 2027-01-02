package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.FileReaderText
import ai.openclaw.app.pinkie.LocalNotice
import ai.openclaw.app.pinkie.PinkieException
import ai.openclaw.app.pinkie.timetable.Timetable
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun NoticeSheet(
  app: NodeApp,
  timetable: Timetable,
  draft: String,
  behind: HazeState,
  onClose: () -> Unit,
) {
  val owner = remember { app.phoneData }
  val scope = rememberCoroutineScope()
  var reading by remember { mutableStateOf(false) }
  var source by remember { mutableStateOf<String?>(null) }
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
          val text =
            withContext(Dispatchers.IO) {
              if (uri.scheme != "content") throw PinkieException("请选择文字文件。")
              app.contentResolver.openInputStream(uri)?.use(LocalNotice::read) ?: throw PinkieException("没能打开文件。")
            }
          opened(text)
        } catch (cancelled: CancellationException) {
          throw cancelled
        } catch (error: Exception) {
          problem = (error as? PinkieException)?.message ?: "没能打开文件，请重新选择。"
        } finally {
          reading = false
        }
      }
    }

  val heading =
    when {
      source != null -> "核对通知"
      pages.isNotEmpty() -> "读文件"
      else -> "常用工具"
    }
  GlassSheet(behind, onClose, heading, letter = true) {
    val wide = Modifier.fillMaxWidth()
    val ink = LocalGlass.current
    val scroll = rememberScrollState()
    LaunchedEffect(heading, page) { scroll.scrollTo(0) }
    Column(wide.verticalScroll(scroll), verticalArrangement = Arrangement.spacedBy(10.dp)) {
      val text = source
      if (text == null && pages.isNotEmpty()) {
        val matches =
          remember(pages, needle) {
            pages.indices.filter { pages[it].contains(needle.trim(), ignoreCase = true) }
          }
        GlassField(needle, {
          needle = it.take(80)
          page = 0
          problem = null
        }, "在文件中查找")
        val index = matches.getOrNull(page)
        if (index == null) {
          Text("这份文件里没找到，换个词试试。", color = ink.inkSoft)
        } else {
          val excerpt = pages[index]
          Row(wide, horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = { page-- }, enabled = page > 0) { Text("上一页") }
            Text("第 ${index + 1} / ${pages.size} 页", color = ink.inkSoft)
            TextButton(onClick = { page++ }, enabled = page < matches.lastIndex) { Text("下一页") }
          }
          SelectionContainer {
            Text(excerpt, modifier = wide.letterPaper(airmail = true).padding(14.dp), color = ink.ink)
          }
          QuietPill("用这页核对课表和提醒", wide) { reviewPage(excerpt) }
          GlassField(question, { if (it.length <= 200) question = it }, "想问什么？留空就总结这页")
          Text("阅读和查找只在本机。点发送会把这整页和问题交给在线模型，问答保留在聊天里。", style = MaterialTheme.typography.bodySmall, color = ink.inkSoft)
          MainPill("发送这一页给碧琪", wide, enabled = excerpt.isNotBlank()) {
            if (app.phoneData === owner && app.directChat.askFile(excerpt, question.ifBlank { "总结这页的要点" })) {
              onClose()
            } else {
              problem = "没有发送，请等当前回复结束后再试。"
            }
          }
        }
      } else if (text == null) {
        Text("在手机上查找文字、核对课表，也可以选一页问碧琪。打开文件不会自动发送。", color = ink.ink)
        MainPill("选择手机文件", wide, busy = reading) {
          try {
            picker.launch(arrayOf("text/plain", "text/markdown", "text/csv", "text/tab-separated-values"))
          } catch (_: android.content.ActivityNotFoundException) {
            problem = "找不到文件选择器，请把通知粘贴到聊天输入框。"
          }
        }
        QuietPill("用输入框里的文字", wide, enabled = !reading && draft.isNotBlank()) {
          if (draft.toByteArray().size > LocalNotice.LIMIT) {
            problem = "请只粘贴 64 KB 以内的通知片段。"
          } else {
            opened(draft.trim())
          }
        }
        Text("支持 UTF-8 的 TXT、Markdown、CSV 和 TSV，最多 64 KB。表格以文字显示。", style = MaterialTheme.typography.bodySmall, color = ink.inkSoft)
      } else {
        val review = remember(timetable, time) { LocalNotice.review(timetable, time) }
        val clean = title.trim()
        val canUse = review != null && clean.isNotBlank() && clean.length <= 80
        val locked = saved || sent || preview
        Column(wide.letterPaper(airmail = true).padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
          Text(text.take(500), maxLines = 5, color = ink.inkSoft, style = MaterialTheme.typography.bodySmall)
          Text(review?.check ?: "请填写开始时间，例如 2027-09-08 15:00", color = ink.ink)
        }
        if (locked) {
          Text("$clean · $time", color = ink.ink)
        } else {
          GlassField(title, { title = it.take(80) }, "活动名称")
          GlassField(time, { time = it }, "年-月-日 时:分（本地时间）")
        }
        if (saved) {
          Text("已保存，可在「待办」中查看或修改。", color = ink.ink)
        } else if (!preview) {
          Row(wide, horizontalArrangement = Arrangement.SpaceBetween) {
            for (m in listOf(0, 10, 30, 60)) {
              TextButton(onClick = { minutes = m }) {
                val label = if (m == 0) "不提醒" else "$m 分"
                Text(if (m == minutes) "✓ $label" else label)
              }
            }
          }
          Text("“明天”等按手机今天的日期推算，请核对。只检查开始时刻，待办按现有设置同步。", style = MaterialTheme.typography.bodySmall, color = ink.inkSoft)
          MainPill(if (minutes == 0) "确认加入待办" else "确认添加 · 提前 $minutes 分钟提醒", wide, enabled = canUse) {
            if (!saved && review != null && owner === app.phoneData) {
              try {
                val reminders = review.reminder(minutes, System.currentTimeMillis())
                val receipt = owner.todos.add(clean, review.due, timed = true, remind = reminders)
                saved = true
                problem = if (receipt.before == null) null else "已有同名同时间的待办，沿用原提醒，没有重复添加。"
              } catch (e: Exception) {
                problem = (e as? PinkieException)?.message ?: "没有保存，请稍后再试。"
              }
            }
          }
        }
        if (sent) {
          Text("已请求电脑整理，回到聊天看进度。", color = ink.ink)
        } else if (preview) {
          Text("只发送以下内容，不附原文或课表：", color = ink.inkSoft)
          Text(LocalNotice.brief(clean, time), color = ink.ink)
          MainPill("发送给电脑", wide) {
            if (!sent && owner === app.phoneData) {
              problem = app.directChat.sendNotice(clean, time)
              sent = problem == null
            }
          }
          QuietPill("返回", wide) {
            preview = false
            problem = null
          }
        } else {
          QuietPill("交给电脑整理文档…", wide, enabled = canUse) {
            preview = true
            problem = null
          }
        }
      }
      if (source != null && !preview && !sent && !saved) {
        QuietPill("返回原文", wide) {
          source = null
          problem = null
        }
      }
      problem?.let { Text(it, color = MaterialTheme.colorScheme.error) }
      QuietPill(if (saved || sent) "完成" else "取消", wide, onClick = onClose)
    }
  }
}
