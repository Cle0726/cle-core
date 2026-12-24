package ai.openclaw.app.pinkie.ui

import android.os.Build
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeProgressive
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.HazeStyle
import dev.chrisbanes.haze.HazeTint
import dev.chrisbanes.haze.hazeEffect
import kotlinx.coroutines.CancellationException

/** The look shared with the desktop app. Deep berry is the user, bright pink is Pinkie; everything else is porcelain and ink. */
@Immutable
internal data class GlassColors(
  /** The one quiet ground behind every page. */
  val base: Color,
  /** Frosted panels that float over content. */
  val glass: Color,
  /** Fallback fill on Android < 12 where RenderEffect blur is unavailable. */
  val glassFallback: Color,
  val hairline: Color,
  /** Cards, grouped cells and Pinkie's own words. */
  val cell: Color,
  /** Secondary buttons and anything resting inside a cell. */
  val fill: Color,
  /** The user's own words. */
  val mine: Color,
  val onMine: Color,
  /** A top-bar key: the icon alone, 44 dp to touch. */
@Composable
internal fun BarButton(
  icon: ImageVector,
  label: String,
  enabled: Boolean = true,
  onClick: () -> Unit,
) {
  val source = remember { MutableInteractionSource() }
  Box(
    modifier =
      Modifier
        .size(46.dp)
        .jelly(source, down = 0.86f)
        .clip(CircleShape)
        .clickable(interactionSource = source, indication = LocalIndication.current, enabled = enabled, onClick = onClick),
    contentAlignment = Alignment.Center,
  ) {
    Icon(icon, contentDescription = label, modifier = Modifier.size(23.dp), tint = LocalGlass.current.ink.copy(alpha = if (enabled) 1f else 0.35f))
  }
}

/** The one main action of a page. */
  val primary: Color,
  val onPrimary: Color,
  /** A chosen row, still read with [ink]. */
  val picked: Color,
  val ink: Color,
  val inkSoft: Color,
  /** Divider inside a cell. */
  val line: Color,
  val ok: Color,
  val shadow: Color,
  val scrim: Color,
  val bubble: Color = cell,
)

private val pinkDay =
  GlassColors(
    base = Color(0xFFE8E8EB),
    glass = Color(0xFFF7F7F9).copy(alpha = 0.82f),
    glassFallback = Color(0xFFF7F7F9).copy(alpha = 0.96f),
    hairline = Color(0xFF14121A).copy(alpha = 0.09f),
    cell = Color(0xFFF7F7F9),
    fill = Color(0xFFDDDDE1),
    mine = Color(0xFF4A1D33),
    onMine = Color(0xFFFBF3F6),
    primary = Color(0xFF1C1B1F),
    onPrimary = Color(0xFFF7F7F9),
    picked = Color(0xFF1C1B1F).copy(alpha = 0.08f),
    ink = Color(0xFF1C1B1F),
    inkSoft = Color(0xFF55545B),
    line = Color(0xFF14121A).copy(alpha = 0.09f),
    ok = Color(0xFF1F6B45),
    shadow = Color(0xFF14121A).copy(alpha = 0.14f),
    scrim = Color(0xFF14121A).copy(alpha = 0.28f),
  )

private val pinkNight =
  GlassColors(
    base = Color(0xFF110D0F),
    glass = Color(0xFF282024).copy(alpha = 0.74f),
    glassFallback = Color(0xFF282024).copy(alpha = 0.96f),
    hairline = Color(0xFFFFE8F0).copy(alpha = 0.09f),
    cell = Color(0xFF1C1719),
    fill = Color(0xFF272023),
    mine = Color(0xFF5A2540),
    onMine = Color(0xFFFBEFF4),
    primary = Color(0xFFF4ECEF),
    onPrimary = Color(0xFF2A0F1C),
    picked = Color(0xFFFFE8F0).copy(alpha = 0.12f),
    ink = Color(0xFFF4ECEF),
    inkSoft = Color(0xFFA99CA2),
    line = Color(0xFFFFE8F0).copy(alpha = 0.08f),
    ok = Color(0xFF6FCB98),
    shadow = Color.Black.copy(alpha = 0.55f),
    scrim = Color.Black.copy(alpha = 0.45f),
  )

