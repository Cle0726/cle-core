package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.pinkie.PhonePlaybook
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

private data class Starter(
  val title: String,
  val subtitle: String,
  val icon: ImageVector,
  val draft: String,
)

private val starters =
  listOf(
    Starter(
      "QQ 未读与回复",
      "核对未读、@我与截止时间，边查边报",
      PocketGlyph.Forum,
      "先告诉我已开始，再打开电脑上的 QQ 汇总未读消息，标出提到我、有截止时间和需要回复的内容；按我的授权设置决定先拟回复还是直接回复并核验结果。",
    ),
    Starter(
      "学习通任务点与考试",
      "复用已登录浏览器核查任务点与测验",
      PocketGlyph.MenuBook,
      "先用保留登录态的浏览器检查学习通里的未完成任务点、作业和考试截止时间，边查边回报进度，能自动推进的直接推进，遇到验证码或需要我确认提交时停下提醒我。",
    ),
    Starter(
      "作品核对与提交",
      "核对成品与附件，整理或提交邮件",
      PocketGlyph.FactCheck,
      "对照比赛或作业要求核对我的作品、文件名和附件是否齐备，列出遗漏；齐备后按我的授权设置拟好或直接通过邮箱提交，并回查发件箱确认。",
    ),
    Starter(
      "邮件待办",
      "按截止时间排好今天要处理的邮件",
      PocketGlyph.MailOutline,
      "把今天需要我处理的邮件按截止时间排好，列出发件人、要做的事和原邮件。",
    ),
    Starter(
      "今日安排",
      "合并课表、通知与截止时间",
      PocketGlyph.CalendarMonth,
      "把今天的课表、待办和截止时间合在一起，给我一份按时间排序的安排。",
    ),
    Starter(
      "整理下载",
      "按项目和类型分类，防误删",
      PocketGlyph.FolderOpen,
      "按项目和文件类型整理下载文件夹，先给出分类方案和疑似重复项，不要移动或删除。",
    ),
  )

/** Quick actions only write an editable draft. Nothing is sent by choosing one. */
@Composable
internal fun DeskActions(
  onPick: (String) -> Unit,
  saved: List<PhonePlaybook> = emptyList(),
  onSchedule: (() -> Unit)? = null,
) {
  Column(Modifier.fillMaxWidth()) {
    Text(if (onSchedule == null) "从这里开始" else "可复用操作流程 · 点一下放入草稿", style = MaterialTheme.typography.labelLarge, color = LocalGlass.current.inkSoft, modifier = Modifier.padding(10.dp))
    for (item in if (onSchedule == null) starters.take(3) else starters) {
      ActionLine(item.title, item.subtitle.takeIf { onSchedule != null }, item.icon) { onPick(item.draft) }
    }
    if (onSchedule != null && saved.isNotEmpty()) {
      GroupLine()
      Text("电脑已存流程", style = MaterialTheme.typography.labelLarge, color = LocalGlass.current.inkSoft, modifier = Modifier.padding(10.dp))
      for (flow in saved) {
        ActionLine(flow.title, flow.subtitle.takeIf { it.isNotBlank() }, PocketGlyph.AutoAwesome) { onPick(flow.draft) }
      }
    }
    if (onSchedule != null) {
      GroupLine()
      ActionLine("打开课表", null, PocketGlyph.CalendarMonth, onSchedule)
    }
  }
}

@Composable
private fun ActionLine(
  title: String,
  subtitle: String?,
  icon: ImageVector,
  action: () -> Unit,
) {
  val press = remember { MutableInteractionSource() }
  Row(
    modifier =
      Modifier
        .fillMaxWidth()
        .heightIn(min = 52.dp)
        .jelly(press, down = 0.96f)
        .clip(Radii.cell)
        .clickable(interactionSource = press, indication = LocalIndication.current, onClick = action)
        .padding(horizontal = 10.dp, vertical = 6.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(14.dp),
  ) {
    Icon(icon, null, Modifier.size(21.dp), tint = MaterialTheme.colorScheme.primary)
    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
      Text(title, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
      if (!subtitle.isNullOrBlank()) {
        Text(subtitle, style = MaterialTheme.typography.bodySmall, color = LocalGlass.current.inkSoft, maxLines = 1, overflow = TextOverflow.Ellipsis)
      }
    }
    Icon(PocketGlyph.NorthEast, null, Modifier.size(16.dp), tint = LocalGlass.current.inkSoft)
  }
}
