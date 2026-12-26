package ai.openclaw.app.pinkie.ui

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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.FactCheck
import androidx.compose.material.icons.automirrored.outlined.MenuBook
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Forum
import androidx.compose.material.icons.outlined.MailOutline
import androidx.compose.material.icons.outlined.NorthEast
import androidx.compose.material.icons.outlined.Today
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp

private data class Starter(
  val title: String,
  val icon: ImageVector,
  val draft: String,
)

private val starters =
  listOf(
    Starter("消息摘要", Icons.Outlined.Forum, "汇总 QQ 未读消息，标出提到我、有截止时间和需要回复的内容。先拟回复，不发送。"),
    Starter("邮件待办", Icons.Outlined.MailOutline, "把今天需要我处理的邮件按截止时间排好，列出发件人、要做的事和原邮件。"),
    Starter("作品核对", Icons.AutoMirrored.Outlined.FactCheck, "对照比赛要求核对我的作品、文件名和附件，列出遗漏，拟好提交邮件给我看。"),
    Starter("今日安排", Icons.Outlined.Today, "把今天的课表、待办和截止时间合在一起，给我一份按时间排序的安排。"),
    Starter("整理下载", Icons.Outlined.FolderOpen, "按项目和文件类型整理下载文件夹，先给出分类方案和疑似重复项，不要移动或删除。"),
    Starter("复习提纲", Icons.AutoMirrored.Outlined.MenuBook, "根据我的课程资料，整理一份复习提纲，再出五道练习题。"),
  )

/** Quick actions only write an editable draft. Nothing is sent by choosing one. */
@Composable
internal fun DeskActions(
  onPick: (String) -> Unit,
  onSchedule: (() -> Unit)? = null,
) {
  Column(Modifier.fillMaxWidth()) {
    Text(if (onSchedule == null) "从这里开始" else "点一下放入草稿", style = MaterialTheme.typography.labelLarge, color = LocalGlass.current.inkSoft, modifier = Modifier.padding(10.dp))
    for (item in if (onSchedule == null) starters.take(3) else starters) {
      ActionLine(item.title, item.icon) { onPick(item.draft) }
    }
    if (onSchedule != null) {
      GroupLine()
      ActionLine("打开课表", Icons.Outlined.CalendarMonth, onSchedule)
    }
  }
}

@Composable
private fun ActionLine(
  title: String,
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
        .padding(horizontal = 10.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(14.dp),
  ) {
    Icon(icon, null, Modifier.size(21.dp), tint = MaterialTheme.colorScheme.primary)
    Text(title, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
    Icon(Icons.Outlined.NorthEast, null, Modifier.size(16.dp), tint = LocalGlass.current.inkSoft)
  }
}
