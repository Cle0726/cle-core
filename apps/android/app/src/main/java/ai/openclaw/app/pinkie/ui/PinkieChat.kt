package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.chat.ChatMessage
import ai.openclaw.app.chat.ChatOutboxItem
import ai.openclaw.app.chat.ChatOutboxStatus
import ai.openclaw.app.chat.ChatPendingToolCall
import ai.openclaw.app.pinkie.PinkieCard
import ai.openclaw.app.ui.chat.ChatMarkdown
import ai.openclaw.app.ui.chat.ChatTimelineItem
import ai.openclaw.app.ui.chat.PendingAttachment
import ai.openclaw.app.ui.chat.buildChatTimeline
import ai.openclaw.app.ui.chat.chatTimelineItemKey
import ai.openclaw.app.ui.chat.loadSizedImageAttachment
import ai.openclaw.app.ui.chat.outboxItemsForSession
import ai.openclaw.app.ui.chat.rememberBase64ImageState
import ai.openclaw.app.ui.chat.rememberChatReaderScrollController
import ai.openclaw.app.ui.chat.resolveInitialChatLoadSessionKey
import ai.openclaw.app.ui.chat.toOutgoingAttachment
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.InputChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException

@Composable
internal fun ChatPane(
  viewModel: MainViewModel,
  cards: List<PinkieCard>,
  onOpenCard: (PinkieCard) -> Unit,
  modifier: Modifier = Modifier,
) {
  val sessionKey by viewModel.chatSessionKey.collectAsState()
  val mainKey by viewModel.mainSessionKey.collectAsState()
  val approvals by viewModel.execApprovals.collectAsState()
  val error by viewModel.chatError.collectAsState()
  LaunchedEffect(Unit) {
    resolveInitialChatLoadSessionKey(sessionKey, mainKey)?.let(viewModel::loadChat)
    viewModel.refreshChatSessions(limit = 100)
  }
  Column(modifier = modifier.fillMaxWidth()) {
    Messages(viewModel = viewModel, sessionKey = sessionKey, mainKey = mainKey, modifier = Modifier.weight(1f))
    Column(modifier = Modifier.padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
      approvals.take(2).forEach { request -> CommandStrip(request) { viewModel.resolveExecApproval(request.id, it) } }
      cards.take(3).forEach { card -> CardStrip(card) { onOpenCard(card) } }
      if (cards.size > 3) Text("还有 ${cards.size - 3} 件等你", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
      if (!error.isNullOrBlank()) Problem("这条没有完成，请重试。")
    }
    Composer(viewModel)
  }
}

@Composable
private fun Messages(
  viewModel: MainViewModel,
  sessionKey: String,
  mainKey: String,
  modifier: Modifier = Modifier,
) {
  val messages by viewModel.chatMessages.collectAsState()
  val loading by viewModel.chatHistoryLoading.collectAsState()
  val running by viewModel.pendingRunCount.collectAsState()
  val tools by viewModel.chatPendingToolCalls.collectAsState()
  val streaming by viewModel.chatStreamingAssistantText.collectAsState()
  val outbox by viewModel.chatOutboxItems.collectAsState()
  val timeline =
    remember(messages, running, tools, streaming, outbox, sessionKey, mainKey) {
      buildChatTimeline(messages, running, tools, streaming, outboxItemsForSession(outbox, sessionKey, mainKey))
    }
  val reader = rememberChatReaderScrollController(sessionKey = sessionKey, timeline = timeline, historyLoading = loading)
  Box(modifier = modifier.fillMaxWidth()) {
    LazyColumn(
      state = reader.listState,
      reverseLayout = true,
      modifier = Modifier.fillMaxSize(),
      verticalArrangement = Arrangement.spacedBy(12.dp),
      contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp),
    ) {
      items(timeline.items, key = ::chatTimelineItemKey) { item ->
        when (item) {
          is ChatTimelineItem.Message -> MessageRow(item.message)
          is ChatTimelineItem.StreamingAssistant -> PinkieText(item.text, streaming = true)
          is ChatTimelineItem.PendingTools -> Working(toolLabel(item.toolCalls))
          is ChatTimelineItem.OutboxCommand -> OutboxRow(item.item, onRetry = { viewModel.retryChatOutboxCommand(item.item.id) }, onDelete = { viewModel.deleteChatOutboxCommand(item.item.id) })
          // The tool row already says what is going on.
          ChatTimelineItem.Thinking -> if (tools.isEmpty() && streaming.isNullOrBlank()) Working("正在想")
        }
      }
    }
    if (timeline.items.isEmpty()) {
      if (loading) {
        CircularProgressIndicator(modifier = Modifier.align(Alignment.Center).size(28.dp), strokeWidth = 2.5.dp)
      } else {
        Text("有什么要做的？", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.align(Alignment.Center))
      }
    }
    if (reader.showJumpToLatest) {
      Surface(onClick = reader.jumpToLatest, shape = CircleShape, color = MaterialTheme.colorScheme.surfaceContainerHigh, shadowElevation = 4.dp, modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 10.dp)) {
        Text("回到最新", style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp))
      }
    }
  }
}

