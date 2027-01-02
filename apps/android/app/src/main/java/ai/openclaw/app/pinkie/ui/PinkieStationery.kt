package ai.openclaw.app.pinkie.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.LocalDate
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sin

// 信笺: what the function pages are made of. Paper with an airmail edge, a ribbon under the page's
// name, a postmark for a date, a wax seal for the one thing the page is for.

/** Chinese titles are set in the system's Song face; the italic word beside them is Cormorant. */
internal val songti = FontFamily.Serif

@Composable
internal fun stationeryGold(): Color = if (isSystemInDarkTheme()) Color(0xFFD6AA6C) else Color(0xFFBB8547)

@Composable
internal fun stationeryRose(): Color = if (isSystemInDarkTheme()) Color(0xFFEFABC0) else Color(0xFF822744)

private const val RIBBON =
  "M2 11C30 3 56 14 84 10c10-2 15-8 9-8s-3 9 7 9c11 0 14-9 7-9-6 0-2 7 12 9 26 4 44-7 68-4"
private const val RIBBON_WIDTH = 190f
private const val RIBBON_HEIGHT = 18f

/** The page's name, one italic word, and a gold ribbon drawn under them as the page arrives. */
@Composable
internal fun PageTitle(
  title: String,
  english: String,
  modifier: Modifier = Modifier,
) {
  val gold = stationeryGold()
  val largeType = LocalDensity.current.fontScale > 1.15f
  val path = remember { PathParser().parsePathString(RIBBON).toPath() }
  val part = remember { Path() }
  val measure = remember { PathMeasure() }
  val drawn = remember { Animatable(0f) }
  LaunchedEffect(Unit) { drawn.animateTo(1f, tween(durationMillis = 720, delayMillis = 140)) }
  Column(modifier) {
    Row(verticalAlignment = Alignment.Bottom) {
      Text(title, fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = if (largeType) 27.sp else 30.sp, color = LocalGlass.current.ink)
      Spacer(Modifier.width(Space.S))
      Text(
        english,
        fontFamily = cormorant,
        fontWeight = FontWeight.Medium,
        fontStyle = FontStyle.Italic,
        fontSize = if (largeType) 22.sp else 26.sp,
        maxLines = 1,
        color = MaterialTheme.colorScheme.primary,
      )
    }
    Canvas(Modifier.size(width = 172.dp, height = 16.dp)) {
      part.rewind()
      measure.setPath(path, false)
      measure.getSegment(0f, measure.length * drawn.value, part, true)
      scale(size.width / RIBBON_WIDTH, size.height / RIBBON_HEIGHT, pivot = Offset.Zero) {
        drawPath(part, gold, style = Stroke(width = 1.7f, cap = StrokeCap.Round))
      }
    }
  }
}

private fun DrawScope.seal(wax: Color) {
  val radius = size.minDimension / 2f
  val edge = Path()
  for (step in 0..72) {
    val angle = step / 72f * 2f * PI.toFloat()
    val reach = radius * (0.91f + 0.052f * sin(angle * 7f + 1f) + 0.034f * sin(angle * 11f))
    val x = center.x + reach * cos(angle)
    val y = center.y + reach * sin(angle)
    if (step == 0) edge.moveTo(x, y) else edge.lineTo(x, y)
  }
  edge.close()
  // Offset impressions give the irregular wax a soft contact edge without a shadow layer.
  for (drop in 1..5) {
    translate(top = drop.dp.toPx()) { drawPath(edge, Color.Black.copy(alpha = 0.05f)) }
  }
  val light = Offset(size.width * 0.35f, size.height * 0.3f)
  drawPath(edge, Brush.radialGradient(listOf(lerp(wax, Color.White, 0.18f), wax, lerp(wax, Color.Black, 0.36f)), light, size.width * 0.75f))
  drawCircle(Color.Black.copy(alpha = 0.22f), radius * 0.66f, style = Stroke(width = 2.dp.toPx()))
  drawCircle(Color.White.copy(alpha = 0.28f), radius * 0.66f, center + Offset(0f, 1.dp.toPx()), style = Stroke(width = 1.dp.toPx()))
}

