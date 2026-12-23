package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.GatewayExecApprovalSummary
import ai.openclaw.app.pinkie.PinkieCard
import ai.openclaw.app.pinkie.PinkieCards
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/** One line above the composer; the full content opens in [CardSheet]. */
@Composable
internal fun CardStrip(
  card: PinkieCard,
  onOpen: () -> Unit,
) {
  Surface(onClick = onOpen, shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.primaryContainer, modifier = Modifier.fillMaxWidth()) {
    Row(modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
      Column(modifier = Modifier.weight(1f)) {
        Text(if (card.isNotice) "碧琪告诉你" else "等你确认", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onPrimaryContainer.copy(alpha = 0.75f))
        Text(card.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis, color = MaterialTheme.colorScheme.onPrimaryContainer)
      }
      Text("查看", color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.SemiBold)
    }
  }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CardSheet(
  cards: PinkieCards,
  card: PinkieCard,
  onClose: () -> Unit,
) {
  var body by rememberSaveable(card.id) { mutableStateOf(card.body) }
  var refusing by rememberSaveable(card.id) { mutableStateOf(false) }
  var note by rememberSaveable(card.id) { mutableStateOf("") }
  val action = rememberAction()

  fun answer(block: suspend () -> Unit) =
    action.run {
      block()
      onClose()
    }
  ModalBottomSheet(onDismissRequest = onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
    Column(modifier = Modifier.fillMaxWidth().navigationBarsPadding().imePadding().padding(horizontal = 20.dp).padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
      Text(card.title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
      Column(modifier = Modifier.weight(1f, fill = false).heightIn(max = 460.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        card.details.forEach { row ->
          Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(row.label, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.width(72.dp))
            Text(row.value, modifier = Modifier.weight(1f))
          }
        }
        if (card.editable && !refusing) {
          OutlinedTextField(value = body, onValueChange = { body = it }, shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth())
        } else {
          Surface(shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.surfaceContainerHigh, modifier = Modifier.fillMaxWidth()) {
            SelectionContainer { Text(card.body, modifier = Modifier.padding(14.dp)) }
          }
        }
        if (refusing) {
          OutlinedTextField(value = note, onValueChange = { note = it }, label = { Text("要怎么改（可不填）") }, shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth())
        }
      }
      Problem(action.problem)
      Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        val shape = RoundedCornerShape(14.dp)
        val wide = Modifier.weight(1f).heightIn(min = 48.dp)
        when {
          card.isNotice -> Button(onClick = { answer { cards.seen(card) } }, enabled = !action.busy, shape = shape, modifier = wide) { Text("知道了") }
          refusing -> {
            OutlinedButton(onClick = { refusing = false }, enabled = !action.busy, shape = shape, modifier = wide) { Text("返回") }
            Button(onClick = { answer { cards.refuse(card, note) } }, enabled = !action.busy, shape = shape, modifier = wide) { Text("不同意") }
          }
          else -> {
            OutlinedButton(onClick = { refusing = true }, enabled = !action.busy, shape = shape, modifier = wide) { Text("不要") }
            Button(onClick = { answer { cards.agree(card, body) } }, enabled = !action.busy && body.isNotBlank(), shape = shape, modifier = wide) { Text(card.action.ifBlank { "确认" }) }
          }
        }
      }
    }
  }
}

/** A command the computer will not run without a yes. */
@Composable
internal fun CommandStrip(
  request: GatewayExecApprovalSummary,
  onAnswer: (String) -> Unit,
) {
  val idle = request.resolvingDecision == null
  Surface(shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.primaryContainer, modifier = Modifier.fillMaxWidth()) {
    Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
      Text("想运行这条命令", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onPrimaryContainer.copy(alpha = 0.75f))
      SelectionContainer {
        Text(request.commandText, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onPrimaryContainer, modifier = Modifier.heightIn(max = 160.dp).verticalScroll(rememberScrollState()))
      }
      Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        OutlinedButton(onClick = { onAnswer("deny") }, enabled = idle, modifier = Modifier.weight(1f)) { Text("不允许") }
        Button(onClick = { onAnswer("allow-once") }, enabled = idle && "allow-once" in request.allowedDecisions, modifier = Modifier.weight(1f)) { Text("允许一次") }
      }
    }
  }
}
