package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.R
import ai.openclaw.app.pinkie.PinkieCodePreview
import ai.openclaw.app.pinkie.PinkieLink
import ai.openclaw.app.pinkie.PinkieMembership
import ai.openclaw.app.pinkie.PinkiePlan
import ai.openclaw.app.pinkie.PinkieSession
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.rememberHazeState
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** The same italic serif the website uses; Latin only, so Chinese falls back to the system serif. */
internal val cormorant = FontFamily(Font(R.font.pinkie_cormorant_italic, FontWeight.Medium, FontStyle.Italic))

internal fun usageText(usedPercent: Int): String = if (usedPercent >= 100) "本周用量已用完" else "本周已用 $usedPercent%"

internal fun shortDate(
  atMs: Long,
  zone: ZoneId = ZoneId.systemDefault(),
): String {
  val day = Instant.ofEpochMilli(atMs).atZone(zone)
  return "${day.monthValue} 月 ${day.dayOfMonth} 日"
}

private fun dates(member: PinkieMembership): String =
  listOfNotNull(
    member.resetsAt?.let { "${shortDate(it)}重置" },
    member.expiresAt?.let { "${shortDate(it)}到期" },
  ).joinToString(" · ")

/** From four fifths on, a line above the composer says where the week stands. */
@Composable
internal fun UsageNotice(
  member: PinkieMembership,
  behind: HazeState,
  onClick: (GrowFrom) -> Unit,
) {
  Arrival(member.usedPercent.takeIf { it >= 80 }, Modifier.onPage(HomeTab.CHAT), identity = { it >= 100 }) { used ->
    Text(
      "${usageText(used)} · 查看档位",
      style = MaterialTheme.typography.labelMedium,
      color = if (used >= 100) MaterialTheme.colorScheme.error else LocalGlass.current.inkSoft,
      modifier =
        Modifier
          .glass(behind, CircleShape, Material.Veil)
          .letterEntry(onClick)
          .padding(horizontal = 16.dp, vertical = 9.dp),
    )
  }
}

@Composable
internal fun Modifier.letterEntry(open: (GrowFrom) -> Unit): Modifier {
  var rect by remember { mutableStateOf(Rect.Zero) }
  val corner = with(LocalDensity.current) { Radii.PAPER.toPx() }
  val press = remember { MutableInteractionSource() }
  return onGloballyPositioned { rect = it.boundsInWindow() }
    .jelly(press, down = 0.97f)
    .clickable(press, null, role = Role.Button) { open(GrowFrom(rect, corner)) }
}

@Composable
internal fun LetterHeader(
  title: String,
  english: String,
  pull: SheetPull?,
  onClose: () -> Unit,
) {
  val drag =
    if (pull == null) {
      Modifier
    } else {
      Modifier.draggable(rememberDraggableState { pull.drag(it) }, Orientation.Vertical, onDragStopped = { pull.settle(it) })
    }
  Row(drag.fillMaxWidth().padding(vertical = Space.S), verticalAlignment = Alignment.CenterVertically) {
    RoundButton(PocketGlyph.KeyboardArrowLeft, "返回", rememberHazeState(), onClick = onClose)
    PageTitle(title, english, Modifier.weight(1f).padding(horizontal = Space.M))
  }
}

internal fun modelHighlight(
  models: List<String>,
  previous: List<String>,
): String {
  val names = models.filterNot { it.isBlank() || it.endsWith("全部") }.distinct()
  val added = names.filterNot { it in previous }
  return when {
    previous.isNotEmpty() && added.isNotEmpty() -> "多了 " + added.take(2).joinToString("、")
    names.isNotEmpty() -> names.take(2).joinToString("、")
    else -> models.firstOrNull { it.isNotBlank() } ?: "暂无模型"
  }
}

private class ResetPrompt(
  val code: String,
  val session: PinkieSession,
  val preview: PinkieCodePreview,
)