/**
 * A wax seal, pressed on as it arrives. A page has one at most, on the thing it is for.
 * [label] is what it does, for the screen reader; [text] is what is written in the wax.
 */
@Composable
internal fun SealButton(
  text: String,
  label: String,
  enabled: Boolean,
  modifier: Modifier = Modifier,
  onClick: () -> Unit,
) {
  val wax = MaterialTheme.colorScheme.primary
  val press = remember { MutableInteractionSource() }
  val haptics = LocalHapticFeedback.current
  val landed = remember { Animatable(0f) }
  LaunchedEffect(Unit) { landed.animateTo(1f, spring(dampingRatio = 0.5f, stiffness = 260f)) }
  Box(
    modifier
      .size(68.dp)
      .graphicsLayer {
        val large = 1.45f - 0.45f * landed.value
        scaleX = large
        scaleY = large
        rotationZ = -12f * (1f - landed.value)
        alpha = landed.value.coerceIn(0f, 1f) * if (enabled) 1f else 0.5f
      }.jelly(press, down = 0.9f)
      .semantics { contentDescription = label }
      .clickable(press, null, enabled = enabled) {
        haptics.performHapticFeedback(HapticFeedbackType.Confirm)
        onClick()
      }.drawBehind { seal(wax) },
    contentAlignment = Alignment.Center,
  ) {
    Text(text, fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 15.sp, color = LocalGlass.current.onPrimary)
  }
}

/** A round postmark with its three wavy lines, for the day something is due or renews. */
@Composable
internal fun Postmark(
  date: String,
  note: String,
  modifier: Modifier = Modifier,
) {
  val gold = stationeryGold()
  val measurer = rememberTextMeasurer()
  val big = TextStyle(color = gold, fontFamily = cormorant, fontStyle = FontStyle.Italic, fontSize = 17.sp)
  val small = TextStyle(color = gold, fontFamily = songti, fontSize = 9.sp)
  Canvas(modifier.size(width = 92.dp, height = 62.dp)) {
    val middle = Offset(31.dp.toPx(), 31.dp.toPx())
    rotate(-9f, pivot = middle) {
      val line = Stroke(width = 1.1.dp.toPx())
      drawCircle(gold, 28.dp.toPx(), middle, style = line)
      val dots = PathEffect.dashPathEffect(floatArrayOf(2.dp.toPx(), 2.5.dp.toPx()))
      drawCircle(gold, 22.dp.toPx(), middle, style = Stroke(width = 1.dp.toPx(), pathEffect = dots))
      for (row in 0..2) {
        val y = middle.y - 9.dp.toPx() + row * 9.dp.toPx()
        val wave = Path()
        wave.moveTo(middle.x + 27.dp.toPx(), y)
        for (hump in 0..3) {
          val x = middle.x + 27.dp.toPx() + hump * 8.dp.toPx()
          wave.quadraticTo(x + 4.dp.toPx(), y + if (hump % 2 == 0) -4.dp.toPx() else 4.dp.toPx(), x + 8.dp.toPx(), y)
        }
        drawPath(wave, gold, style = line)
      }
      val day = measurer.measure(date, big)
      drawText(day, topLeft = Offset(middle.x - day.size.width / 2f, middle.y - day.size.height * 0.68f))
      val words = measurer.measure(note, small)
      drawText(words, topLeft = Offset(middle.x - words.size.width / 2f, middle.y + 4.dp.toPx()))
    }
  }
}