// The desktop's project mode: only the user's own colour turns teal; grounds and ink stay.
private val tealDay = pinkDay.copy(mine = Color(0xFF123C3C))

private val tealNight =
  pinkNight.copy(
    mine = Color(0xFF154544),
    onPrimary = Color(0xFF0A2221),
  )

internal val dayGlass: GlassColors get() = if (PinkieSkin.teal) tealDay else pinkDay

internal val nightGlass: GlassColors get() = if (PinkieSkin.teal) tealNight else pinkNight

internal val LocalGlass = staticCompositionLocalOf { dayGlass }

internal object Radii {
  val sheet = RoundedCornerShape(32.dp)
  val card = RoundedCornerShape(18.dp)
  val cell = RoundedCornerShape(14.dp)
}

internal fun glassRim(colors: GlassColors): Brush = SolidColor(colors.hairline)

/** One near-neutral ground; depth comes from edges, shadows and the content behind the glass. */
@Composable
internal fun Backdrop(
  modifier: Modifier = Modifier,
  content: @Composable BoxScope.() -> Unit = {},
) {
  Box(modifier = modifier.fillMaxSize().background(LocalGlass.current.base), content = content)
}

/** Frosted panel over whatever [behind] draws, with a hairline edge and a soft shadow. */
@Composable
internal fun Modifier.glass(
  behind: HazeState,
  shape: Shape,
  elevation: Dp = 12.dp,
): Modifier {
  val colors = LocalGlass.current
  val canBlur = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
  val style =
    HazeStyle(
      backgroundColor = colors.base,
      tint = HazeTint(if (canBlur) colors.glass else colors.glassFallback),
      blurRadius = if (canBlur) 30.dp else 0.dp,
      noiseFactor = if (canBlur) 0.045f else 0f,
    )
  return shadow(elevation = elevation, shape = shape, ambientColor = colors.shadow, spotColor = colors.shadow, clip = false)
    .clip(shape)
    .hazeEffect(state = behind, style = style)
    .border(1.dp, glassRim(colors), shape)
}

/** Soft blur under the floating top bar that fades out downwards, so messages never collide with it. */
@Composable
internal fun Modifier.glassFade(behind: HazeState): Modifier {
  val colors = LocalGlass.current
  val canBlur = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
  val style =
    HazeStyle(
      backgroundColor = colors.base,
      tint = HazeTint(colors.base.copy(alpha = if (canBlur) 0.44f else 0.82f)),
      blurRadius = if (canBlur) 28.dp else 0.dp,
      noiseFactor = 0f,
    )
  return hazeEffect(state = behind, style = style) {
    progressive = HazeProgressive.verticalGradient(startIntensity = 1f, endIntensity = 0f)
  }
}

/** Cells stacked into one rounded translucent glass group with hairlines between them. */
@Composable
internal fun GlassGroup(
  modifier: Modifier = Modifier,
  content: @Composable ColumnScope.() -> Unit,
) {
  val colors = LocalGlass.current
  Column(
    modifier =
      modifier
        .fillMaxWidth()
        .clip(Radii.cell)
        .background(colors.cell)
        .border(1.dp, glassRim(colors), Radii.cell),
    content = content,
  )
}

@Composable
internal fun GroupLine() {
  HorizontalDivider(modifier = Modifier.padding(horizontal = 16.dp), thickness = 1.dp, color = LocalGlass.current.line)
}