@Composable
internal fun PlansScreen(
  member: PinkieMembership?,
  link: PinkieLink,
  pull: SheetPull,
  onClose: () -> Unit,
) {
  val colors = LocalGlass.current
  val action = rememberAction()
  var code by remember { mutableStateOf("") }
  var note by remember { mutableStateOf<String?>(null) }
  val keyboard = LocalSoftwareKeyboardController.current
  var prompt by remember { mutableStateOf<ResetPrompt?>(null) }
  var restored by remember { mutableStateOf(false) }

  suspend fun applyCode(typed: String, owner: PinkieSession) {
    if (link.session.value != owner) return
    link.redeem(typed)
    if (link.session.value != owner) return
    code = ""
    val next = link.membership.value
    restored = next?.resetApplied == true
    note = if (restored) "本周额度已恢复。" else "已开通 " + next?.name.orEmpty()
  }

  val redeem = {
    val typed = code.trim()
    note = if (typed.isEmpty()) "请填写兑换码" else null
    if (typed.isNotEmpty()) {
      keyboard?.hide()
      action.run {
        val owner = link.session.value ?: return@run
        val preview = link.previewCode(typed)
        if (link.session.value != owner) return@run
        when {
          preview == null || preview.kind == "membership" -> applyCode(typed, owner)
          preview.alreadyFull && !preview.pending -> note = "本周额度尚未使用，无需重置，卡未消耗。"
          else -> prompt = ResetPrompt(typed, owner, preview)
        }
      }
    }
  }
  if (prompt != null || restored) {
    val request = prompt
    val pending = request?.preview?.pending == true
    val dismiss = { prompt = null; restored = false }
    AlertDialog(
      onDismissRequest = dismiss,
      icon = { Image(painterResource(R.drawable.pinkie_reset_card), null, Modifier.size(78.dp)) },
      title = { Text(if (restored) "本周额度已恢复" else "周额度重置卡", fontFamily = songti) },
      text = {
        Text(
          when {
            request == null -> "本周已用额度已清零，会员权益不变。"
            pending -> "只核实上次的结果，不会再次清零。"
            else -> "${request.preview.planName} · 本周已用 ${request.preview.usedPercent}%\n清零本周已用额度，不改变档位、到期日和下次自然重置时间。"
          },
        )
      },
      dismissButton = { if (request != null) TextButton(onClick = dismiss) { Text("取消") } },
      confirmButton = {
        TextButton(onClick = {
          dismiss()
          if (request != null) action.run { applyCode(request.code, request.session) }
        }) {
          Text(if (restored) "知道了" else if (pending) "核实结果" else "确认重置")
        }
      },
    )
  }
  Backdrop {
    Column(
      Modifier
        .fillMaxSize()
        .statusBarsPadding()
        .navigationBarsPadding()
        .imePadding()
        .padding(horizontal = Space.L),
    ) {
      LetterHeader("会员", "Member", pull, onClose)
      Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(vertical = Space.M), verticalArrangement = Arrangement.spacedBy(Space.S)) {
        if (member == null) {
          if (action.busy) {
            PageSkeleton()
          } else {
            Column(Modifier.fillMaxWidth().letterPaper().padding(Space.XL), horizontalAlignment = Alignment.CenterHorizontally) {
              Postmark("?", "会籍")
              Text("没读到会员信息", Modifier.padding(Space.L), fontFamily = songti, color = colors.ink)
              QuietPill("重试", Modifier.fillMaxWidth(0.7f)) { action.run { link.refreshMembership() } }
            }
          }
        } else {
          MembershipCard(member)
          Spacer(Modifier.height(Space.M))
          member.plans.forEachIndexed { index, plan ->
            PlanTicket(
              plan,
              plan.id == member.plan,
              member.plans
                .getOrNull(index - 1)
                ?.models
                .orEmpty(),
            )
          }
          if (member.plans.isEmpty()) QuietPill("刷新档位", Modifier.fillMaxWidth(), busy = action.busy) { action.run { link.refreshMembership() } }
        }
      }
      Text(
        action.problem ?: note ?: "输入会员卡或周额度重置卡兑换码",
        Modifier.fillMaxWidth().padding(vertical = Space.S),
        color = if (action.problem != null) MaterialTheme.colorScheme.error else colors.inkSoft,
        style = MaterialTheme.typography.bodySmall,
        textAlign = TextAlign.Center,
      )
      Row(Modifier.padding(bottom = Space.M).fillMaxWidth().letterPaper(), verticalAlignment = Alignment.CenterVertically) {
        Text("兑换码", Modifier.padding(horizontal = Space.M), fontFamily = songti, color = colors.ink)
        Perforation()
        BasicTextField(
          value = code,
          onValueChange = {
            code = it.take(40)
            action.clear()
            note = null
          },
          enabled = !action.busy,
          singleLine = true,
          textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.ink),
          cursorBrush = SolidColor(colors.primary),
          keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, imeAction = ImeAction.Done),
          keyboardActions = KeyboardActions(onDone = { redeem() }),
          modifier = Modifier.weight(1f).semantics { contentDescription = "输入兑换码" }.padding(Space.M),
          decorationBox = { inner ->
            Box {
              if (code.isEmpty()) Text("PINKIE-····", color = colors.inkSoft, maxLines = 1)
              inner()
            }
          },
        )
        SealButton(if (action.busy) "稍候" else "兑换", "兑换", !action.busy, onClick = redeem)
      }
    }
  }
}

