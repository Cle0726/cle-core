package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.GatewayExecApprovalSummary
import ai.openclaw.app.R
import ai.openclaw.app.pinkie.PinkieCard
import ai.openclaw.app.pinkie.PinkieCards
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState
import kotlinx.coroutines.delay

internal fun cardGrowth(
  progress: Float,
  pull: Float,
): Float = progress * (1f - pull.coerceIn(0f, 1f))

internal fun cardPaperAlpha(progress: Float): Float = (progress / 0.32f).coerceIn(0f, 1f)

internal fun cardPreviewAlpha(progress: Float): Float = (1f - (progress - 0.12f) / 0.2f).coerceIn(0f, 1f)

/** The app icon marks prompts only. Keep the pointer and the live title independent. */
@Composable
private fun PromptMark() {
  Image(
    painter = painterResource(R.drawable.pinkie_portrait),
    contentDescription = null,
    modifier = Modifier.size(30.dp),
  )
}

@Composable
private fun PromptHeading(
  card: PinkieCard,
  modifier: Modifier = Modifier,
) {
  val kind =
    when {
      card.isNotice -> "Pinkie 告诉你"
      card.isQuestion -> "Pinkie 想问你"
      else -> "等你确认"
    }
  Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    PromptMark()
    Text(kind, fontFamily = songti, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.SemiBold)
  }
}