/** Round floating button, 44 dp. */
@Composable
internal fun RoundButton(
  icon: ImageVector,
  label: String,
  behind: HazeState,
  enabled: Boolean = true,
  onClick: () -> Unit,
) {
  val source = remember { MutableInteractionSource() }
  Box(
    modifier =
      Modifier
        .size(46.dp)
        .jelly(source, down = 0.86f)
        .glass(behind, CircleShape)
        .clickable(interactionSource = source, indication = LocalIndication.current, enabled = enabled, onClick = onClick),
    contentAlignment = Alignment.Center,
  ) {
    Icon(icon, contentDescription = label, modifier = Modifier.size(21.dp), tint = LocalGlass.current.ink.copy(alpha = if (enabled) 1f else 0.35f))
  }
}

/** The one main action of a page. [busy] turns the words into a spinner, [done] into a tick. */
@Composable
internal fun MainPill(
  text: String,
  modifier: Modifier = Modifier,
  enabled: Boolean = true,
  busy: Boolean = false,
  done: Boolean = false,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  val source = remember { MutableInteractionSource() }
  // While it works the button keeps its full colour, so the spinner reads as progress, not as off.
  val working = busy || done
  Button(
    onClick = onClick,
    enabled = enabled && !working,
    shape = CircleShape,
    colors =
      ButtonDefaults.buttonColors(
        containerColor = colors.primary,
        contentColor = colors.onPrimary,
        disabledContainerColor = if (working) colors.primary else colors.fill,
        disabledContentColor = if (working) colors.onPrimary else colors.inkSoft,
      ),
    contentPadding = PaddingValues(horizontal = 20.dp),
    interactionSource = source,
    modifier = modifier.jelly(source).heightIn(min = 50.dp),
  ) { PillFace(text, busy, done) }
}

@Composable
internal fun QuietPill(
  text: String,
  modifier: Modifier = Modifier,
  enabled: Boolean = true,
  busy: Boolean = false,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  val source = remember { MutableInteractionSource() }
  OutlinedButton(
    onClick = onClick,
    enabled = enabled && !busy,
    shape = CircleShape,
    colors = ButtonDefaults.outlinedButtonColors(containerColor = colors.fill, contentColor = colors.ink),
    border = BorderStroke(1.dp, glassRim(colors)),
    contentPadding = PaddingValues(horizontal = 20.dp),
    interactionSource = source,
    modifier = modifier.jelly(source).heightIn(min = 50.dp),
  ) { PillFace(text, busy, done = false) }
}

/** The words, the spinner or the tick slide into each other in the same place. */
@Composable
private fun PillFace(
  text: String,
  busy: Boolean,
  done: Boolean,
) {
  val face =
    when {
      done -> 2
      busy -> 1
      else -> 0
    }
  AnimatedContent(
    targetState = face,
    transitionSpec = { (slideInVertically { it } + fadeIn()) togetherWith (slideOutVertically { -it } + fadeOut()) },
    contentAlignment = Alignment.Center,
    label = "pill",
  ) { shown ->
    when (shown) {
      1 -> CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.5.dp, color = LocalContentColor.current)
      2 -> Icon(Icons.Default.Check, contentDescription = "好了", modifier = Modifier.size(22.dp))
      else -> Text(text, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
    }
  }
}

@Composable
internal fun GlassField(
  value: String,
  onValueChange: (String) -> Unit,
  label: String,
  modifier: Modifier = Modifier,
  shape: Shape = CircleShape,
  singleLine: Boolean = true,
  visualTransformation: VisualTransformation = VisualTransformation.None,
  keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
  keyboardActions: KeyboardActions = KeyboardActions.Default,
) {
  val colors = LocalGlass.current
  OutlinedTextField(
    value = value,
    onValueChange = onValueChange,
    placeholder = { Text(label) },
    singleLine = singleLine,
    shape = shape,
    visualTransformation = visualTransformation,
    keyboardOptions = keyboardOptions,
    keyboardActions = keyboardActions,
    colors =
      OutlinedTextFieldDefaults.colors(
        focusedContainerColor = colors.cell,
        unfocusedContainerColor = colors.cell,
        focusedBorderColor = colors.ink.copy(alpha = 0.2f),
        unfocusedBorderColor = colors.hairline,
        focusedPlaceholderColor = colors.inkSoft,
        unfocusedPlaceholderColor = colors.inkSoft,
      ),
    modifier = modifier.fillMaxWidth(),
  )
}