/** The slanted red and blue along the top of an airmail envelope. */
@Composable
internal fun Modifier.airmail(): Modifier {
  val red = MaterialTheme.colorScheme.primary
  val blue = if (isSystemInDarkTheme()) Color(0xFF6F8CA6) else Color(0xFF9DB7CC)
  return drawWithContent {
    drawContent()
    val tall = 6.dp.toPx()
    val wide = 14.dp.toPx()
    var x = 0f
    var odd = false
    while (x < size.width) {
      val stripe = Path()
      stripe.moveTo(x + tall * 0.6f, 0f)
      stripe.lineTo(x + tall * 0.6f + wide, 0f)
      stripe.lineTo(x + wide, tall)
      stripe.lineTo(x, tall)
      stripe.close()
      drawPath(stripe, if (odd) blue else red)
      x += 22.dp.toPx()
      odd = !odd
    }
  }
}

/** A row of stitches between lines on the same sheet. */
@Composable
internal fun StitchLine(modifier: Modifier = Modifier) {
  val gold = stationeryGold()
  Canvas(modifier.fillMaxWidth().height(1.dp)) {
    drawLine(
      gold.copy(alpha = 0.55f),
      Offset(0f, size.height / 2f),
      Offset(size.width, size.height / 2f),
      strokeWidth = 1.dp.toPx(),
      pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 4.dp.toPx())),
    )
  }
}

/** A group's name on its own slip of paper, so the flowers behind never swallow it, then a gold rule. */
@Composable
internal fun RuleHead(
  text: String,
  tint: Color,
  modifier: Modifier = Modifier,
) {
  Row(modifier.fillMaxWidth().padding(top = Space.S), verticalAlignment = Alignment.CenterVertically) {
    Text(
      text,
      // Written straight on the page, as on the approved sheet.
      Modifier.padding(horizontal = Space.XS, vertical = Space.XS),
      fontFamily = songti,
      fontWeight = FontWeight.SemiBold,
      fontSize = 15.sp,
      color = tint,
    )
    Box(
      Modifier
        .padding(start = Space.S)
        .weight(1f)
        .height(1.dp)
        .background(stationeryGold().copy(alpha = 0.5f)),
    )
  }
}

/** A sheet or stamp lying on the panel: a step lighter than it, by day and by night. */
@Composable
internal fun sheetPaper(): Color = if (isSystemInDarkTheme()) Color(0xFF4A374F) else Color(0xFFFFFAF3)

/** How far a stamp's teeth bite in. Content keeps this much clear, plus its own space. */
internal val TOOTH = 2.6.dp

private fun stampEdge(
  size: Size,
  r: Float,
): Path {
  val path = Path()
  path.moveTo(0f, 0f)

  fun side(
    from: Offset,
    to: Offset,
    start: Float,
  ) {
    val length = hypot(to.x - from.x, to.y - from.y)
    val bites = max(2, (length / (r * 3.1f)).roundToInt())
    val step = length / bites
    val along = Offset((to.x - from.x) / length, (to.y - from.y) / length)
    repeat(bites) { i -> path.arcTo(Rect(from + along * (i * step + step / 2f), r), start, -180f, false) }
    path.lineTo(to.x, to.y)
  }
  val (width, height) = size
  side(Offset.Zero, Offset(width, 0f), 180f)
  side(Offset(width, 0f), Offset(width, height), 270f)
  side(Offset(width, height), Offset(0f, height), 0f)
  side(Offset(0f, height), Offset.Zero, 90f)
  path.close()
  return path
}

/**
 * A stamp behind its content. The shadow is two offset copies of the outline, not an elevation:
 * the outline is concave and the software renderer in the test emulator does not survive that.
 */
internal fun Modifier.stamp(paper: Color): Modifier =
  drawWithCache {
    val edge = stampEdge(size, TOOTH.toPx())
    val shade = Color(0xFF3A2018)
    onDrawBehind {
      translate(top = 3.dp.toPx()) { drawPath(edge, shade.copy(alpha = 0.06f)) }
      translate(top = 1.dp.toPx()) { drawPath(edge, shade.copy(alpha = 0.08f)) }
      drawPath(edge, paper)
    }
  }

