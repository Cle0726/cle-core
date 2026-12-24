package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.R
import ai.openclaw.app.pinkie.PinkieLink
import ai.openclaw.app.pinkie.PinkieMembership
import ai.openclaw.app.pinkie.PinkiePlan
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.chrisbanes.haze.HazeState
import java.time.Instant
import java.time.ZoneId
import kotlin.math.ln
import kotlin.math.max

/** The website's print look: cream paper, deep rose, fine double rules. */
@Immutable
private data class PaperColors(
  val paper: Color,
  val ink: Color,
  val soft: Color,
  val rule: Color,
  val rule2: Color,
  val rose: Color,
  val roseInk: Color,
  val wash: Color,
  val onRose: Color,
)

private val dayPaper =
  PaperColors(
    paper = Color(0xFFFBF8F1),
    ink = Color(0xFF2C2321),
    soft = Color(0xFF655C55),
    rule = Color(0xFFD9CFC1),
    rule2 = Color(0xFFB4A08A),
    rose = Color(0xFF822744),
    roseInk = Color(0xFF822744),
    wash = Color(0x0E822744),
    onRose = Color(0xFFFBF8F1),
  )

private val nightPaper =
  PaperColors(
    paper = Color(0xFF221B1D),
    ink = Color(0xFFF2E8E1),
    soft = Color(0xFFBFAEA6),
    rule = Color(0xFF47393B),
    rule2 = Color(0xFF6D5A57),
    rose = Color(0xFFA8385C),
    roseInk = Color(0xFFEB9AB2),
    wash = Color(0x14EB9AB2),
    onRose = Color(0xFFFFF6F2),
  )

/** The same italic serif the website uses; Latin only, so Chinese falls back to the system serif. */
private val cormorant = FontFamily(Font(R.font.pinkie_cormorant_italic, FontWeight.Medium, FontStyle.Italic))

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

@Composable
private fun UsageBar(
  usedPercent: Int,
  track: Color,
  fill: Color,
  height: Dp = 6.dp,
  shape: Shape = CircleShape,
) {
  val share = usedPercent.coerceIn(0, 100) / 100f
  Box(
    Modifier
      .fillMaxWidth()
      .height(height)
      .clip(shape)
      .background(track)
      .semantics {
        contentDescription = "本周用量"
        progressBarRangeInfo = ProgressBarRangeInfo(share, 0f..1f)
      },
  ) {
    Box(Modifier.fillMaxHeight().fillMaxWidth(share).background(fill))
  }
}

