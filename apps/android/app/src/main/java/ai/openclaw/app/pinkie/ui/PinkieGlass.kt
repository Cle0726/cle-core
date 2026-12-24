package ai.openclaw.app.pinkie.ui

import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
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
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.vector.ImageVector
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

/** The look shared with the desktop app: luminous backdrop, translucent frosted panels, directional rim highlights. */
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
  val peach: Color = blush,
  val orchid: Color = lilac,
  /** Fallback fill on Android < 12 where RenderEffect blur is unavailable. */
  val glassFallback: Color = glass,
  val rimLight: Color = hairline,
  val rimMid: Color = hairline.copy(alpha = hairline.alpha * 0.4f),
  val rimDark: Color = hairline.copy(alpha = hairline.alpha * 0.5f),
  val sheenTop: Color = Color.White.copy(alpha = 0.2f),
  val sheenBottom: Color = Color.White.copy(alpha = 0.04f),
  val shadow: Color = Color.Black.copy(alpha = 0.18f),
  val scrim: Color = Color.Black.copy(alpha = 0.24f),
  val bubble: Color = cell,
)

internal val dayGlass =
  GlassColors(
    sky = listOf(Color(0xFFF9D7E7), Color(0xFFF6EAF3), Color(0xFFECE6FB)),
    blush = Color(0xFFF38DB8).copy(alpha = 0.72f),
    lilac = Color(0xFFB59CF6).copy(alpha = 0.66f),
    glass = Color.White.copy(alpha = 0.28f),
    hairline = Color.White.copy(alpha = 0.78f),
    cell = Color.White.copy(alpha = 0.34f),
    mine = Color(0xFFF49EC2).copy(alpha = 0.44f),
    ink = Color(0xFF1D181B),
    inkSoft = Color(0xFF564851),
    line = Color(0xFF1D181B).copy(alpha = 0.08f),
    peach = Color(0xFFFCBA9E).copy(alpha = 0.56f),
    orchid = Color(0xFFEBA0D5).copy(alpha = 0.52f),
    glassFallback = Color(0xFFFCF7FA).copy(alpha = 0.88f),
    rimLight = Color.White.copy(alpha = 0.94f),
    rimMid = Color.White.copy(alpha = 0.32f),
    rimDark = Color(0xFFC98BA8).copy(alpha = 0.38f),
    sheenTop = Color.White.copy(alpha = 0.36f),
    sheenBottom = Color.White.copy(alpha = 0.08f),
    shadow = Color(0xFF6B2848).copy(alpha = 0.22f),
    scrim = Color(0xFF1E121A).copy(alpha = 0.24f),
    bubble = Color.White.copy(alpha = 0.44f),
  )

internal val nightGlass =
  GlassColors(
    sky = listOf(Color(0xFF231222), Color(0xFF15101C), Color(0xFF101322)),
    blush = Color(0xFFA63670).copy(alpha = 0.58f),
    lilac = Color(0xFF4E3FA3).copy(alpha = 0.56f),
    glass = Color(0xFF2A1F2D).copy(alpha = 0.34f),
    hairline = Color.White.copy(alpha = 0.18f),
    cell = Color.White.copy(alpha = 0.08f),
    mine = Color(0xFF8D3462).copy(alpha = 0.50f),
    ink = Color(0xFFF8EFF4),
    inkSoft = Color(0xFFCBB9C4),
    line = Color.White.copy(alpha = 0.11f),
    peach = Color(0xFF83305D).copy(alpha = 0.46f),
    orchid = Color(0xFF2E4D88).copy(alpha = 0.46f),
    glassFallback = Color(0xFF241B26).copy(alpha = 0.90f),
    rimLight = Color.White.copy(alpha = 0.34f),
    rimMid = Color.White.copy(alpha = 0.09f),
    rimDark = Color(0xFFE7A2C7).copy(alpha = 0.18f),
    sheenTop = Color.White.copy(alpha = 0.14f),
    sheenBottom = Color.White.copy(alpha = 0.03f),
    shadow = Color.Black.copy(alpha = 0.55f),
    scrim = Color(0xFF0A060D).copy(alpha = 0.42f),
    bubble = Color(0xFF291E2D).copy(alpha = 0.48f),
  )

internal val LocalGlass = staticCompositionLocalOf { dayGlass }

internal object Radii {
  val sheet = RoundedCornerShape(32.dp)
  val card = RoundedCornerShape(26.dp)
  val cell = RoundedCornerShape(18.dp)
}

internal fun glassRim(colors: GlassColors): Brush =
  Brush.linearGradient(
    0.0f to colors.rimLight,
    0.45f to colors.rimMid,
    1.0f to colors.rimDark,
  )