/** How much of the week is used, as a ribbon drawn along as far as that, ending in a bow. */
@Composable
internal fun RibbonProgress(
  percent: Int?,
  modifier: Modifier = Modifier,
) {
  val gold = stationeryGold()
  val full = MaterialTheme.colorScheme.error
  val wine = if (percent != null && percent >= 100) full else MaterialTheme.colorScheme.primary
  val drawn = remember { Animatable(0f) }
  LaunchedEffect(percent) {
    if (percent == null) {
      if (android.animation.ValueAnimator.areAnimatorsEnabled()) {
        drawn.animateTo(1f, infiniteRepeatable(tween(1400), RepeatMode.Reverse))
      } else {
        drawn.snapTo(1f)
      }
    } else {
      drawn.animateTo(percent.coerceIn(0, 100) / 100f, tween(durationMillis = 700, delayMillis = 140))
    }
  }
  Canvas(modifier.fillMaxWidth().height(24.dp).semantics { if (percent != null) contentDescription = "已用 $percent%" }) {
    // Drawn on a 230 x 24 strip, stretched to the width there is.
    val x = size.width / 230f
    val y = size.height / 24f
    val band =
      Path().apply {
        moveTo(4f * x, 14f * y)
        cubicTo(40f * x, 5f * y, 66f * x, 20f * y, 104f * x, 13f * y)
        cubicTo(142f * x, 6f * y, 170f * x, 6f * y, 206f * x, 13f * y)
      }
    val bow =
      Path().apply {
        moveTo(206f * x, 13f * y)
        relativeCubicTo(8f * x, -10f * y, 20f * x, -9f * y, 17f * x, -1f * y)
        relativeCubicTo(-3f * x, 8f * y, -13f * x, 4f * y, -17f * x, 1f * y)
        relativeCubicTo(-2f * x, 9f * y, 6f * x, 13f * y, 9f * x, 9f * y)
        moveTo(206f * x, 13f * y)
        relativeCubicTo(-1f * x, 7f * y, -5f * x, 10f * y, -9f * x, 10f * y)
      }
    drawPath(band, gold.copy(alpha = 0.55f), style = Stroke(width = 2.dp.toPx(), cap = StrokeCap.Round))
    // A sliver shows even at one in a hundred.
    val reach = if (drawn.value > 0f) max(drawn.value * 202f, 12f) else 0f
    clipRect(right = (4f + reach) * x) { drawPath(band, wine, style = Stroke(width = 5.dp.toPx(), cap = StrokeCap.Round)) }
    drawPath(bow, gold, style = Stroke(width = 1.6.dp.toPx(), cap = StrokeCap.Round))
  }
}

/** Search written on a gold line. */
@Composable
internal fun SearchLine(
  value: String,
  hint: String,
  modifier: Modifier = Modifier,
  onChange: (String) -> Unit,
) {
  val gold = stationeryGold()
  val colors = LocalGlass.current
  BasicTextField(
    value = value,
    onValueChange = onChange,
    singleLine = true,
    textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.ink),
    cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
    modifier = modifier.fillMaxWidth().semantics { contentDescription = hint },
    decorationBox = { field ->
      Row(
        Modifier
          .heightIn(min = 48.dp)
          .drawBehind { drawLine(gold, Offset(0f, size.height), Offset(size.width, size.height), strokeWidth = 1.5.dp.toPx()) },
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Canvas(Modifier.padding(end = Space.M).size(18.dp)) {
          val unit = size.width / 18f
          drawCircle(gold, 5.5f * unit, Offset(7.5f * unit, 7.5f * unit), style = Stroke(1.6f * unit))
          drawLine(gold, Offset(12f * unit, 12f * unit), Offset(17f * unit, 17f * unit), strokeWidth = 1.6f * unit, cap = StrokeCap.Round)
        }
        Box(Modifier.weight(1f)) {
          if (value.isEmpty()) Text(hint, style = MaterialTheme.typography.bodyLarge, color = colors.inkSoft, maxLines = 1)
          field()
        }
      }
    },
  )
}