/** What the account menu shows: the tier, this week's usage and the way to the plans page. */
@Composable
internal fun MembershipCell(
  member: PinkieMembership,
  onUpgrade: () -> Unit,
) {
  val colors = LocalGlass.current
  GlassGroup {
    Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Text(member.name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
        Box(
          Modifier
            .clip(CircleShape)
            .background(colors.ink)
            .clickable(role = Role.Button, onClick = onUpgrade)
            .padding(horizontal = 18.dp, vertical = 9.dp),
        ) {
          Text("升级", color = colors.sky[1], style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
        }
      }
      Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(usageText(member.usedPercent), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
        Text(dates(member), style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
      }
      UsageBar(member.usedPercent, track = colors.line, fill = MaterialTheme.colorScheme.primary)
    }
  }
}

/** From four fifths on, a line above the composer says where the week stands. */
@Composable
internal fun UsageNotice(
  member: PinkieMembership,
  behind: HazeState,
  onClick: () -> Unit,
) {
  if (member.usedPercent < 80) return
  Text(
    "${usageText(member.usedPercent)} · 查看档位",
    style = MaterialTheme.typography.labelLarge,
    color = if (member.usedPercent >= 100) MaterialTheme.colorScheme.error else LocalGlass.current.ink,
    modifier =
      Modifier
        .glass(behind, CircleShape)
        .clickable(role = Role.Button, onClick = onClick)
        .padding(horizontal = 16.dp, vertical = 9.dp),
  )
}

/** The four tiers, on their own page. Nothing is sold here: a tier is opened with a code. */
@Composable
internal fun PlansScreen(
  member: PinkieMembership,
  link: PinkieLink,
  onClose: () -> Unit,
) {
  BackHandler(onBack = onClose)
  val paper = if (isSystemInDarkTheme()) nightPaper else dayPaper
  val action = rememberAction()
  var code by rememberSaveable { mutableStateOf("") }
  var note by remember { mutableStateOf<String?>(null) }
  val field = remember { FocusRequester() }
  val keyboard = LocalSoftwareKeyboardController.current
  val redeem = {
    val typed = code.trim()
    note = if (typed.isEmpty()) "请填写兑换码。" else null
    if (typed.isNotEmpty()) {
      action.run {
        link.redeem(typed)
        code = ""
        note = "已开通 ${link.membership.value?.name.orEmpty()}。"
      }
    }
  }
  Column(
    modifier =
      Modifier
        .fillMaxSize()
        .background(paper.paper)
        // Taps must not reach the conversation underneath.
        .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {}
        .statusBarsPadding()
        .navigationBarsPadding()
        .imePadding(),
  ) {
    Column(modifier = Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(12.dp)) {
      Column(
        modifier =
          Modifier
            .fillMaxWidth()
            .border(1.dp, paper.rule, RoundedCornerShape(20.dp))
            .padding(6.dp)
            .border(1.dp, paper.rule, RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 18.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
      ) {
        PlansHeader(member, paper, onClose)
        DoubleRule(paper.rule2)
        val most = max(2, member.plans.maxOfOrNull { it.times } ?: 2)
        Column {
          member.plans.forEachIndexed { index, plan ->
            if (index > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(paper.rule))
            PlanRow(plan = plan, current = plan.id == member.plan, most = most, paper = paper) {
              field.requestFocus()
              keyboard?.show()
            }
          }
        }
        DoubleRule(paper.rule2)
      }
    }
    Column(modifier = Modifier.padding(start = 14.dp, end = 14.dp, top = 6.dp, bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
      (action.problem ?: note)?.let {
        Text(it, color = paper.roseInk, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
      }
      RedeemTicket(code = code, onCode = { code = it.take(40) }, paper = paper, field = field, enabled = !action.busy, onRedeem = redeem)
    }
  }
}

@Composable
private fun PlansHeader(
  member: PinkieMembership,
  paper: PaperColors,
  onClose: () -> Unit,
) {
  Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Diamond(paper.roseInk, 6.dp)
        Text("会员", color = paper.roseInk, fontSize = 12.sp, letterSpacing = 4.sp)
        Box(Modifier.width(30.dp).height(1.dp).background(paper.rule2))
      }
      Text("四种档位", color = paper.ink, fontSize = 27.sp, fontFamily = FontFamily.Serif, fontWeight = FontWeight.SemiBold, letterSpacing = 2.sp)
      Text(listOf(usageText(member.usedPercent), dates(member)).filter { it.isNotEmpty() }.joinToString(" · "), color = paper.soft, fontSize = 13.sp)
      UsageBar(member.usedPercent, track = paper.rule, fill = paper.roseInk, height = 4.dp, shape = RectangleShape)
    }
    Box(
      modifier =
        Modifier
          .size(36.dp)
          .clip(CircleShape)
          .border(1.dp, paper.rule, CircleShape)
          .clickable(role = Role.Button, onClick = onClose)
          .semantics { contentDescription = "关闭" },
      contentAlignment = Alignment.Center,
    ) { Text("✕", color = paper.ink, fontSize = 14.sp) }
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PlanRow(
  plan: PinkiePlan,
  current: Boolean,
  most: Int,
  paper: PaperColors,
  onBuy: () -> Unit,
) {
  Column(
    modifier =
      Modifier
        .fillMaxWidth()
        .background(if (current) paper.wash else Color.Transparent)
        .padding(horizontal = 8.dp, vertical = 16.dp),
    verticalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
      if (plan.id == "free") {
        Text(plan.name, color = paper.roseInk, fontSize = 26.sp, fontFamily = FontFamily.Serif, fontWeight = FontWeight.SemiBold, letterSpacing = 3.sp)
      } else {
        Text(plan.name, color = paper.roseInk, fontSize = 40.sp, fontFamily = cormorant, fontStyle = FontStyle.Italic, fontWeight = FontWeight.Medium)
      }
      if (current) Seal(paper)
      Spacer(Modifier.weight(1f))
      Column(horizontalAlignment = Alignment.End) {
        Text("×${plan.times}", color = paper.ink, fontSize = 32.sp, fontFamily = cormorant, fontStyle = FontStyle.Italic, fontWeight = FontWeight.Medium)
        Text(if (plan.id == "free") "基础用量" else "免费档的 ${plan.times} 倍用量", color = paper.soft, fontSize = 12.sp)
      }
    }
    Scale(share = (ln(plan.times.coerceAtLeast(1).toFloat()) / ln(most.toFloat())).coerceIn(0.07f, 1f), color = paper.roseInk, base = paper.rule2)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
      plan.models.forEach { model ->
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
          Diamond(paper.rule2, 4.dp)
          Text(model, color = paper.soft, fontSize = 13.sp)
        }
      }
    }
    if (current) {
      Text("当前档位", color = paper.roseInk, fontSize = 13.sp, fontFamily = FontFamily.Serif, fontWeight = FontWeight.SemiBold, letterSpacing = 3.sp)
    } else if (plan.id != "free") {
      Box(
        Modifier
          .fillMaxWidth()
          .clip(CircleShape)
          .border(1.dp, paper.rule2, CircleShape)
          .clickable(role = Role.Button, onClick = onBuy)
          .padding(horizontal = 16.dp, vertical = 11.dp),
        contentAlignment = Alignment.Center,
      ) { Text("未开放购买，请使用兑换码", color = paper.ink, fontSize = 13.sp) }
    }
  }
}

