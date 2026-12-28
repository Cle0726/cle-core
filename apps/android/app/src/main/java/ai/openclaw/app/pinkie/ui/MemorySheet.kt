package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.MemoryLoadState
import ai.openclaw.app.pinkie.PhoneMemoryRecord
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.chrisbanes.haze.HazeState
import java.time.LocalDate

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

/** What lies on top of the page. */
private sealed interface MemoryTop {
  val from: GrowFrom

  data class Edit(
    val item: PhoneMemoryRecord?,
    override val from: GrowFrom,
  ) : MemoryTop

  data class Clear(
    override val from: GrowFrom,
  ) : MemoryTop
}

/** Slips longer than this lie straight. */
private const val SHORT_SLIP = 30

/** The memory page: each thing Pinkie keeps is a slip of paper; only the pinned ones are taped down. */
@Composable
internal fun MemorySheet(
  app: NodeApp,
  behind: HazeState,
) {
  // The phone's own copy: readable and writable with no computer; syncing happens in PinkieApp.
  val local = app.phoneData.memories
  val all by local.records.collectAsState()
  val state by local.state.collectAsState()
  val action = rememberAction()
  var query by rememberSaveable { mutableStateOf("") }
  var chosen by rememberSaveable { mutableStateOf("") }
  var top by remember(local) { mutableStateOf<MemoryTop?>(null) }
  val words = query.trim()
  val records = all.filter { words.isEmpty() || it.text.contains(words, ignoreCase = true) || it.tags.any { tag -> tag.contains(words, ignoreCase = true) } }

  val colors = LocalGlass.current
  val usable = state == MemoryLoadState.READY
  val kinds = memoryKinds.filter { (key, _) -> records.any { it.kind == key } }
  val kind = chosen.takeIf { picked -> kinds.any { it.first == picked } }.orEmpty()
  val shown = if (kind.isEmpty()) records else records.filter { it.kind == kind }

  fun open(next: (GrowFrom) -> MemoryTop): (GrowFrom) -> Unit =
    { from ->
      action.clear()
      top = next(from)
    }

  Box(Modifier.fillMaxSize()) {
    Column(Modifier.fillMaxSize().padding(horizontal = Space.L)) {
      SearchLine(query, "找一件记过的事") { query = it }
      if (kinds.size > 1) {
        Row(Modifier.padding(top = Space.M).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(Space.S)) {
          StampChip("全部", kind.isEmpty()) { chosen = "" }
          for ((key, label) in kinds) StampChip(label, kind == key) { chosen = key }
        }
      }
      LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(top = Space.L, bottom = 96.dp),
        verticalArrangement = Arrangement.spacedBy(Space.L),
      ) {
        when {
          state == MemoryLoadState.FAILED ->
            item(key = "failed") {
              Slip {
                Column(verticalArrangement = Arrangement.spacedBy(Space.M)) {
                  Text("没读到记忆", fontFamily = songti, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.error)
                  QuietPill(text = "重试", enabled = !action.busy, modifier = Modifier.fillMaxWidth()) { action.run { local.reload() } }
                }
              }
            }
          state == MemoryLoadState.LOADING && records.isEmpty() -> item(key = "loading") { PageSkeleton() }
          records.isEmpty() && query.isBlank() ->
            item(key = "empty") { EmptyMemory(!action.busy) { from -> open { MemoryTop.Edit(null, it) }(from) } }
          records.isEmpty() -> item(key = "none") { PlainSlip("没找到") }
          else -> {
            items(shown, key = { it.id }) { item ->
              MemorySlip(item, Modifier.animateItem(), tilt = tiltOf(item)) { from ->
                action.clear()
                top = MemoryTop.Edit(item, from)
              }
            }
            item(key = "clear") {
              val place = remember { SlipPlace() }
              Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterStart) {
                TextButton(modifier = place.modifier, enabled = !action.busy, onClick = { open(MemoryTop::Clear)(place.from()) }) {
                  Text("清空", color = colors.inkSoft)
                }
              }
            }
          }
        }
        if (action.problem != null && top == null) item(key = "problem") { Problem(action.problem, Modifier.fillMaxWidth()) }
      }
    }
    // One seal to a screen: the empty letter carries its own.
    if (usable && (all.isNotEmpty() || query.isNotBlank())) {
      val place = remember { SlipPlace() }
      WaxSeal("新增记忆", enabled = !action.busy, modifier = Modifier.align(Alignment.BottomEnd).padding(Space.L).then(place.modifier), onClick = {
        open { MemoryTop.Edit(null, it) }(place.from())
      }) {
        Icon(PocketGlyph.Add, null, Modifier.size(26.dp), tint = colors.onPrimary)
      }
    }
    Presence(top) { over ->
      val close = {
        action.clear()
        top = null
      }
      // The editor lives inside the deck. Blurring the outer home layer would blur the form too.
      CompositionLocalProvider(LocalGrowFrom provides over.from, LocalSheetPage provides null, LocalCover provides null) {
        when (over) {
          is MemoryTop.Edit ->
            GlassSheet(behind = behind, onClose = close, title = if (over.item == null) "记一条" else "修改", letter = true) {
              MemoryEditor(
                existing = over.item,
                action = action,
                onCancel = close,
                onSave = { text, kind, pinned ->
                  action.run {
                    local.save(text = text, kind = kind, pinned = pinned, id = over.item?.id)
                    top = null
                  }
                },
                onDelete =
                  over.item?.let { target ->
                    {
                      action.run {
                        local.forget(target.id)
                        top = null
                      }
                    }
                  },
              )
            }
          is MemoryTop.Clear ->
            GlassSheet(behind = behind, onClose = close, title = "清空记忆", letter = true) {
              Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Text("清了找不回。", style = MaterialTheme.typography.bodyLarge)
                Problem(action.problem)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                  QuietPill(text = "取消", enabled = !action.busy, modifier = Modifier.weight(1f), onClick = close)
                  MainPill(text = "清空全部", busy = action.busy, modifier = Modifier.weight(1f)) {
                    action.run {
                      local.clearAll()
                      top = null
                    }
                  }
                }
              }
            }
        }
      }
    }
  }
}

