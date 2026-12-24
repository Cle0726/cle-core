package ai.openclaw.app.pinkie.ui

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
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeProgressive
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.HazeStyle
import dev.chrisbanes.haze.HazeTint
import dev.chrisbanes.haze.hazeEffect
import kotlinx.coroutines.CancellationException

/** The look shared with the desktop app: soft colour behind, frosted panels, big round corners. */
@Immutable
internal data class GlassColors(
  val sky: List<Color>,
  val blush: Color,
  val lilac: Color,
  /** Frosted panels that float over content. */
  val glass: Color,
  val hairline: Color,
  /** Quiet cells inside panels, and Pinkie's own words. */
  val cell: Color,
  val mine: Color,
  val ink: Color,
  val inkSoft: Color,
  /** Divider inside a cell. */
  val line: Color,
)

private val pinkDay =
  GlassColors(
    sky = listOf(Color(0xFFFBDDE8), Color(0xFFFCEFF2), Color(0xFFF4EEF8)),
    blush = Color(0xFFF6B9D0),
    lilac = Color(0xFFD8CDF4),
    glass = Color.White.copy(alpha = 0.58f),
    hairline = Color.White.copy(alpha = 0.7f),
    cell = Color.White.copy(alpha = 0.72f),
    mine = Color(0xFFF9C6D9).copy(alpha = 0.8f),
    ink = Color(0xFF1D181B),
    inkSoft = Color(0xFF6A5C64),
    line = Color(0xFF1D181B).copy(alpha = 0.08f),
  )

private val pinkNight =
  GlassColors(
    sky = listOf(Color(0xFF2A1822), Color(0xFF1B141A), Color(0xFF17151F)),
    blush = Color(0xFF5A2840),
    lilac = Color(0xFF352E55),
    glass = Color(0xFF2B2329).copy(alpha = 0.62f),
    hairline = Color.White.copy(alpha = 0.12f),
    cell = Color.White.copy(alpha = 0.08f),
    mine = Color(0xFF6B2F4C).copy(alpha = 0.8f),
    ink = Color(0xFFF6EDF1),
    inkSoft = Color(0xFFBBA9B2),
    line = Color.White.copy(alpha = 0.1f),
  )

// The desktop's project mode: teal by day #3F8F92, by night #5CC6C4.
private val tealDay =
  pinkDay.copy(
    sky = listOf(Color(0xFFDCF0EF), Color(0xFFEFF7F6), Color(0xFFEEF3F8)),
    blush = Color(0xFFB9E2E0),
    lilac = Color(0xFFCDE0F4),
    mine = Color(0xFFC4E7E5).copy(alpha = 0.8f),
    ink = Color(0xFF142224),
    inkSoft = Color(0xFF4C7478),
    line = Color(0xFF142224).copy(alpha = 0.08f),
  )

private val tealNight =
  pinkNight.copy(
    sky = listOf(Color(0xFF14282A), Color(0xFF121C1E), Color(0xFF141A1F)),
    blush = Color(0xFF1F4A4C),
    lilac = Color(0xFF23384C),
    glass = Color(0xFF222B2C).copy(alpha = 0.62f),
    mine = Color(0xFF24575A).copy(alpha = 0.8f),
    ink = Color(0xFFEDF6F6),
    inkSoft = Color(0xFFA9BCBD),
  )

internal val dayGlass: GlassColors get() = if (PinkieSkin.teal) tealDay else pinkDay

internal val nightGlass: GlassColors get() = if (PinkieSkin.teal) tealNight else pinkNight

internal val LocalGlass = staticCompositionLocalOf { dayGlass }

internal object Radii {
  val sheet = RoundedCornerShape(32.dp)
  val card = RoundedCornerShape(26.dp)
  val cell = RoundedCornerShape(18.dp)
}

/** Soft colour behind every page. */
@Composable
internal fun Backdrop(
  modifier: Modifier = Modifier,
  content: @Composable BoxScope.() -> Unit = {},
) {
  val colors = LocalGlass.current
  Box(
    modifier =
      modifier.fillMaxSize().drawBehind {
        drawRect(Brush.verticalGradient(colors.sky))
        val wide = maxOf(size.width, size.height)
        drawRect(Brush.radialGradient(listOf(colors.blush, colors.blush.copy(alpha = 0f)), center = Offset(size.width * 0.1f, size.height * 0.04f), radius = wide * 0.5f))
        drawRect(Brush.radialGradient(listOf(colors.lilac, colors.lilac.copy(alpha = 0f)), center = Offset(size.width * 1.05f, size.height * 0.5f), radius = wide * 0.55f))
      },
    content = content,
  )
}

/** Frosted panel over whatever [behind] draws. */
@Composable
internal fun Modifier.glass(
  behind: HazeState,
  shape: Shape,
): Modifier {
  val colors = LocalGlass.current
  val style =
    HazeStyle(
      backgroundColor = colors.sky[1],
      tint = HazeTint(colors.glass),
      blurRadius = 24.dp,
      noiseFactor = 0f,
    )
  return clip(shape)
    .hazeEffect(state = behind, style = style)
    .border(1.dp, colors.hairline, shape)
}

/** Soft blur under the floating top bar that fades out downwards, so messages never collide with it. */
@Composable
internal fun Modifier.glassFade(behind: HazeState): Modifier {
  val colors = LocalGlass.current
  val style =
    HazeStyle(
      backgroundColor = colors.sky[0],
      tint = HazeTint(colors.sky[0].copy(alpha = 0.72f)),
      blurRadius = 24.dp,
      noiseFactor = 0f,
    )
  return hazeEffect(state = behind, style = style) {
    progressive = HazeProgressive.verticalGradient(startIntensity = 1f, endIntensity = 0f)
  }
}

/** Cells stacked into one rounded group with hairlines between them. */
@Composable
internal fun GlassGroup(
  modifier: Modifier = Modifier,
  content: @Composable ColumnScope.() -> Unit,
) {
  Column(modifier = modifier.fillMaxWidth().clip(Radii.cell).background(LocalGlass.current.cell), content = content)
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
        containerColor = colors.ink,
        contentColor = colors.sky[1],
        disabledContainerColor = if (working) colors.ink else colors.ink.copy(alpha = 0.12f),
        disabledContentColor = if (working) colors.sky[1] else colors.ink.copy(alpha = 0.38f),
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
    colors = ButtonDefaults.outlinedButtonColors(containerColor = colors.cell, contentColor = colors.ink),
    border = BorderStroke(1.dp, colors.hairline),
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
      1 -> CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.5.dp, color = MaterialTheme.colorScheme.primary)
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
  content: @Composable ColumnScope.() -> Unit,
) {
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
          .background(Color.Black.copy(alpha = 0.18f))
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
            .glass(behind, Radii.sheet)
            .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {}
            .padding(18.dp),
      ) {
        Box(Modifier.align(Alignment.CenterHorizontally).size(width = 36.dp, height = 4.dp).background(LocalGlass.current.inkSoft.copy(alpha = 0.35f), CircleShape))
        Spacer(Modifier.size(10.dp))
        Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, color = LocalGlass.current.ink)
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
  Box(Modifier.size(8.dp).background(if (on) Color(0xFF2FA866) else LocalGlass.current.inkSoft, CircleShape))
}
