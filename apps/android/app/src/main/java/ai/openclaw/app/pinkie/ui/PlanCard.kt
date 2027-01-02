package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.pinkie.PinkieWorkPlan
import ai.openclaw.app.pinkie.PinkieWorkPlanItem
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/** A single sheet in both chats. Only a reported completion fills the ring. */
@Composable
internal fun MobilePlanCard(
  plan: PinkieWorkPlan,
  running: Boolean,
  modifier: Modifier = Modifier,
  controls: (@Composable () -> Unit)? = null,
) {
  var expanded by remember(plan.sessionKey, plan.runId, plan.isFinished) { mutableStateOf(!plan.isFinished) }
  val colors = LocalGlass.current
  val rose = stationeryRose()
  val gold = stationeryGold()
  val progress by animateFloatAsState(plan.progressFraction, label = "planProgress")
  val toggle = if (expanded) "收起计划" else "展开计划"

  Column(
    modifier =
      modifier
        .fillMaxWidth()
        .letterPaper()
        .animateContentSize(Motion.travel())
        .padding(horizontal = 16.dp, vertical = 6.dp),
  ) {
    Row(
      modifier =
        Modifier
          .fillMaxWidth()
          .heightIn(min = 48.dp)
          .clickable(role = Role.Button, onClickLabel = toggle) { expanded = !expanded },
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      Box(Modifier.size(26.dp), contentAlignment = Alignment.Center) {
        Canvas(Modifier.size(24.dp)) {
          val ring = Stroke(width = 2.dp.toPx(), cap = StrokeCap.Round)
          drawCircle(gold.copy(alpha = 0.22f), style = ring)
          if (progress > 0f) drawArc(rose, -90f, 360f * progress, false, style = ring)
          if (!plan.isFinished) drawCircle(gold, 2.dp.toPx())
        }
        if (plan.isFinished) Icon(PocketGlyph.Check, "全部完成", Modifier.size(15.dp), tint = rose)
      }
      Text(
        text = plan.headline,
        style = MaterialTheme.typography.bodyLarge,
        fontFamily = songti,
        fontWeight = FontWeight.Bold,
        color = colors.ink,
        maxLines = 2,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier.weight(1f),
      )
      if (!plan.isFinished) {
        Text(
          text = "${plan.doneCount} / ${plan.totalCount}",
          style = MaterialTheme.typography.labelMedium,
          color = colors.inkSoft,
        )
      }
      Icon(
        imageVector = if (expanded) PocketGlyph.KeyboardArrowUp else PocketGlyph.KeyboardArrowDown,
        contentDescription = null,
        modifier = Modifier.size(18.dp),
        tint = colors.inkSoft,
      )
    }

    if (expanded) {
      Column(Modifier.padding(bottom = 6.dp)) {
        plan.items.forEachIndexed { index, item ->
          PlanStepRow(item, running, index != 0, index != plan.items.lastIndex)
        }
        if (plan.explanation.isNotBlank()) {
          Text(
            text = plan.explanation,
            style = MaterialTheme.typography.bodySmall,
            color = colors.inkSoft,
            modifier = Modifier.padding(start = 36.dp, top = 6.dp, bottom = 4.dp),
          )
        }
      }
    }
    controls?.invoke()
  }
}

@Composable
private fun PlanStepRow(
  item: PinkieWorkPlanItem,
  running: Boolean,
  before: Boolean,
  after: Boolean,
) {
  val colors = LocalGlass.current
  val rose = stationeryRose()
  val gold = stationeryGold()
  val done = item.status == "completed"
  val active = item.status == "in_progress"
  val status =
    when {
      done -> "已完成"
      active && running -> "进行中"
      active -> "未完成"
      else -> "待处理"
    }
  Row(
    modifier =
      Modifier
        .fillMaxWidth()
        .semantics(mergeDescendants = true) { stateDescription = status }
        .drawBehind {
          val x = 13.dp.toPx()
          val y = 17.dp.toPx()
          val gap = 10.dp.toPx()
          val line = gold.copy(alpha = 0.36f)
          if (before) drawLine(line, Offset(x, 0f), Offset(x, y - gap), 1.dp.toPx())
          if (after) drawLine(line, Offset(x, y + gap), Offset(x, size.height), 1.dp.toPx())
        }.padding(vertical = 7.dp),
    horizontalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    Box(Modifier.size(26.dp, 20.dp), contentAlignment = Alignment.Center) {
      if (done) {
        Icon(PocketGlyph.Check, null, Modifier.size(15.dp), tint = gold)
      } else {
        Canvas(Modifier.size(16.dp)) {
          when {
            active && running -> {
              drawCircle(rose.copy(alpha = 0.13f))
              drawCircle(rose, 3.5.dp.toPx())
            }
            active -> {
              val dx = Offset(2.dp.toPx(), 0f)
              val dy = Offset(0f, 4.dp.toPx())
              drawLine(gold, center - dx - dy, center - dx + dy, 2.dp.toPx(), StrokeCap.Round)
              drawLine(gold, center + dx - dy, center + dx + dy, 2.dp.toPx(), StrokeCap.Round)
            }
            else -> drawCircle(colors.inkSoft.copy(alpha = 0.58f), 3.5.dp.toPx(), style = Stroke(1.dp.toPx()))
          }
        }
      }
    }
    Text(
      text = item.text,
      style = MaterialTheme.typography.bodyMedium,
      fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
      color = if (active && running) rose else colors.inkSoft,
      modifier = Modifier.weight(1f),
    )
  }
}
