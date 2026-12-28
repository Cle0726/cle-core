package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.chat.ChatMessage
import ai.openclaw.app.pinkie.PhonePlaybook
import ai.openclaw.app.pinkie.captionOf
import ai.openclaw.app.pinkie.sentFiles
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

internal enum class ClipFilter(
  val title: String,
) {
  ALL("全部"),
  REPLIES("回复"),
  FILES("附件"),
  SAVED("流程"),
}

internal data class ChatClip(
  val id: String,
  val mine: Boolean,
  val text: String,
  val attachment: Boolean,
) {
  val author: String get() = if (mine) "我" else "Pinkie"

  fun matches(
    filter: ClipFilter,
    query: String,
  ): Boolean =
    text.contains(query.trim(), ignoreCase = true) &&
      when (filter) {
        ClipFilter.ALL -> true
        ClipFilter.REPLIES -> !mine
        ClipFilter.FILES -> attachment
        ClipFilter.SAVED -> false
      }
}

internal fun chatClip(message: ChatMessage): ChatClip? {
  val mine = message.role.equals("user", ignoreCase = true)
  if ((!mine && !message.role.equals("assistant", ignoreCase = true)) || !showsSomething(message)) return null
  val files = sentFiles(message)
  val line =
    captionOf(
      message.content
        .filter { it.type == "text" }
        .mapNotNull { it.text }
        .joinToString("\n")
        .trim(),
      files,
    )
  val count = message.content.count { it.type == "image" && it.base64 != null }
  val parts = listOf(if (mine) automaticNote(line) ?: line else line) + files + if (count > 0) listOf("图片 × $count") else emptyList()
  val text = parts.filter { it.isNotBlank() }.joinToString("\n")
  return if (text.isEmpty()) null else ChatClip(message.id, mine, text, count > 0 || files.isNotEmpty())
}

internal fun clipExport(
  clips: List<ChatClip>,
  ids: Set<String>,
): String = clips.filter { it.id in ids }.joinToString("\n\n") { it.author + "：\n" + it.text }

/** Snapshot this session on open. No model call, raw attachment bytes or cross-chat storage. */
@Composable
internal fun ClippingDesk(
  messages: List<ChatMessage>,
  saved: List<PhonePlaybook>,
  onPick: (String) -> Unit,
) {
  val clips = remember(messages) { messages.mapNotNull(::chatClip) }
  var tab by remember { mutableStateOf(ClipFilter.ALL) }
  val filter = if (tab == ClipFilter.SAVED && saved.isEmpty()) ClipFilter.ALL else tab
  var query by remember { mutableStateOf("") }
  var ids by remember { mutableStateOf(emptySet<String>()) }
  val matches = remember(clips, filter, query) { clips.asReversed().filter { it.matches(filter, query) } }
  val colors = LocalGlass.current
  val focus = LocalFocusManager.current
  Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
    Row(Modifier.background(colors.cell, CircleShape).padding(3.dp)) {
      for (mode in ClipFilter.entries) {
        if (mode == ClipFilter.SAVED && saved.isEmpty()) continue
        Text(
          mode.title,
          modifier =
            Modifier
              .weight(1f)
              .clip(CircleShape)
              .background(if (mode == filter) colors.glassFallback else colors.cell)
              .semantics { selected = mode == filter }
              .clickable {
                focus.clearFocus()
                tab = mode
              }.padding(vertical = 12.dp),
          textAlign = androidx.compose.ui.text.style.TextAlign.Center,
          color = colors.ink,
          style = MaterialTheme.typography.labelLarge,
        )
      }
    }
    if (filter == ClipFilter.SAVED) {
      Text("自己保存的流程 · 点按放入草稿", color = colors.inkSoft, style = MaterialTheme.typography.bodySmall)
      LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items(saved) { flow ->
          Text(
            flow.title,
            Modifier
              .fillMaxWidth()
              .clip(Radii.cell)
              .background(colors.cell)
              .clickable { onPick(flow.draft) }
              .padding(14.dp),
            color = colors.ink,
          )
        }
      }
    } else {
      SearchLine(query, "搜本次对话或文件名") { query = it }
      if (filter == ClipFilter.FILES) Text("分享时只包含附件名", color = colors.inkSoft, style = MaterialTheme.typography.bodySmall)
      LazyColumn(
        Modifier
          .weight(1f, fill = false)
          .fillMaxWidth()
          .then(if (matches.isEmpty()) Modifier else Modifier.letterPaper().padding(horizontal = Space.L)),
      ) {
        if (matches.isEmpty()) {
          item { DeskBlank(if (clips.isEmpty()) "还没有可摘录的对话" else "没有匹配的消息", PocketGlyph.MenuBook) }
        }
        itemsIndexed(matches) { index, clip ->
          if (index > 0) StitchLine()
          val marked = clip.id in ids
          Column(
            Modifier
              .fillMaxWidth()
              .background(if (marked) colors.primary.copy(alpha = 0.05f) else sheetPaper())
              .semantics { selected = marked }
              .clickable {
                focus.clearFocus()
                ids = if (marked) ids - clip.id else ids + clip.id
              }.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
          ) {
            Text((if (marked) "✓  " else "○  ") + clip.author, color = if (marked) MaterialTheme.colorScheme.primary else colors.inkSoft, style = MaterialTheme.typography.labelLarge)
            Text(clip.text, fontFamily = songti, color = colors.ink, style = MaterialTheme.typography.bodyMedium, maxLines = if (marked) Int.MAX_VALUE else 3, overflow = TextOverflow.Ellipsis)
          }
        }
      }
      if (ids.isNotEmpty()) ClipBar(clips, ids) { ids = emptySet() }
    }
  }
}

@Composable
private fun ClipBar(
  clips: List<ChatClip>,
  ids: Set<String>,
  clear: () -> Unit,
) {
  val context = LocalContext.current
  val output = remember(clips, ids) { clipExport(clips, ids) }
  var copied by remember(ids) { mutableStateOf(false) }

  fun export(copy: Boolean) {
    // Keep both the clipboard transaction and the chooser intent below Binder's limit.
    if (output.length > 100_000) {
      Toast.makeText(context, "文字过长，请分批摘录", Toast.LENGTH_SHORT).show()
      return
    }
    if (copy) {
      val clipboard = context.getSystemService(ClipboardManager::class.java) ?: return
      clipboard.setPrimaryClip(ClipData.newPlainText("对话摘录", output))
      copied = true
    } else {
      val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, output)
      context.startActivity(Intent.createChooser(send, "分享摘录"))
    }
  }
  Row(Modifier.fillMaxWidth().padding(bottom = Space.S), horizontalArrangement = Arrangement.spacedBy(Space.S), verticalAlignment = Alignment.CenterVertically) {
    TextButton(onClick = clear) { Text("清空") }
    QuietPill("分享 " + ids.size + " 条", Modifier.weight(1f)) { export(false) }
    SealButton(if (copied) "好了" else "复制", "复制", true) { export(true) }
  }
}
