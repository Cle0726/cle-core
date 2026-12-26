package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.MemoryLoadState
import ai.openclaw.app.pinkie.PhoneMemoryRecord
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState
import kotlinx.coroutines.delay

private val memoryKinds =
  listOf(
    "preference" to "偏好",
    "identity" to "称呼",
    "feedback" to "习惯",
    "decision" to "决定",
    "fact" to "事实",
    "reference" to "参考",
  )

internal fun memoryKindLabel(kind: String): String = memoryKinds.firstOrNull { it.first == kind }?.second ?: "事实"

private enum class MemoryMode { LIST, EDIT, CLEAR }

@Composable
internal fun MemorySheet(
  app: NodeApp,
  viewModel: MainViewModel,
  connected: Boolean,
  behind: HazeState,
  onClose: () -> Unit,
) {
  val records by app.pinkieMemory.records.collectAsState()
  val state by app.pinkieMemory.state.collectAsState()
  val active by viewModel.activeGatewayStableId.collectAsState()
  val computer by viewModel.serverName.collectAsState()
  val action = rememberAction()
  var query by rememberSaveable { mutableStateOf("") }
  var mode by remember { mutableStateOf(MemoryMode.LIST) }
  var editing by remember { mutableStateOf<PhoneMemoryRecord?>(null) }

  LaunchedEffect(active, connected, query) {
    if (!connected) return@LaunchedEffect
    if (query.isNotBlank()) delay(260L)
    quietly { app.pinkieMemory.refresh(query) }
  }

  val title =
    when (mode) {
      MemoryMode.LIST -> "手机记忆"
      MemoryMode.EDIT -> if (editing == null) "新增手机记忆" else "编辑手机记忆"
      MemoryMode.CLEAR -> "清空手机记忆"
    }
  GlassSheet(behind = behind, onClose = onClose, title = title) {
    // Back goes up one level, to the list, not out of the whole sheet.
    BackHandler(enabled = mode != MemoryMode.LIST && !action.busy) {
      action.clear()
      mode = MemoryMode.LIST
      editing = null
    }
    when (mode) {
      MemoryMode.EDIT ->
        MemoryEditor(
          existing = editing,
          action = action,
          onCancel = {
            action.clear()
            mode = MemoryMode.LIST
            editing = null
          },
          onSave = { text, kind, pinned ->
            action.run {
              app.pinkieMemory.save(text = text, kind = kind, pinned = pinned, id = editing?.id)
              mode = MemoryMode.LIST
              editing = null
            }
          },
          onDelete =
            editing?.let { target ->
              {
                action.run {
                  app.pinkieMemory.forget(target.id)
                  mode = MemoryMode.LIST
                  editing = null
                }
              }
            },
        )
      MemoryMode.CLEAR ->
        Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
          Text(
            "只会清空这台电脑上的手机独立记忆，不会影响电脑上任何模式的记忆。清空后无法恢复，确定继续吗？",
            style = MaterialTheme.typography.bodyLarge,
          )
          Problem(action.problem)
          Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            QuietPill(text = "取消", enabled = !action.busy, modifier = Modifier.weight(1f)) {
              action.clear()
              mode = MemoryMode.LIST
            }
            MainPill(text = "清空全部", busy = action.busy, modifier = Modifier.weight(1f)) {
              action.run {
                app.pinkieMemory.clearAll()
                mode = MemoryMode.LIST
              }
            }
          }
        }
      MemoryMode.LIST -> {
        val host = computer?.takeIf { it.isNotBlank() } ?: "当前电脑"
        Text(
          "$host · 独立手机记忆，不与电脑各模式串用，换手机登录同账号自动同步。",
          style = MaterialTheme.typography.bodySmall,
          color = LocalGlass.current.inkSoft,
          modifier = Modifier.padding(bottom = 10.dp),
        )
        GlassField(value = query, onValueChange = { query = it }, label = "搜索手机记忆", modifier = Modifier.padding(bottom = 10.dp))
        when {
          !connected ->
            Text("连接电脑后可查看和管理手机记忆。", color = LocalGlass.current.inkSoft, modifier = Modifier.padding(vertical = 16.dp))
          state == MemoryLoadState.UNSUPPORTED ->
            Text("这台电脑还没有升级独立手机记忆功能，升级电脑端后即可使用。", color = LocalGlass.current.inkSoft, modifier = Modifier.padding(vertical = 16.dp))
          state == MemoryLoadState.FAILED ->
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
              Text("未能读取这台电脑的手机记忆。", color = LocalGlass.current.inkSoft)
              QuietPill(text = "重新读取", enabled = !action.busy) { action.run { app.pinkieMemory.refresh(query) } }
            }
          state == MemoryLoadState.LOADING && records.isEmpty() ->
            ChatLoadingStage(title = "正在读取手机记忆…", detail = "只加载属于手机的独立记忆", modifier = Modifier.padding(vertical = 8.dp))
          records.isEmpty() ->
            Text(
              if (query.isBlank()) "还没有手机记忆。你可以新增常用习惯，或在手机聊天里说「记住…」。" else "没有找到匹配的手机记忆。",
              color = LocalGlass.current.inkSoft,
              modifier = Modifier.padding(vertical = 16.dp),
            )
          else ->
            LazyColumn(
              modifier = Modifier.weight(1f, fill = false).fillMaxWidth().heightIn(max = 360.dp),
              verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
              items(records, key = { it.id }) { item ->
                MemoryCard(item) {
                  action.clear()
                  editing = item
                  mode = MemoryMode.EDIT
                }
              }
            }
        }
        Problem(action.problem)
        Row(
          modifier = Modifier.fillMaxWidth().padding(top = 12.dp),
          horizontalArrangement = Arrangement.spacedBy(10.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          MainPill(
            text = "新增记忆",
            enabled = connected && state != MemoryLoadState.UNSUPPORTED,
            modifier = Modifier.weight(1f),
          ) {
            action.clear()
            editing = null
            mode = MemoryMode.EDIT
          }
          if (connected && records.isNotEmpty()) {
            QuietPill(text = "清空", enabled = !action.busy) {
              action.clear()
              mode = MemoryMode.CLEAR
            }
          }
        }
      }
    }
  }
}

