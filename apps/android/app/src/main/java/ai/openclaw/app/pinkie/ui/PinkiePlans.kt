package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.pinkie.PinkieLink
import ai.openclaw.app.pinkie.PinkieMembership
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.chrisbanes.haze.HazeState
import java.time.Instant
import java.time.ZoneId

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
) {
  val share = usedPercent.coerceIn(0, 100) / 100f
  Box(
    Modifier
      .fillMaxWidth()
      .height(6.dp)
      .clip(CircleShape)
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
            .background(colors.primary)
            .clickable(role = Role.Button, onClick = onUpgrade)
            .padding(horizontal = 18.dp, vertical = 9.dp),
        ) {
          Text("升级", color = colors.onPrimary, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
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
  val colors = LocalGlass.current
  val accent = MaterialTheme.colorScheme.primary
  val action = rememberAction()
  var code by rememberSaveable { mutableStateOf("") }
  var note by remember { mutableStateOf<String?>(null) }
  var picked by rememberSaveable(member.plan) { mutableStateOf(member.plan) }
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
        .background(colors.base)
        // Taps must not reach the conversation underneath.
        .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {}
        .statusBarsPadding()
        .navigationBarsPadding()
        .imePadding(),
  ) {
    Row(modifier = Modifier.padding(horizontal = 8.dp, vertical = 8.dp)) {
      BarButton(Icons.AutoMirrored.Filled.ArrowBack, "返回", onClick = onClose)
    }
    Column(modifier = Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp)) {
      Text("档位", fontSize = 32.sp, fontWeight = FontWeight.Bold, color = colors.ink)
      Row(modifier = Modifier.padding(start = 4.dp, end = 4.dp, top = 14.dp, bottom = 10.dp), verticalAlignment = Alignment.Bottom) {
        Text(usageText(member.usedPercent), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
        Text(dates(member), style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
      }
      Box(Modifier.padding(horizontal = 4.dp)) { UsageBar(member.usedPercent, track = colors.fill, fill = accent) }
      Spacer(Modifier.height(20.dp))
      Row(modifier = Modifier.fillMaxWidth().clip(Radii.cell).background(colors.fill).padding(3.dp).selectableGroup()) {
        member.plans.forEach { plan ->
          val on = plan.id == picked
          Row(
            modifier =
              Modifier
                .weight(1f)
                .height(40.dp)
                .clip(RoundedCornerShape(11.dp))
                .background(if (on) colors.cell else Color.Transparent)
                .selectable(selected = on, role = Role.Tab) { picked = plan.id },
            horizontalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
          ) {
            Text(plan.name, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = colors.ink, maxLines = 1)
            if (plan.id == member.plan) Box(Modifier.size(6.dp).background(accent, CircleShape).semantics { contentDescription = "当前档位" })
          }
        }
      }
      Spacer(Modifier.height(14.dp))
      member.plans.firstOrNull { it.id == picked }?.let { plan ->
        GlassGroup {
          Row(modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(modifier = Modifier.weight(1f)) {
              Text(if (plan.id == member.plan) "当前档位" else plan.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Bold)
              Text(if (plan.id == "free") "基础用量" else "免费档的 ${plan.times} 倍用量", style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
            }
            Text("×${plan.times}", fontSize = 28.sp, fontWeight = FontWeight.Bold, color = colors.ink)
          }
          plan.models.forEach { model ->
            GroupLine()
            Text(model, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.padding(horizontal = 16.dp, vertical = 15.dp))
          }
        }
      }
      Spacer(Modifier.height(16.dp))
    }
    Column(modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
      (action.problem ?: note)?.let {
        Text(it, color = accent, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
      }
      Text(
        "未开放购买，请使用兑换码",
        style = MaterialTheme.typography.bodySmall,
        color = colors.inkSoft,
        textAlign = TextAlign.Center,
        modifier =
          Modifier.fillMaxWidth().clip(CircleShape).clickable(role = Role.Button) {
            field.requestFocus()
            keyboard?.show()
          }.padding(vertical = 4.dp),
      )
      RedeemRow(code = code, onCode = { code = it.take(40) }, field = field, enabled = !action.busy, onRedeem = redeem)
    }
  }
}

@Composable
private fun RedeemRow(
  code: String,
  onCode: (String) -> Unit,
  field: FocusRequester,
  enabled: Boolean,
  onRedeem: () -> Unit,
) {
  val colors = LocalGlass.current
  Row(
    modifier =
      Modifier
        .fillMaxWidth()
        .heightIn(min = 56.dp)
        .clip(CircleShape)
        .background(colors.cell)
        .padding(end = 8.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    BasicTextField(
      value = code,
      onValueChange = onCode,
      singleLine = true,
      textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.ink),
      cursorBrush = SolidColor(colors.ink),
      keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, imeAction = ImeAction.Done),
      keyboardActions = KeyboardActions(onDone = { onRedeem() }),
      modifier =
        Modifier
          .weight(1f)
          .focusRequester(field)
          .semantics { contentDescription = "输入兑换码" }
          .padding(horizontal = 20.dp, vertical = 14.dp),
      decorationBox = { inner ->
        Box {
          if (code.isEmpty()) Text("兑换码", color = colors.inkSoft, style = MaterialTheme.typography.bodyLarge, maxLines = 1)
          inner()
        }
      },
    )
    Box(
      modifier =
        Modifier
          .clip(CircleShape)
          .background(if (enabled) colors.primary else colors.fill)
          .clickable(enabled = enabled, role = Role.Button, onClick = onRedeem)
          .padding(horizontal = 20.dp, vertical = 11.dp),
    ) { Text("兑换", color = if (enabled) colors.onPrimary else colors.inkSoft, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold) }
  }
}