private val automatic = Regex("^(?:\\[[^\\]]{6,40}]\\s*)?【(盯着|确认卡|卡片回复|接着做)】([^\\n]*)")

/** Messages the computer itself wrote into the chat, e.g. "a watched window changed". */
internal fun automaticNote(text: String): String? {
  val found = automatic.find(text) ?: return null
  return if (found.groupValues[1] == "接着做") "重启后接着做" else found.groupValues[2].substringBefore("。").trim().take(40)
}

@Composable
private fun MessageRow(message: ChatMessage) {
  val text = message.content.filter { it.type == "text" }.mapNotNull { it.text }.joinToString("\n").trim()
  val mine = message.role.equals("user", ignoreCase = true)
  val note = if (mine) automaticNote(text) else null
  when {
    note != null -> Text(note, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
    mine ->
      Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) {
          message.content.mapNotNull { it.base64 }.forEach { Picture(it) }
          if (text.isNotEmpty()) {
            Surface(shape = RoundedCornerShape(20.dp, 20.dp, 6.dp, 20.dp), color = MaterialTheme.colorScheme.primaryContainer, contentColor = MaterialTheme.colorScheme.onPrimaryContainer) {
              SelectionContainer { Text(text, modifier = Modifier.widthIn(max = 300.dp).padding(horizontal = 14.dp, vertical = 10.dp)) }
            }
          }
        }
      }
    else ->
      Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        message.content.filter { it.type == "image" }.mapNotNull { it.base64 }.forEach { Picture(it) }
        if (text.isNotEmpty()) PinkieText(text, streaming = false)
      }
  }
}

@Composable
private fun PinkieText(
  text: String,
  streaming: Boolean,
) {
  if (streaming) {
    ChatMarkdown(text = text, textColor = MaterialTheme.colorScheme.onBackground, isStreaming = true)
  } else {
    SelectionContainer { Column { ChatMarkdown(text = text, textColor = MaterialTheme.colorScheme.onBackground) } }
  }
}

@Composable
private fun Picture(base64: String) {
  rememberBase64ImageState(base64).image?.let { image ->
    Image(bitmap = image, contentDescription = "图片", modifier = Modifier.heightIn(max = 260.dp).clip(RoundedCornerShape(14.dp)))
  }
}

@Composable
private fun Working(label: String) {
  Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp)
    Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
  }
}

internal fun toolLabel(calls: List<ChatPendingToolCall>): String =
  when (calls.lastOrNull()?.name) {
    "computer", "computer_flow" -> "正在操作电脑"
    "app_browser", "browser", "web_fetch" -> "正在看网页"
    "pinkie_search", "web_search" -> "正在搜索"
    "exec", "process", "bash" -> "正在运行命令"
    "read", "memory_search", "code_search" -> "正在查看文件"
    "write", "edit", "apply_patch", "code_edit" -> "正在改文件"
    "image_generate", "imagegen" -> "正在画图"
    "phone_card" -> "正在写确认卡"
    else -> "正在干活"
  }

