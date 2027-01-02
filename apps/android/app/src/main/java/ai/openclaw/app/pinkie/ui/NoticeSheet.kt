package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.NodeApp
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

  GlassSheet(behind, onClose, if (source == null) "常用工具" else "核对通知", letter = true) {
    val wide = Modifier.fillMaxWidth()
    val ink = LocalGlass.current
    Column(wide.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
      val text = source
      if (text == null) {
        Text("选一份通知，核对开始时间和课表。原文只在手机上读取。", color = ink.ink)
        MainPill("选择手机文件", wide, busy = reading) {
          try {
            picker.launch(arrayOf("text/plain", "text/markdown"))
          } catch (_: android.content.ActivityNotFoundException) {
            problem = "找不到文件选择器，请把通知粘贴到聊天输入框。"
          }
        }
        QuietPill("用输入框里的通知", wide, enabled = !reading && draft.isNotBlank()) {
          if (draft.toByteArray().size > LocalNotice.LIMIT) {
            problem = "请只粘贴 64 KB 以内的通知片段。"
          } else {
            opened(draft.trim())
          }
        }
        Text("支持 UTF-8 文本，最多 64 KB。图片和其他文件可从电脑对话发送。", style = MaterialTheme.typography.bodySmall, color = ink.inkSoft)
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
          Text("只核对开始时刻。保存的待办会按现有设置同步。", style = MaterialTheme.typography.bodySmall, color = ink.inkSoft)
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
      problem?.let { Text(it, color = MaterialTheme.colorScheme.error) }
      QuietPill(if (saved || sent) "完成" else "取消", wide, onClick = onClose)
    }
  }
}
