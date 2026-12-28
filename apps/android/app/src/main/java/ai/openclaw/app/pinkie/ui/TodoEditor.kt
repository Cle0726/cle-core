package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.pinkie.PinkieTodos
import ai.openclaw.app.pinkie.Todo
import ai.openclaw.app.pinkie.TodoDraft
import ai.openclaw.app.pinkie.draft
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import dev.chrisbanes.haze.HazeState
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneOffset

private enum class Picking { NONE, DAY, CLOCK }

/** Adds a to-do, or changes [item]. [onSaved] carries the words for the undo bar and the receipt. */
@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)
@Composable
internal fun TodoEditor(
  todos: PinkieTodos,
  behind: HazeState,
  item: Todo?,
  onSaved: (words: String?, receipt: String) -> Unit,
  onClose: () -> Unit,
) {
  val before = remember(item?.id) { item?.draft() ?: TodoDraft(title = "") }
  var draft by remember(item?.id) { mutableStateOf(before) }
  var picking by remember { mutableStateOf(Picking.NONE) }
  val action = rememberAction()
  val today = remember { LocalDate.now() }

  GlassSheet(behind = behind, onClose = onClose, title = if (item == null) "记一件" else "修改") {
    Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
      GlassField(value = draft.title, onValueChange = { draft = draft.copy(title = it.take(80)) }, label = "什么事", shape = Radii.cell, singleLine = false)
      FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        val date = draft.date
        Choice("不定日期", date == null) { draft = draft.copy(date = null, time = null) }
        Choice("今天", date == today) { draft = draft.copy(date = today) }
        Choice("明天", date == today.plusDays(1)) { draft = draft.copy(date = today.plusDays(1)) }
        val other = date != null && date != today && date != today.plusDays(1)
        Choice(if (other) "${date?.monthValue}月${date?.dayOfMonth}日" else "选日期", other) { picking = Picking.DAY }
      }
      if (draft.date != null) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
          val time = draft.time
          Choice("全天", time == null) { draft = draft.copy(time = null) }
          Choice(time?.let { "%02d:%02d".format(it.hour, it.minute) } ?: "几点", time != null) { picking = Picking.CLOCK }
        }
        GlassGroup {
          SwitchRow("到点提醒", on = draft.remind, enabled = !action.busy) { draft = draft.copy(remind = it) }
        }
      }
      GlassField(value = draft.note, onValueChange = { draft = draft.copy(note = it.take(500)) }, label = "备注", shape = Radii.cell, singleLine = false)
    }
    Problem(action.problem, modifier = Modifier.padding(top = 10.dp))
    Row(modifier = Modifier.padding(top = 14.dp).shake(action.problem), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
      if (item != null) {
        QuietPill(text = "删除", enabled = !action.busy, modifier = Modifier.weight(1f)) {
          action.run {
            onSaved("删掉了", todos.act(item.id, "remove").receipt)
            onClose()
          }
        }
      }
      MainPill(text = "保存", enabled = !action.busy && draft.title.isNotBlank(), busy = action.busy, modifier = Modifier.weight(1f)) {
        action.run {
          val receipt = if (item == null) todos.add(draft).receipt else todos.edit(item.id, before, draft).receipt
          onSaved(null, receipt)
          onClose()
        }
      }
    }
  }

  when (picking) {
    Picking.NONE -> Unit
    Picking.DAY -> {
      // The picker counts days from midnight UTC.
      val state = rememberDatePickerState(initialSelectedDateMillis = (draft.date ?: today).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli())
      DatePickerDialog(
        onDismissRequest = { picking = Picking.NONE },
        confirmButton = {
          TextButton(onClick = {
            state.selectedDateMillis?.let { draft = draft.copy(date = Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate()) }
            picking = Picking.NONE
          }) { Text("好") }
        },
        dismissButton = { TextButton(onClick = { picking = Picking.NONE }) { Text("取消") } },
      ) { DatePicker(state = state, title = null, headline = null, showModeToggle = false) }
    }
    Picking.CLOCK -> {
      val state = rememberTimePickerState(initialHour = draft.time?.hour ?: 18, initialMinute = draft.time?.minute ?: 0, is24Hour = true)
      Dialog(onDismissRequest = { picking = Picking.NONE }) {
        Column(
          Modifier.background(LocalGlass.current.float, Radii.sheet).padding(20.dp),
          horizontalAlignment = Alignment.CenterHorizontally,
          verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
          TimePicker(state = state)
          Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            QuietPill(text = "取消", modifier = Modifier.weight(1f)) { picking = Picking.NONE }
            MainPill(text = "好", modifier = Modifier.weight(1f)) {
              draft = draft.copy(time = LocalTime.of(state.hour, state.minute))
              picking = Picking.NONE
            }
          }
        }
      }
    }
  }
}

/** One of a few answers: the chosen one is lit and pressed level. */
@Composable
private fun Choice(
  words: String,
  on: Boolean,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  val press = remember { MutableInteractionSource() }
  val face = if (on) colors.primary else colors.fill
  Box(
    Modifier
      .jelly(press, down = 0.96f)
      .keycap(press, CircleShape, edge = if (on) lerp(colors.primary, Color.Black, 0.36f) else paleEdge(), depth = 3.dp)
      .clip(CircleShape)
      .background(face)
      .semantics { selected = on }
      .clickable(press, null, role = Role.RadioButton, onClick = onClick)
      .heightIn(min = 42.dp)
      .padding(horizontal = 18.dp),
    contentAlignment = Alignment.Center,
  ) {
    Text(words, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = if (on) colors.onPrimary else colors.ink)
  }
}