@Composable
private fun OutboxRow(
  item: ChatOutboxItem,
  onRetry: () -> Unit,
  onDelete: () -> Unit,
) {
  Column(modifier = Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
    Surface(shape = RoundedCornerShape(20.dp, 20.dp, 6.dp, 20.dp), color = MaterialTheme.colorScheme.surfaceVariant) {
      Text(item.text, modifier = Modifier.widthIn(max = 300.dp).padding(horizontal = 14.dp, vertical = 10.dp))
    }
    if (item.status == ChatOutboxStatus.Failed) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Text("没有发出去", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
        TextButton(onClick = onRetry) { Text("重发") }
        TextButton(onClick = onDelete) { Text("删除") }
      }
    } else {
      Text("连上电脑后发送", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
  }
}

@Composable
private fun Composer(viewModel: MainViewModel) {
  val running by viewModel.pendingRunCount.collectAsState()
  val thinking by viewModel.chatThinkingLevel.collectAsState()
  var input by rememberSaveable { mutableStateOf("") }
  val attachments = remember { mutableStateListOf<PendingAttachment>() }
  val scope = rememberCoroutineScope()
  val resolver = LocalContext.current.contentResolver
  val pick =
    rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
      scope.launch {
        val loaded =
          withContext(Dispatchers.IO) {
            uris.take(8).mapNotNull { uri ->
              try {
                loadSizedImageAttachment(resolver, uri)
              } catch (_: IOException) {
                null
              } catch (_: IllegalStateException) {
                null
              }
            }
          }
        attachments.addAll(loaded)
      }
    }
  val send = {
    val text = input.trim()
    if (text.isNotEmpty() || attachments.isNotEmpty()) {
      val files = attachments.toList()
      input = ""
      attachments.clear()
      scope.launch {
        val accepted = viewModel.sendChatAwaitAcceptance(message = text, thinking = thinking, attachments = files.map { it.toOutgoingAttachment() })
        // Refused: give the text back unless something new was typed meanwhile.
        if (!accepted) {
          if (input.isEmpty()) input = text
          if (attachments.isEmpty()) attachments.addAll(files)
        }
      }
    }
  }
  Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
    if (attachments.isNotEmpty()) {
      Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        attachments.toList().take(3).forEach { file ->
          InputChip(
            selected = false,
            onClick = { attachments.remove(file) },
            label = { Text(file.fileName.takeLast(14), maxLines = 1) },
            trailingIcon = { Icon(Icons.Default.Close, contentDescription = "移除", modifier = Modifier.size(16.dp)) },
          )
        }
        if (attachments.size > 3) Text("+${attachments.size - 3}", modifier = Modifier.align(Alignment.CenterVertically))
      }
    }
    Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
      OutlinedTextField(
        value = input,
        onValueChange = { input = it },
        placeholder = { Text("让碧琪做点什么") },
        maxLines = 6,
        shape = RoundedCornerShape(24.dp),
        colors =
          OutlinedTextFieldDefaults.colors(
            unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainer,
            focusedContainerColor = MaterialTheme.colorScheme.surfaceContainer,
            unfocusedBorderColor = Color.Transparent,
            focusedBorderColor = MaterialTheme.colorScheme.primary.copy(alpha = 0.5f),
          ),
        leadingIcon = { IconButton(onClick = { pick.launch("image/*") }) { Icon(Icons.Default.Add, contentDescription = "加图片") } },
        modifier = Modifier.weight(1f),
      )
      if (running > 0 && input.isBlank() && attachments.isEmpty()) {
        FilledIconButton(onClick = viewModel::abortChat, modifier = Modifier.padding(bottom = 4.dp).size(48.dp)) { Icon(Icons.Default.Stop, contentDescription = "停止") }
      } else {
        FilledIconButton(onClick = { send() }, enabled = input.isNotBlank() || attachments.isNotEmpty(), modifier = Modifier.padding(bottom = 4.dp).size(48.dp)) {
          Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "发送", modifier = Modifier.size(20.dp))
        }
      }
    }
  }
}