/** One of a few kinds, as a stamp; the chosen one is inked. */
@Composable
internal fun StampChip(
  words: String,
  on: Boolean,
  modifier: Modifier = Modifier,
  enabled: Boolean = true,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  val press = remember { MutableInteractionSource() }
  Box(
    modifier
      .jelly(press, down = 0.95f)
      .stamp(if (on) MaterialTheme.colorScheme.primary else sheetPaper())
      .semantics { selected = on }
      .clickable(press, null, enabled = enabled, role = Role.Tab, onClick = onClick)
      .heightIn(min = 40.dp)
      .widthIn(min = 68.dp)
      .padding(horizontal = Space.L),
    contentAlignment = Alignment.Center,
  ) {
    Text(words, fontFamily = songti, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.labelLarge, color = if (on) colors.onPrimary else colors.ink)
  }
}

/**
 * The wax seal that is not pressed on as the page arrives: it stands there, sinks under the finger and
 * stamps back. [content] is drawn in the wax.
 */
@Composable
internal fun WaxSeal(
  label: String,
  enabled: Boolean,
  modifier: Modifier = Modifier,
  onClick: () -> Unit,
  content: @Composable () -> Unit,
) {
  val wax = MaterialTheme.colorScheme.primary
  val press = remember { MutableInteractionSource() }
  val haptics = LocalHapticFeedback.current
  Box(
    modifier
      .size(64.dp)
      .graphicsLayer { alpha = if (enabled) 1f else 0.5f }
      .jelly(press, down = 0.9f)
      .semantics { contentDescription = label }
      .clickable(press, null, enabled = enabled, role = Role.Button) {
        haptics.performHapticFeedback(HapticFeedbackType.Confirm)
        onClick()
      }.drawBehind { seal(wax) },
    contentAlignment = Alignment.Center,
  ) { content() }
}

@Composable
internal fun Modifier.letterPaper(airmail: Boolean = false): Modifier {
  val face = lift(Radii.paper).background(sheetPaper(), Radii.paper)
  return if (airmail) face.clip(Radii.paper).airmail() else face
}

/** A page with nothing on it yet: a letter waiting to be written, with one seal to start it. */
@Composable
internal fun EmptyLetter(
  kind: String,
  title: String,
  icon: ImageVector,
  modifier: Modifier = Modifier,
  seal: @Composable BoxScope.() -> Unit,
) {
  val colors = LocalGlass.current
  val day = LocalDate.now()
  Box(modifier.fillMaxWidth().padding(bottom = Space.XL)) {
    Column(
      Modifier.fillMaxWidth().letterPaper(airmail = true).padding(start = 20.dp, end = 20.dp, top = Space.XL, bottom = 44.dp),
      verticalArrangement = Arrangement.spacedBy(Space.L),
    ) {
      Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(kind, Modifier.weight(1f), color = colors.primary, fontFamily = songti, fontWeight = FontWeight.Bold, letterSpacing = 3.sp)
        Postmark("${day.monthValue}·${day.dayOfMonth}", kind)
        Box(
          Modifier
            .size(52.dp, 60.dp)
            .stamp(sheetPaper())
            .padding(Space.S)
            .border(1.dp, stationeryGold().copy(alpha = 0.5f)),
          contentAlignment = Alignment.Center,
        ) {
          Icon(icon, null, Modifier.size(24.dp), tint = stationeryGold())
        }
      }
      Text(title, fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 26.sp, lineHeight = 34.sp, color = colors.ink)
      StitchLine()
      StitchLine(Modifier.padding(top = Space.M))
    }
    seal()
  }
}