/**
 * Panel that rises from the bottom; what is behind stays visible through it. It follows the finger
 * down, springs back when let go early, and closes when pulled or flicked far enough.
 */
@Composable
internal fun GlassSheet(
  behind: HazeState,
  onClose: () -> Unit,
  title: String,
  /** A small accent line above the title, for a sheet that waits on the user. */
  eyebrow: String? = null,
  content: @Composable ColumnScope.() -> Unit,
) {
  val colors = LocalGlass.current
  val canBlur = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
  val scrimStyle =
    HazeStyle(
      backgroundColor = colors.base,
      tint = HazeTint(colors.scrim),
      blurRadius = if (canBlur) 10.dp else 0.dp,
      noiseFactor = 0f,
    )
  val shown = remember { MutableTransitionState(false) }
  LaunchedEffect(Unit) { shown.targetState = true }
  val pull = rememberSheetPull(onClose)
  PredictiveBackHandler { progress ->
    try {
      progress.collect { pull.peek(it.progress) }
      pull.dismiss()
    } catch (err: CancellationException) {
      pull.settle(0f)
      throw err
    }
  }
  Box(modifier = Modifier.fillMaxSize()) {
    AnimatedVisibility(visibleState = shown, enter = fadeIn(), exit = fadeOut()) {
      Box(
        Modifier
          .fillMaxSize()
          .graphicsLayer { alpha = 1f - pull.fraction }
          .hazeEffect(state = behind, style = scrimStyle)
          .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClickLabel = "关闭", onClick = pull::dismiss),
      )
    }
    AnimatedVisibility(visibleState = shown, enter = slideInVertically { it }, exit = slideOutVertically { it }, modifier = Modifier.align(Alignment.BottomCenter)) {
      Column(
        modifier =
          Modifier
            .fillMaxWidth()
            .graphicsLayer { translationY = pull.offset }
            .navigationBarsPadding()
            .imePadding()
            .padding(10.dp)
            .onSizeChanged { pull.height = it.height.toFloat() }
            .nestedScroll(pull)
            .draggable(rememberDraggableState { pull.drag(it) }, Orientation.Vertical, onDragStopped = { pull.settle(it) })
            .shadow(20.dp, Radii.sheet, ambientColor = colors.shadow, spotColor = colors.shadow)
            .clip(Radii.sheet)
            // The page's own ground, so the grouped lists inside stand out from it.
            .background(colors.base)
            .border(1.dp, colors.hairline, Radii.sheet)
            .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {}
            .padding(18.dp),
      ) {
        Box(Modifier.align(Alignment.CenterHorizontally).size(width = 36.dp, height = 4.dp).background(LocalGlass.current.inkSoft.copy(alpha = 0.35f), CircleShape))
        Spacer(Modifier.size(10.dp))
        if (eyebrow != null) {
          Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
            Box(Modifier.size(7.dp).background(MaterialTheme.colorScheme.primary, CircleShape))
            Text(eyebrow, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
          }
          Spacer(Modifier.size(6.dp))
        }
        Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = LocalGlass.current.ink)
        Spacer(Modifier.size(12.dp))
        content()
      }
    }
  }
}

@Composable
internal fun Problem(
  text: String?,
  modifier: Modifier = Modifier,
) {
  if (text != null) Text(text, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center, modifier = modifier)
}

@Composable
internal fun StatusDot(on: Boolean) {
  Box(Modifier.size(8.dp).background(if (on) LocalGlass.current.ok else LocalGlass.current.inkSoft, CircleShape))
}