@Composable
private fun MemoryCard(
  item: PhoneMemoryRecord,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  Column(
    modifier =
      Modifier
        .fillMaxWidth()
        .clip(Radii.cell)
        .background(if (item.pinned) colors.picked else colors.cell)
        .clickable(onClick = onClick)
        .padding(horizontal = 14.dp, vertical = 12.dp),
    verticalArrangement = Arrangement.spacedBy(6.dp),
  ) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
      Text(
        memoryKindLabel(item.kind),
        style = MaterialTheme.typography.labelSmall,
        fontWeight = FontWeight.SemiBold,
        color = colors.primary,
        modifier =
          Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(colors.fill)
            .padding(horizontal = 7.dp, vertical = 2.dp),
      )
      if (item.pinned) {
        Text("置顶", style = MaterialTheme.typography.labelSmall, color = colors.inkSoft)
      }
    }
    Text(item.text, style = MaterialTheme.typography.bodyMedium, maxLines = 4, overflow = TextOverflow.Ellipsis)
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MemoryEditor(
  existing: PhoneMemoryRecord?,
  action: Action,
  onCancel: () -> Unit,
  onSave: (text: String, kind: String, pinned: Boolean) -> Unit,
  onDelete: (() -> Unit)?,
) {
  var text by remember(existing?.id) { mutableStateOf(existing?.text.orEmpty()) }
  var kind by remember(existing?.id) { mutableStateOf(existing?.kind ?: "preference") }
  var pinned by remember(existing?.id) { mutableStateOf(existing?.pinned ?: false) }
  var confirmDelete by remember(existing?.id) { mutableStateOf(false) }

  Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
    GlassField(value = text, onValueChange = { text = it }, label = "记忆内容（不存密码或密钥）")
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
      for ((key, label) in memoryKinds) {
        FilterChip(selected = kind == key, onClick = { kind = key }, label = { Text(label) })
      }
    }
    GlassGroup {
      SwitchRow("置顶优先参考", on = pinned, enabled = !action.busy) { pinned = it }
    }
    Problem(action.problem)
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
      QuietPill(text = "取消", enabled = !action.busy, modifier = Modifier.weight(1f), onClick = onCancel)
      MainPill(
        text = "保存",
        enabled = text.isNotBlank() && !action.busy,
        busy = action.busy,
        modifier = Modifier.weight(1f),
      ) { onSave(text.trim(), kind, pinned) }
    }
    if (onDelete != null) {
      if (confirmDelete) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
          Text("确定删除这条记忆？", style = MaterialTheme.typography.bodySmall, color = LocalGlass.current.inkSoft, modifier = Modifier.weight(1f))
          TextButton(enabled = !action.busy, onClick = { confirmDelete = false }) { Text("不删") }
          TextButton(enabled = !action.busy, onClick = onDelete) { Text("确认删除", color = MaterialTheme.colorScheme.error) }
        }
      } else {
        TextButton(enabled = !action.busy, onClick = { confirmDelete = true }) {
          Text("删除这条记忆", color = MaterialTheme.colorScheme.error)
        }
      }
    }
  }
}