@Composable
private fun EmptyMemory(
  enabled: Boolean,
  onAdd: (GrowFrom) -> Unit,
) {
  val colors = LocalGlass.current
  val place = remember { SlipPlace() }
  val day = LocalDate.now()
  Box(Modifier.fillMaxWidth().padding(bottom = Space.XL)) {
    Column(
      Modifier.fillMaxWidth().letterPaper(airmail = true).padding(start = 20.dp, end = 20.dp, top = Space.XL, bottom = 44.dp),
      verticalArrangement = Arrangement.spacedBy(Space.L),
    ) {
      Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text("记着", Modifier.weight(1f), color = colors.primary, fontFamily = songti, fontWeight = FontWeight.Bold, letterSpacing = 3.sp)
        Postmark("${day.monthValue}·${day.dayOfMonth}", "记忆")
        Box(
          Modifier
            .size(52.dp, 60.dp)
            .stamp(sheetPaper())
            .padding(Space.S)
            .border(1.dp, stationeryGold().copy(alpha = 0.5f)),
          contentAlignment = Alignment.Center,
        ) {
          Icon(PocketGlyph.MenuBook, null, Modifier.size(24.dp), tint = stationeryGold())
        }
      }
      Text("还没有记忆", fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 26.sp, lineHeight = 34.sp, color = colors.ink)
      Text("聊天里说「记住…」也行", style = MaterialTheme.typography.bodyMedium, color = colors.inkSoft)
      StitchLine()
      StitchLine(Modifier.padding(top = Space.M))
    }
    SealButton("记下", "新增记忆", enabled, Modifier.align(Alignment.BottomEnd).offset(-Space.L, Space.XL).then(place.modifier)) { onAdd(place.from()) }
  }
}

/** A short slip lies a little askew, a long one straight. */
private fun tiltOf(item: PhoneMemoryRecord): Float =
  when {
    item.text.length > SHORT_SLIP -> 0f
    item.id.hashCode() % 2 == 0 -> 0.6f
    else -> -0.6f
  }

/** Where something is on screen, so that what it opens grows out of it. */
private class SlipPlace {
  private var rect = Rect.Zero

  fun from() = GrowFrom(rect, 0f)

  val modifier: Modifier = Modifier.onGloballyPositioned { rect = it.boundsInWindow() }
}

/** A slip that only says how things stand. */
@Composable
private fun PlainSlip(words: String) {
  Slip {
    Text(words, fontFamily = songti, style = MaterialTheme.typography.titleMedium, color = LocalGlass.current.ink)
  }
}

/** A slip of paper on the page. */
@Composable
private fun Slip(
  modifier: Modifier = Modifier,
  taped: Boolean = false,
  content: @Composable () -> Unit,
) {
  val tape = lerp(MaterialTheme.colorScheme.primary, Color.White, 0.6f).copy(alpha = 0.75f)
  val paper = sheetPaper()
  Box(
    modifier
      .fillMaxWidth()
      .lift(Radii.paper, Lift.Pressed)
      .background(paper, Radii.paper)
      .drawWithContent {
        drawContent()
        if (taped) {
          rotate(-4f, Offset(60.dp.toPx(), 0f)) {
            val at = Offset(24.dp.toPx(), -9.dp.toPx())
            drawRect(tape, at, Size(72.dp.toPx(), 18.dp.toPx()))
          }
        }
      }.padding(start = Space.L, end = Space.L, top = Space.XL, bottom = Space.M),
  ) { content() }
}

@Composable
private fun MemorySlip(
  item: PhoneMemoryRecord,
  modifier: Modifier,
  tilt: Float,
  onOpen: (GrowFrom) -> Unit,
) {
  val colors = LocalGlass.current
  val press = remember { MutableInteractionSource() }
  val place = remember { SlipPlace() }
  // Large text sets everything straight: a tilted paragraph is harder to read.
  val straight = LocalDensity.current.fontScale > 1.15f
  Slip(
    modifier
      .graphicsLayer { rotationZ = if (straight) 0f else tilt }
      .then(place.modifier)
      .jelly(press, down = 0.975f)
      .clickable(press, null, onClickLabel = "修改") { onOpen(place.from()) },
    taped = item.pinned,
  ) {
    Column(verticalArrangement = Arrangement.spacedBy(Space.S)) {
      Text(item.text, fontFamily = songti, style = MaterialTheme.typography.bodyLarge, color = colors.ink, maxLines = 6, overflow = TextOverflow.Ellipsis)
      Row {
        val day = item.updatedAt.takeIf { it > 0 }?.let { shortDate(it) }
        Text(listOfNotNull(memoryKindLabel(item.kind), day).joinToString(" · "), Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
        if (item.pinned) Text("置顶", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
      }
    }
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

  Column(modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = Space.S), verticalArrangement = Arrangement.spacedBy(Space.M)) {
    GlassField(value = text, onValueChange = { text = it }, label = "记什么")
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