/** A round red stamp on the tier in use. */
@Composable
private fun Seal(paper: PaperColors) {
  Box(
    modifier =
      Modifier
        .rotate(-8f)
        .size(38.dp)
        .border(1.5.dp, paper.roseInk, CircleShape)
        .padding(3.dp)
        .border(1.dp, paper.roseInk, CircleShape),
    contentAlignment = Alignment.Center,
  ) { Text("当前", color = paper.roseInk, fontSize = 11.sp, fontFamily = FontFamily.Serif, fontWeight = FontWeight.SemiBold) }
}

/** Engraved ticks: the longer the row, the more the tier allows. */
@Composable
private fun Scale(
  share: Float,
  color: Color,
  base: Color,
) {
  Canvas(Modifier.fillMaxWidth().height(10.dp)) {
    val step = 4.5.dp.toPx()
    val tick = 1.5.dp.toPx()
    var x = 0f
    while (x < size.width * share) {
      drawRect(color, topLeft = Offset(x, 0f), size = Size(tick, size.height - 2.dp.toPx()))
      x += step
    }
    drawRect(base, topLeft = Offset(0f, size.height - 1.dp.toPx()), size = Size(size.width, 1.dp.toPx()))
  }
}

@Composable
private fun DoubleRule(color: Color) {
  Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
    Box(Modifier.fillMaxWidth().height(1.dp).background(color))
    Box(Modifier.fillMaxWidth().height(1.dp).background(color))
  }
}

@Composable
private fun Diamond(
  color: Color,
  size: Dp,
) {
  Box(Modifier.size(size).rotate(45f).background(color))
}

/** The redeem field as a torn-off ticket: label, a perforated line, the code, the button. */
@Composable
private fun RedeemTicket(
  code: String,
  onCode: (String) -> Unit,
  paper: PaperColors,
  field: FocusRequester,
  enabled: Boolean,
  onRedeem: () -> Unit,
) {
  Row(
    modifier =
      Modifier
        .fillMaxWidth()
        .heightIn(min = 56.dp)
        .border(1.dp, paper.rule2, CircleShape)
        .padding(end = 6.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Text("兑换码", color = paper.ink, fontSize = 14.sp, fontFamily = FontFamily.Serif, fontWeight = FontWeight.SemiBold, letterSpacing = 2.sp, modifier = Modifier.padding(start = 18.dp, end = 14.dp))
    Canvas(Modifier.width(2.dp).height(54.dp)) {
      val dash = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))
      drawLine(paper.rule2, Offset(size.width / 2, 0f), Offset(size.width / 2, size.height), strokeWidth = 1.5.dp.toPx(), pathEffect = dash)
    }
    BasicTextField(
      value = code,
      onValueChange = onCode,
      singleLine = true,
      textStyle = MaterialTheme.typography.bodyLarge.copy(color = paper.ink, letterSpacing = 1.sp),
      cursorBrush = SolidColor(paper.roseInk),
      keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, imeAction = ImeAction.Done),
      keyboardActions = KeyboardActions(onDone = { onRedeem() }),
      modifier =
        Modifier
          .weight(1f)
          .focusRequester(field)
          .semantics { contentDescription = "输入兑换码" }
          .padding(horizontal = 12.dp, vertical = 14.dp),
      decorationBox = { inner ->
        Box {
          if (code.isEmpty()) Text("PINKIE-····-····", color = paper.soft.copy(alpha = 0.7f), style = MaterialTheme.typography.bodyLarge, maxLines = 1)
          inner()
        }
      },
    )
    Box(
      modifier =
        Modifier
          .clip(CircleShape)
          .background(if (enabled) paper.rose else paper.rose.copy(alpha = 0.45f))
          .clickable(enabled = enabled, role = Role.Button, onClick = onRedeem)
          .padding(horizontal = 22.dp, vertical = 12.dp),
    ) { Text("兑换", color = paper.onRose, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 3.sp) }
  }
}