/** Luminous colour field behind every page so frosted panels visibly refract and tint it. */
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
        drawRect(Brush.radialGradient(listOf(colors.blush, colors.blush.copy(alpha = 0f)), center = Offset(size.width * 0.12f, size.height * 0.08f), radius = wide * 0.55f))
        drawRect(Brush.radialGradient(listOf(colors.lilac, colors.lilac.copy(alpha = 0f)), center = Offset(size.width * 0.92f, size.height * 0.42f), radius = wide * 0.58f))
        drawRect(Brush.radialGradient(listOf(colors.peach, colors.peach.copy(alpha = 0f)), center = Offset(size.width * 0.14f, size.height * 0.80f), radius = wide * 0.54f))
        drawRect(Brush.radialGradient(listOf(colors.orchid, colors.orchid.copy(alpha = 0f)), center = Offset(size.width * 0.86f, size.height * 0.90f), radius = wide * 0.50f))
      },
    content = content,
  )
}

/** Frosted panel over whatever [behind] draws, with specular sheen, directional rim and soft shadow. */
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
      backgroundColor = colors.sky[1],
      tint = HazeTint(if (canBlur) colors.glass else colors.glassFallback),
      blurRadius = if (canBlur) 30.dp else 0.dp,
      noiseFactor = if (canBlur) 0.045f else 0f,
    )
  return shadow(elevation = elevation, shape = shape, ambientColor = colors.shadow, spotColor = colors.shadow, clip = false)
    .clip(shape)
    .hazeEffect(state = behind, style = style)
    .background(Brush.verticalGradient(listOf(colors.sheenTop, Color.Transparent, colors.sheenBottom)), shape)
    .border(1.dp, glassRim(colors), shape)
}

/** Soft blur under the floating top bar that fades out downwards, so messages never collide with it. */
@Composable
internal fun Modifier.glassFade(behind: HazeState): Modifier {
  val colors = LocalGlass.current
  val canBlur = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
  val style =
    HazeStyle(
      backgroundColor = colors.sky[0],
      tint = HazeTint(colors.sky[0].copy(alpha = if (canBlur) 0.44f else 0.82f)),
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
        .background(Brush.verticalGradient(listOf(colors.sheenTop.copy(alpha = colors.sheenTop.alpha * 0.55f), Color.Transparent)))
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
  Box(
    modifier =
      Modifier
        .size(46.dp)
        .glass(behind, CircleShape)
        .clickable(enabled = enabled, onClick = onClick),
    contentAlignment = Alignment.Center,
  ) {
    Icon(icon, contentDescription = label, modifier = Modifier.size(21.dp), tint = LocalGlass.current.ink.copy(alpha = if (enabled) 1f else 0.35f))
  }
}

/** The one main action of a page. */
@Composable
internal fun MainPill(
  text: String,
  modifier: Modifier = Modifier,
  enabled: Boolean = true,
  onClick: () -> Unit,
) {
  Button(
    onClick = onClick,
    enabled = enabled,
    shape = CircleShape,
    colors = ButtonDefaults.buttonColors(containerColor = LocalGlass.current.ink, contentColor = LocalGlass.current.sky[1]),
    contentPadding = PaddingValues(horizontal = 20.dp),
    modifier = modifier.heightIn(min = 50.dp),
  ) { Text(text, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold) }
}

@Composable
internal fun QuietPill(
  text: String,
  modifier: Modifier = Modifier,
  enabled: Boolean = true,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  OutlinedButton(
    onClick = onClick,
    enabled = enabled,
    shape = CircleShape,
    colors = ButtonDefaults.outlinedButtonColors(containerColor = colors.cell, contentColor = colors.ink),
    border = BorderStroke(1.dp, glassRim(colors)),
    contentPadding = PaddingValues(horizontal = 20.dp),
    modifier = modifier.heightIn(min = 50.dp),
  ) { Text(text, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold) }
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

/** Panel that rises from the bottom; what is behind stays visible through it. */
@Composable
internal fun GlassSheet(
  behind: HazeState,
  onClose: () -> Unit,
  title: String,
  content: @Composable ColumnScope.() -> Unit,
) {
  BackHandler(onBack = onClose)
  val colors = LocalGlass.current
  val canBlur = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
  val scrimStyle =
    HazeStyle(
      backgroundColor = colors.sky[1],
      tint = HazeTint(colors.scrim),
      blurRadius = if (canBlur) 10.dp else 0.dp,
      noiseFactor = 0f,
    )
  val shown = remember { MutableTransitionState(false) }
  LaunchedEffect(Unit) { shown.targetState = true }
  Box(modifier = Modifier.fillMaxSize()) {
    AnimatedVisibility(visibleState = shown, enter = fadeIn(), exit = fadeOut()) {
      Box(
        Modifier
          .fillMaxSize()
          .hazeEffect(state = behind, style = scrimStyle)
          .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClickLabel = "关闭", onClick = onClose),
      )
    }
    AnimatedVisibility(visibleState = shown, enter = slideInVertically { it }, exit = slideOutVertically { it }, modifier = Modifier.align(Alignment.BottomCenter)) {
      Column(
        modifier =
          Modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .imePadding()
            .padding(10.dp)
            .glass(behind, Radii.sheet, elevation = 20.dp)
            .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {}
            .padding(18.dp),
      ) {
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
