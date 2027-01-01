package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.pinkie.PinkieWorkPlan
import ai.openclaw.app.pinkie.PinkieWorkPlanItem
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/** Inline mobile work plan card rendered right before live progress or final output. */
@Composable
internal fun MobilePlanCard(
  plan: PinkieWorkPlan,
  running: Boolean,
  modifier: Modifier = Modifier,
) {
  var userExpanded by remember(plan.sessionKey) { mutableStateOf<Boolean?>(null) }
  LaunchedEffect(plan.isFinished) {
    if (plan.isFinished) userExpanded = null
  }
  val expanded = userExpanded ?: !plan.isFinished
  val colors = LocalGlass.current
  val wine = MaterialTheme.colorScheme.primary
  val gold = stationeryGold()
  val accent = if (plan.isFinished) colors.ok else wine

  Column(
    modifier =
      modifier
        .fillMaxWidth()
        .letterPaper()
        .animateContentSize()
        .padding(horizontal = 14.dp, vertical = 12.dp),
    verticalArrangement = Arrangement.spacedBy(Space.S),
  ) {
    Row(
      modifier =
        Modifier
          .fillMaxWidth()
          .clickable { userExpanded = !expanded },
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(Space.S),
    ) {
      Text(
        text = "计划",
        style = MaterialTheme.typography.labelSmall,
        fontFamily = songti,
        fontWeight = FontWeight.Bold,
        color = accent,
        modifier =
          Modifier
            .clip(CircleShape)
            .background(accent.copy(alpha = 0.14f))
            .padding(horizontal = 8.dp, vertical = 3.dp),
      )
      Text(
        text = plan.headline,
        style = MaterialTheme.typography.bodyMedium,
        fontFamily = songti,
        fontWeight = FontWeight.Bold,
        color = colors.ink,
        maxLines = 2,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier.weight(1f),
      )
      if (plan.isFinished) {
        Icon(PocketGlyph.Check, contentDescription = "全部完成", modifier = Modifier.size(16.dp), tint = colors.ok)
      } else {
        Text(
          text = "${plan.doneCount}/${plan.totalCount}",
          style = MaterialTheme.typography.labelSmall,
          fontWeight = FontWeight.SemiBold,
          color = colors.inkSoft,
        )
      }
      Icon(
        imageVector = if (expanded) PocketGlyph.KeyboardArrowUp else PocketGlyph.KeyboardArrowDown,
        contentDescription = if (expanded) "收起计划" else "展开计划",
        modifier = Modifier.size(18.dp),
        tint = colors.inkSoft,
      )
    }

    Box(
      modifier =
        Modifier
          .fillMaxWidth()
          .height(3.5.dp)
          .clip(CircleShape)
          .background(gold.copy(alpha = 0.24f)),
    ) {
      if (plan.doneCount > 0) {
        Box(
          modifier =
            Modifier
              .fillMaxWidth(plan.progressFraction.coerceIn(0.05f, 1f))
              .height(3.5.dp)
              .clip(CircleShape)
              .background(accent),
        )
      }
    }

    if (expanded) {
      StitchLine()
      Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
        plan.items.forEach { item -> PlanStepRow(item, running) }
      }
      if (plan.explanation.isNotBlank()) {
        Text(
          text = plan.explanation,
          style = MaterialTheme.typography.bodySmall,
          color = colors.inkSoft,
        )
      }
    }
  }
}

@Composable
private fun PlanStepRow(
  item: PinkieWorkPlanItem,
  running: Boolean,
) {
  val colors = LocalGlass.current
  val wine = MaterialTheme.colorScheme.primary
  val gold = stationeryGold()
  val done = item.status == "completed"
  val active = item.status == "in_progress"
  Row(
    modifier = Modifier.fillMaxWidth(),
    verticalAlignment = Alignment.Top,
    horizontalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    Box(
      modifier = Modifier.padding(top = 3.dp).size(14.dp),
      contentAlignment = Alignment.Center,
    ) {
      when {
        done -> Icon(PocketGlyph.Check, contentDescription = "已完成", modifier = Modifier.size(14.dp), tint = colors.ok)
        active && running -> CircularProgressIndicator(modifier = Modifier.size(12.dp), strokeWidth = 1.8.dp, color = wine)
        active -> Box(Modifier.size(8.dp).clip(CircleShape).background(gold))
        else -> Box(Modifier.size(7.dp).clip(CircleShape).background(colors.inkSoft.copy(alpha = 0.35f)))
      }
    }
    Text(
      text = item.text,
      style = MaterialTheme.typography.bodySmall,
      fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
      color = if (active) colors.ink else colors.inkSoft,
      textDecoration = if (done) TextDecoration.LineThrough else TextDecoration.None,
      modifier = Modifier.weight(1f),
    )
  }
}