/** The card that waits above the composer. A single choice is answered right here. */
@Composable
internal fun CardPreview(
  cards: PinkieCards,
  card: PinkieCard,
  behind: HazeState,
  onOpen: (GrowFrom) -> Unit,
  /** Its sheet has grown out of it: the card is up there, not down here. */
  opened: Boolean = false,
) {
  val colors = LocalGlass.current
  var place by remember { mutableStateOf(Rect.Zero) }
  val corner = with(LocalDensity.current) { Radii.PAPER.toPx() }
  val preview = remember(card.id) { mutableFloatStateOf(1f) }
  val grow: () -> Unit = { if (!opened) onOpen(GrowFrom(place, corner, preview)) }
  // Several choices need ticking and a send button, so they open the full page.
  val quick = card.isQuestion && !card.multiSelect
  val action = rememberAction()
  var sending by remember(card.id) { mutableStateOf<String?>(null) }
  Column(
    modifier =
      Modifier
        .fillMaxWidth()
        .onGloballyPositioned { place = it.boundsInWindow() }
        .graphicsLayer { alpha = preview.floatValue }
        .shake(action.problem)
        .glass(behind, Radii.paper, Material.Hero)
        .background(sheetPaper())
        .airmail()
        .heightIn(max = 348.dp)
        .verticalScroll(rememberScrollState())
        .padding(Space.L),
    verticalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    Column(modifier = Modifier.padding(horizontal = 4.dp)) {
      PromptHeading(card, Modifier.padding(bottom = 4.dp))
      Text(card.title.ifBlank { card.body }, fontFamily = songti, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, maxLines = if (quick) 4 else 2, overflow = TextOverflow.Ellipsis)
    }
    if (quick) {
      if (card.title.isNotBlank() && card.body.isNotBlank()) Text(card.body, style = MaterialTheme.typography.bodyMedium, maxLines = 4, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 4.dp))
      // Above the choices: the card grows upwards, so no row moves under a finger.
      Problem(action.problem, modifier = Modifier.padding(horizontal = 4.dp))
      if (card.options.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(Space.S)) {
          card.options.forEach { option ->
            ChoiceRow(option = option, sending = action.busy && sending == option.label, enabled = !action.busy) {
              sending = option.label
              action.run { cards.answer(card, listOf(option.label)) }
            }
          }
        }
      }
      QuietPill(text = "自己回答", enabled = !action.busy, modifier = Modifier.fillMaxWidth(), onClick = grow)
    } else {
      val inset =
        Modifier
          .fillMaxWidth()
          .background(colors.cell, Radii.cell)
          .well(Radii.cell)
          .padding(12.dp)
      Column(modifier = inset, verticalArrangement = Arrangement.spacedBy(3.dp)) {
        card.details.take(2).forEach { row -> Text("${row.label}  ${row.value}", style = MaterialTheme.typography.bodySmall, color = colors.inkSoft, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        // A question without a heading already shows its words above.
        if (card.title.isNotBlank()) Text(card.body, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (card.isQuestion) Text(card.options.joinToString("、") { it.label }, style = MaterialTheme.typography.bodySmall, color = colors.inkSoft, maxLines = 1, overflow = TextOverflow.Ellipsis)
      }
      MainPill(text = if (card.isQuestion) "选择" else "查看", modifier = Modifier.fillMaxWidth(), onClick = grow)
    }
  }
}

/** One tap sends this choice; a spinner in a fixed place says it is on its way. */
@Composable
private fun ChoiceRow(
  option: PinkieCard.Option,
  sending: Boolean,
  enabled: Boolean,
  onClick: () -> Unit,
) {
  val poke = rememberPoke(onClick)
  Row(
    modifier =
      Modifier
        .fillMaxWidth()
        .then(poke.modifier)
        .stamp(sheetPaper())
        .clickable(enabled = enabled, role = Role.Button, onClick = poke.click)
        .padding(horizontal = 16.dp, vertical = 13.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    Column(modifier = Modifier.weight(1f)) {
      Text(option.label, fontFamily = songti, fontWeight = FontWeight.Medium)
      if (option.description.isNotBlank()) Text(option.description, style = MaterialTheme.typography.bodySmall, color = LocalGlass.current.inkSoft)
    }
    Box(Modifier.size(18.dp)) {
      if (sending) CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
    }
  }
}

@Composable
internal fun CardSheet(
  cards: PinkieCards,
  card: PinkieCard,
  behind: HazeState,
  onClose: () -> Unit,
  /** Set on a reminder: goes on to the to-do it is about. */
  onTodos: (() -> Unit)? = null,
) {
  if (card.isQuestion) {
    QuestionSheet(cards = cards, card = card, behind = behind, onClose = onClose)
    return
  }
  val colors = LocalGlass.current
  var body by rememberSaveable(card.id) { mutableStateOf(card.body) }
  var refusing by rememberSaveable(card.id) { mutableStateOf(false) }
  var note by rememberSaveable(card.id) { mutableStateOf("") }
  val action = rememberAction()
  var agreed by remember(card.id) { mutableStateOf(false) }

  fun answer(block: suspend () -> Unit) =
    action.run {
      block()
      onClose()
    }
  // The tick shows for a moment before the sheet leaves, so the yes is seen to have gone through.
  val agree =
    rememberPoke {
      action.run {
        cards.agree(card, body)
        agreed = true
        delay(600)
        onClose()
      }
    }
  GlassSheet(behind = behind, onClose = onClose, title = "", letter = true) {
    PromptHeading(card, Modifier.padding(bottom = Space.S))
    Column(modifier = Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
      if (card.title.isNotBlank()) Text(card.title, fontFamily = songti, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleLarge, color = colors.ink)
      val editing = card.editable && !refusing
      if (card.details.isNotEmpty() || !editing) {
        Column {
          card.details.forEachIndexed { index, row ->
            if (index > 0) StitchLine()
            if (LocalDensity.current.fontScale > 1.15f) {
              Column(Modifier.padding(vertical = Space.S), verticalArrangement = Arrangement.spacedBy(Space.XS)) {
                Text(row.label, style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
                Text(row.value, fontWeight = FontWeight.Medium)
              }
            } else {
              Row(modifier = Modifier.padding(vertical = Space.M), horizontalArrangement = Arrangement.spacedBy(Space.M)) {
                Text(row.label, color = colors.inkSoft, modifier = Modifier.width(64.dp))
                Text(row.value, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
              }
            }
          }
          if (!editing) {
            if (card.details.isNotEmpty()) StitchLine()
            SelectionContainer { Text(card.body, fontFamily = songti, color = colors.ink, modifier = Modifier.fillMaxWidth().padding(vertical = Space.M)) }
          }
        }
      }
      if (editing) GlassField(value = body, onValueChange = { body = it }, label = "内容", shape = Radii.cell, singleLine = false)
      if (refusing) GlassField(value = note, onValueChange = { note = it }, label = "要怎么改（可不填）", shape = Radii.cell, singleLine = false)
    }
    Problem(action.problem, modifier = Modifier.padding(top = 10.dp))
    Row(modifier = Modifier.padding(top = Space.M).shake(action.problem), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
      val wide = Modifier.weight(1f)
      when {
        card.isNotice -> {
          if (onTodos != null) {
            QuietPill(text = "看待办", enabled = !action.busy, modifier = wide) {
              // Seen first: this sheet's work stops once it has left.
              answer {
                cards.seen(card)
                onTodos()
              }
            }
          }
          MainPill(text = "知道了", enabled = !action.busy, modifier = wide) { answer { cards.seen(card) } }
        }
        refusing -> {
          QuietPill(text = "返回", enabled = !action.busy, modifier = wide) { refusing = false }
          MainPill(text = "不同意", enabled = !action.busy, modifier = wide) { answer { cards.refuse(card, note) } }
        }
        else -> {
          QuietPill(text = "不要", enabled = !action.busy, modifier = wide) { refusing = true }
          val label = card.action.ifBlank { "确认" }
          val ready = !action.busy && body.isNotBlank()
          if (fitsSeal(label)) {
            val face =
              when {
                agreed -> "好了"
                action.busy -> "…"
                action.problem != null -> "重试"
                else -> label
              }
            SealButton(face, face, ready, onClick = agree.click)
          } else {
            MainPill(label, wide.then(agree.modifier), enabled = ready, busy = action.busy && !agreed, done = agreed, onClick = agree.click)
          }
        }
      }
    }
  }
}

/** Pinkie asks: pick one (or several), or answer in your own words. */
@Composable
private fun QuestionSheet(
  cards: PinkieCards,
  card: PinkieCard,
  behind: HazeState,
  onClose: () -> Unit,
) {
  var picks by rememberSaveable(card.id) { mutableStateOf(listOf<String>()) }
  var note by rememberSaveable(card.id) { mutableStateOf("") }
  val action = rememberAction()

  fun toggle(label: String) {
    picks =
      when {
        label in picks -> picks - label
        card.multiSelect -> picks + label
        else -> listOf(label)
      }
  }
  GlassSheet(behind = behind, onClose = onClose, title = "", letter = true) {
    PromptHeading(card, Modifier.padding(bottom = Space.S))
    Column(modifier = Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
      if (card.title.isNotBlank()) Text(card.title, fontFamily = songti, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleLarge)
      if (card.body.isNotBlank()) SelectionContainer { Text(card.body, fontFamily = songti, modifier = Modifier.padding(horizontal = Space.XS)) }
      Column(verticalArrangement = Arrangement.spacedBy(Space.S)) {
        card.options.forEach { option ->
          OptionRow(option = option, picked = option.label in picks, many = card.multiSelect) { toggle(option.label) }
        }
      }
      GlassField(value = note, onValueChange = { note = it }, label = "自己回答", shape = Radii.cell, singleLine = false)
    }
    Problem(action.problem, modifier = Modifier.padding(top = 10.dp))
    val send =
      rememberPoke {
        action.run {
          cards.answer(card, picks, note)
          onClose()
        }
      }
    SealButton(
      if (action.busy) "…" else "发送",
      "发送",
      !action.busy && (picks.isNotEmpty() || note.isNotBlank()),
      Modifier.align(Alignment.End).shake(action.problem),
      onClick = send.click,
    )
  }
}

@Composable
private fun OptionRow(
  option: PinkieCard.Option,
  picked: Boolean,
  many: Boolean,
  onClick: () -> Unit,
) {
  Row(
    modifier =
      Modifier
        .fillMaxWidth()
        .stamp(if (picked) LocalGlass.current.picked else sheetPaper())
        .selectable(selected = picked, role = if (many) Role.Checkbox else Role.RadioButton, onClick = onClick)
        .padding(horizontal = 16.dp, vertical = 13.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    Column(modifier = Modifier.weight(1f)) {
      Text(option.label, fontFamily = songti, fontWeight = FontWeight.Medium)
      if (option.description.isNotBlank()) Text(option.description, style = MaterialTheme.typography.bodySmall, color = LocalGlass.current.inkSoft)
    }
    // The space stays when not picked, so rows do not reflow.
    Icon(PocketGlyph.Check, contentDescription = null, tint = MaterialTheme.colorScheme.primary.copy(alpha = if (picked) 1f else 0f), modifier = Modifier.size(20.dp))
  }
}

/** A command the computer will not run without a yes. */
@Composable
internal fun CommandCard(
  request: GatewayExecApprovalSummary,
  behind: HazeState,
  onAnswer: (String) -> Unit,
) {
  val idle = request.resolvingDecision == null
  val allow = rememberPoke { onAnswer("allow-once") }
  val command =
    Modifier
      .fillMaxWidth()
      .background(stationeryGold().copy(alpha = 0.13f), Radii.paper)
      .heightIn(max = 140.dp)
      .verticalScroll(rememberScrollState())
      .padding(12.dp)
  Column(
    modifier =
      Modifier
        .fillMaxWidth()
        .glass(behind, Radii.paper)
        .background(sheetPaper())
        .airmail()
        .heightIn(max = 348.dp)
        .verticalScroll(rememberScrollState())
        .padding(Space.L),
    verticalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    Row(Modifier.padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      PromptMark()
      Text("想运行这条命令", fontFamily = songti, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
    }
    SelectionContainer { Text(request.commandText, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall, modifier = command) }
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
      QuietPill(text = "不允许", enabled = idle, busy = request.resolvingDecision == "deny", modifier = Modifier.weight(1f)) { onAnswer("deny") }
      MainPill(
        text = "允许一次",
        enabled = idle && "allow-once" in request.allowedDecisions,
        busy = request.resolvingDecision == "allow-once",
        modifier = Modifier.weight(1f).then(allow.modifier),
        onClick = allow.click,
      )
    }
  }
}

internal fun fitsSeal(words: String): Boolean = words.isNotBlank() && words.codePointCount(0, words.length) <= 2