@Composable
private fun Perforation() {
  val gold = stationeryGold()
  Canvas(Modifier.width(1.dp).height(68.dp)) {
    val dash = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))
    drawLine(gold, Offset.Zero, Offset(0f, size.height), strokeWidth = 1.dp.toPx(), pathEffect = dash)
  }
}

@Composable
private fun MembershipCard(member: PinkieMembership) {
  val colors = LocalGlass.current
  val gold = stationeryGold()
  val out = member.usedPercent >= 100
  val reset = member.resetsAt?.let { Instant.ofEpochMilli(it).atZone(ZoneId.systemDefault()) }
  Column(
    Modifier
      .fillMaxWidth()
      .letterPaper()
      .border(1.dp, gold, Radii.paper)
      .padding(6.dp)
      .border(1.dp, gold.copy(alpha = 0.45f), Radii.paper)
      .padding(Space.L),
    verticalArrangement = Arrangement.spacedBy(Space.XS),
  ) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      Column(Modifier.weight(1f)) {
        Text(if (out) "本周用完了" else "会籍", color = colors.inkSoft, style = MaterialTheme.typography.labelLarge)
        val recovery = reset?.format(DateTimeFormatter.ofPattern("M 月 d 日 HH:mm"))
        Text(if (out && recovery != null) recovery else member.name, fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = if (out) 28.sp else 34.sp, color = if (out) colors.primary else colors.ink)
      }
      if (!out && reset != null) Postmark(reset.format(DateTimeFormatter.ofPattern("M·d")), "重置")
    }
    val caption =
      when {
        !out -> member.usedPercent.toString() + "%  本周用量"
        reset != null -> "恢复 · " + member.name
        else -> "本周用量已用完"
      }
    Text(caption, fontFamily = songti, fontSize = 20.sp, color = colors.primary)
    RibbonProgress(member.usedPercent)
    if (dates(member).isNotBlank()) Text(dates(member), color = colors.inkSoft, style = MaterialTheme.typography.bodySmall)
  }
}

@Composable
private fun PlanTicket(
  plan: PinkiePlan,
  current: Boolean,
  earlier: List<String>,
) {
  var expanded by rememberSaveable(plan.id) { mutableStateOf(false) }
  val colors = LocalGlass.current
  val press = remember { MutableInteractionSource() }
  Row(
    Modifier
      .fillMaxWidth()
      .jelly(press, down = 0.97f)
      .letterPaper()
      .then(if (current) Modifier.border(1.dp, colors.primary, Radii.paper) else Modifier)
      .clickable(press, null, role = Role.Button) { expanded = !expanded }
      .animateContentSize()
      .padding(vertical = Space.XS),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Column(Modifier.width(82.dp), horizontalAlignment = Alignment.CenterHorizontally) {
      Text("×" + plan.times, color = colors.primary, fontFamily = songti, fontSize = 22.sp)
      Text("用量", color = colors.inkSoft, style = MaterialTheme.typography.bodySmall)
    }
    Perforation()
    Column(Modifier.weight(1f).padding(Space.M)) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Text(plan.name, Modifier.weight(1f), fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 18.sp, color = colors.ink)
        if (current) Text("当前", Modifier.rotate(-8f).border(1.dp, colors.primary, Radii.paper).padding(Space.XS), style = MaterialTheme.typography.bodySmall, color = colors.primary)
        Text(if (expanded) "  ⌃" else "  ›", color = colors.primary)
      }
      Text(
        if (expanded) plan.models.joinToString("、").ifBlank { "暂无模型" } else modelHighlight(plan.models, earlier),
        color = colors.inkSoft,
        style = MaterialTheme.typography.bodySmall,
        maxLines = if (expanded) Int.MAX_VALUE else 1,
        overflow = TextOverflow.Ellipsis,
      )
    }
  }
}

/** The ruler compares weekly capacity, not usage. Equal increments must have the same length. */
internal fun planShare(
  times: Int,
  most: Int,
): Float = (times.toFloat() / most.coerceAtLeast(1)).coerceIn(0f, 1f)
