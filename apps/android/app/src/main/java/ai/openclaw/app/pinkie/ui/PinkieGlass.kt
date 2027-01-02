package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.R
import android.app.ActivityManager
import android.os.Build
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.VisibilityThreshold
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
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
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.BlurEffect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.HazeStyle
import dev.chrisbanes.haze.HazeTint
import dev.chrisbanes.haze.hazeEffect
import kotlinx.coroutines.CancellationException
import androidx.compose.ui.geometry.lerp as lerpRect

/** Neutral glass keeps text legible over each of the four skies. */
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
  /** A surface that floats: nearly solid, told apart by its shadow. */
  val float: Color = cell,
)

internal val dayGlass: GlassColors
  get() =
    GlassColors(
      base = Color(0xFFEDF1FA),
      glass = Color.White.copy(alpha = 0.61f),
      glassFallback = Color(0xFFF6F8FC).copy(alpha = 0.92f),
      hairline = Color(0xFF26354E).copy(alpha = 0.10f),
      // A shade under a floating surface, so a well inside a card needs no outline.
      cell = lerp(Color(0xFFF7F3F2), accent(), 0.035f),
      fill = lerp(Color.White, accent(), 0.11f),
      mine = Color(PinkieSkin.light.ink),
      onMine = Color.White,
      primary = Color(PinkieSkin.light.ink),
      onPrimary = Color.White,
      picked = accent().copy(alpha = 0.12f),
      ink = Color(0xFF2C2729),
      inkSoft = Color(0xFF655954),
      line = Color(0xFF26354E).copy(alpha = 0.10f),
      ok = Color(0xFF167856),
      shadow = Color(0xFF24345B).copy(alpha = 0.15f),
      // A warm shade that lets the page show through; the blur of the page does the rest.
      scrim = Color(0xFF2C2729).copy(alpha = 0.30f),
      bubble = Color.White.copy(alpha = 0.92f),
      float = Color(0xFFFFFCFB),
    )

internal val nightGlass: GlassColors
  get() {
    // By night the neutrals are the skin's own dusk, so the panels belong to the sky behind them.
    val dusk = Color(PinkieSkin.light.dusk)
    return GlassColors(
      base = lerp(dusk, Color.Black, 0.36f),
      glass = dusk.copy(alpha = 0.67f),
      glassFallback = dusk.copy(alpha = 0.95f),
      hairline = Color.White.copy(alpha = 0.13f),
      cell = lerp(dusk, Color.White, 0.08f),
      fill = lerp(dusk, Color.White, 0.2f),
      mine = Color(PinkieSkin.light.ink),
      onMine = Color.White,
      // By night the one main key carries the skin's glint: a lamp, not a white slab.
      primary = accent(true),
      onPrimary = Color(PinkieSkin.light.dusk),
      picked = accent(true).copy(alpha = 0.14f),
      ink = Color(0xFFF3E7DF),
      inkSoft = Color(0xFFCDBBBF),
      line = Color.White.copy(alpha = 0.1f),
      ok = Color(0xFF70DFAC),
      shadow = Color.Black.copy(alpha = 0.44f),
      scrim = Color.Black.copy(alpha = 0.54f),
      float = lerp(dusk, Color.White, 0.04f),
    )
  }

internal val LocalGlass = staticCompositionLocalOf { dayGlass }

internal fun glassRim(colors: GlassColors): Brush = Brush.linearGradient(listOf(Color.White.copy(alpha = 0.6f), colors.hairline, Color.White.copy(alpha = 0.25f)))

private val dayWash = arrayOf(0f to Color(0x8CFFFAF3), 0.4f to Color(0xCCFFF8EE), 1f to Color(0x9EFFF5EB))

/** The backdrop is stationary even while the conversation scrolls. */
@Composable
internal fun Backdrop(
  modifier: Modifier = Modifier,
  // Off on pages with a title in the upper left, where the little ornament would sit on the words.
  charm: Boolean = true,
  content: @Composable BoxScope.() -> Unit = {},
) {
  val light = PinkieSkin.light
  val dark = androidx.compose.foundation.isSystemInDarkTheme()
  // The paper is drawn for a tall screen; on a wide one it is trimmed rather than stretched.
  val window = androidx.compose.ui.platform.LocalWindowInfo.current.containerSize
  val wide = window.width > window.height * 0.65f
  Box(modifier = modifier.fillMaxSize().background(Brush.verticalGradient(light.stops(dark)))) {
    androidx.compose.animation.Crossfade(targetState = light, modifier = Modifier.matchParentSize(), label = "paper") { theme ->
      Box(Modifier.fillMaxSize()) {
        Image(
          painter = painterResource(if (dark) theme.nightArtwork else theme.artwork),
          contentDescription = null,
          modifier = Modifier.fillMaxSize(),
          alpha = if (dark) 0.18f else 1f,
          contentScale = if (wide) ContentScale.Crop else ContentScale.FillBounds,
        )
        // The approved sheet lies a film of cream over the day's art, so the sky never competes.
        if (!dark) Box(Modifier.fillMaxSize().background(Brush.verticalGradient(*dayWash)))
        if (charm && !wide) PaperCharm(theme, dark)
      }
    }
    content()
  }
}

// Each ornament is anchored to its own illustration, not to the scrolling messages.
@Composable
private fun PaperCharm(
  theme: Light,
  dark: Boolean,
) {
  if (theme == Light.Folio) return // Already painted into the right margin.
  BoxWithConstraints(Modifier.fillMaxSize()) {
    val (art, position) =
      when (theme) {
        Light.Mist -> R.drawable.charm_haze to Modifier.offset(maxWidth * 0.014f, maxHeight * 0.584f).size(maxWidth * 0.12f, maxHeight * 0.071f)
        Light.Pine -> R.drawable.charm_pine to Modifier.offset(maxWidth * 0.164f, maxHeight * 0.038f).size(maxWidth * 0.09f, maxHeight * 0.06f)
        Light.Iris -> R.drawable.charm_iris to Modifier.offset(maxWidth * 0.23f, maxHeight * 0.022f).size(maxWidth * 0.1f, maxHeight * 0.06f)
        Light.Folio -> return@BoxWithConstraints
      }
    Image(
      painter = painterResource(art),
      contentDescription = null,
      modifier = position,
      alpha = if (dark) 0.46f else 0.92f,
      contentScale = if (theme == Light.Mist) ContentScale.FillBounds else ContentScale.Fit,
    )
  }
}

/** What a floating surface is made of; the weight tells them apart. */
internal enum class Material(
  /** How much of the page is kept out. */
  val solid: Float,
) {
  /** Thin glass: the dock, small buttons, passing notices. The page shows through. */
  Veil(0.62f),

  /** A sheet of card: what lies in the conversation. */
  Card(0.91f),

  /** The one thing to look at, and whatever has been opened: solid, standing highest. */
  Hero(0.99f),
}

/** A floating surface over whatever [behind] draws: two soft shadows and light along the top. */
@Composable
internal fun Modifier.glass(
  behind: HazeState,
  shape: Shape,
  material: Material = Material.Card,
  level: Lift? =
    when (material) {
      Material.Veil -> Lift.Pressed
      Material.Card -> Lift.Resting
      Material.Hero -> Lift.Raised
    },
): Modifier {
  val colors = LocalGlass.current
  val canBlur = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
  val style =
    HazeStyle(
      backgroundColor = colors.base,
      tint = HazeTint(if (canBlur) colors.float.copy(alpha = material.solid) else colors.float),
      blurRadius = if (canBlur) 24.dp else 0.dp,
      noiseFactor = 0f,
    )
  return (if (level == null) this else lift(shape, level))
    .clip(shape)
    .hazeEffect(state = behind, style = style)
    .topLight(shape)
}

/** Soft blur under the floating top bar that fades out downwards, so messages never collide with it. */
@Composable
internal fun Modifier.glassFade(behind: HazeState): Modifier {
  val colors = LocalGlass.current
  val canBlur = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
  val style =
    HazeStyle(
      backgroundColor = colors.base,
      tint = HazeTint(colors.base.copy(alpha = if (canBlur) 0.18f else 0.78f)),
      blurRadius = if (canBlur) 12.dp else 0.dp,
      noiseFactor = 0f,
    )
  return hazeEffect(state = behind, style = style)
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
        .well(Radii.cell),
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
  @Suppress("UNUSED_PARAMETER") behind: HazeState,
  enabled: Boolean = true,
  onClick: () -> Unit,
) {
  val source = remember { MutableInteractionSource() }
  Box(
    modifier =
      Modifier
        .size(46.dp)
        .jelly(source, down = 0.97f)
        .keycap(source, CircleShape, edge = stationeryGold().copy(alpha = 0.3f), enabled = enabled, depth = 2.dp)
        .background(sheetPaper(), CircleShape)
        .border(1.dp, stationeryGold().copy(alpha = 0.6f), CircleShape)
        .clip(CircleShape)
        .glint()
        .clickable(interactionSource = source, indication = LocalIndication.current, enabled = enabled, onClick = onClick),
    contentAlignment = Alignment.Center,
  ) {
    val tint = if (icon === PocketGlyph.ToolGrid) MaterialTheme.colorScheme.primary else LocalGlass.current.ink
    Icon(icon, contentDescription = label, modifier = Modifier.size(23.dp), tint = tint.copy(alpha = if (enabled) 1f else 0.35f))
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
  forward: Boolean = false,
  onClick: () -> Unit,
) {
  val colors = LocalGlass.current
  val source = remember { MutableInteractionSource() }
  // While it works the button keeps its full colour, so the spinner reads as progress, not as off.
  val working = busy || done
  val sheen =
    if (enabled || working) {
      Modifier
        .background(Brush.verticalGradient(listOf(lerp(colors.primary, Color.White, 0.16f), colors.primary)), CircleShape)
        .topLight(CircleShape, 0.45f)
    } else {
      Modifier
    }
  Button(
    onClick = onClick,
    enabled = enabled && !working,
    shape = CircleShape,
    colors =
      ButtonDefaults.buttonColors(
        containerColor = Color.Transparent,
        contentColor = colors.onPrimary,
        disabledContainerColor = if (working) Color.Transparent else sheetPaper(),
        disabledContentColor = if (working) colors.onPrimary else colors.inkSoft,
      ),
    // Off, it is blank paper in a faint gold rim, not a washed-out colour.
    border = if (enabled || working) null else BorderStroke(1.dp, stationeryGold().copy(alpha = 0.5f)),
    contentPadding = PaddingValues(horizontal = 20.dp),
    interactionSource = source,
    modifier =
      modifier
        .jelly(source, down = 0.975f)
        .keycap(source, CircleShape, edge = lerp(colors.primary, Color.Black, 0.36f), enabled = enabled || working, tone = colors.primary)
        .then(sheen)
        .heightIn(min = 50.dp)
        .clip(CircleShape)
        .glint(),
  ) {
    if (forward && !working) {
      Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        Text(text, Modifier.padding(horizontal = 22.dp), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Icon(PocketGlyph.KeyboardArrowRight, null, Modifier.align(Alignment.CenterEnd).size(20.dp))
      }
    } else {
      PillFace(text, busy, done)
    }
  }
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
    colors = ButtonDefaults.outlinedButtonColors(containerColor = sheetPaper(), contentColor = colors.primary, disabledContainerColor = sheetPaper()),
    border = BorderStroke(1.dp, stationeryGold().copy(alpha = 0.6f)),
    contentPadding = PaddingValues(horizontal = 20.dp),
    interactionSource = source,
    modifier =
      modifier
        .jelly(source, down = 0.975f)
        .keycap(source, CircleShape, edge = stationeryGold().copy(alpha = 0.3f), enabled = enabled && !busy, depth = 2.dp)
        .heightIn(min = 50.dp),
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
      2 -> Icon(PocketGlyph.Check, contentDescription = "好了", modifier = Modifier.size(22.dp))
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
    modifier = modifier.fillMaxWidth().well(shape),
  )
}

/** Set on a page of the home screen: what would be a sheet is laid out as the page, under [LocalSheetPage]'s title. */
internal val LocalSheetPage = compositionLocalOf<String?> { null }

/** How much sheet lies over the home page; the page behind goes out of focus by as much. */
internal class Cover {
  private val layers = mutableStateMapOf<Any, Float>()
  val depth: Float
    get() = layers.values.maxOrNull() ?: 0f

  fun set(
    layer: Any,
    value: Float,
  ) {
    layers[layer] = value
  }

  fun clear(layer: Any) {
    layers.remove(layer)
  }
}

internal val LocalCover = staticCompositionLocalOf<Cover?> { null }

/** The page under a sheet. Low-memory phones keep the shade alone. */
@Composable
internal fun Modifier.outOfFocus(cover: Cover): Modifier {
  val context = LocalContext.current
  val modest = remember(context) { context.getSystemService(ActivityManager::class.java)?.isLowRamDevice == true }
  if (modest || cover.depth <= 0.001f) return this
  return graphicsLayer {
    val radius = 14.dp.toPx() * cover.depth
    renderEffect = if (radius > 0.5f) BlurEffect(radius, radius, TileMode.Clamp) else null
  }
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
  letter: Boolean = false,
  content: @Composable ColumnScope.() -> Unit,
) {
  val colors = LocalGlass.current
  val page = LocalSheetPage.current
  if (page != null) {
    // The same content as a page of its own: no scrim, nothing to pull down.
    Column(
      Modifier
        .fillMaxSize()
        .padding(horizontal = 10.dp)
        .glass(behind, Radii.sheet)
        .padding(18.dp),
    ) {
      if (title.isNotEmpty() && title != page) {
        Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, color = colors.ink)
        Spacer(Modifier.size(12.dp))
      }
      CompositionLocalProvider(LocalSheetPage provides null) { content() }
    }
    return
  }
  // Taken once: the panel goes back to where it came from, whatever is tapped afterwards.
  val tapped = LocalGrowFrom.current
  val from = remember { tapped }
  if (from != null) {
    GrowingSheet(behind, from, onClose, title, letter, content)
    return
  }
  val leaving = LocalLeaving.current
  val shown = remember { MutableTransitionState(false) }
  val pull = rememberSheetPull(onClose)
  LaunchedEffect(leaving) {
    shown.targetState = !leaving
    if (!leaving) pull.reset()
  }
  SideEffect { pull.leaving = leaving }
  val cover = LocalCover.current
  val layer = remember { Any() }
  // Read off the composition: the page behind follows every frame without the sheet being rebuilt.
  val risen = animateFloatAsState(if (shown.targetState) 1f else 0f, Motion.fade(), label = "cover")
  LaunchedEffect(cover) { snapshotFlow { risen.value * (1f - pull.fraction) }.collect { cover?.set(layer, it) } }
  DisposableEffect(cover) { onDispose { cover?.clear(layer) } }
  PredictiveBackHandler(enabled = !leaving) { progress ->
    try {
      progress.collect { pull.peek(it.progress) }
      pull.dismiss()
    } catch (err: CancellationException) {
      pull.settle(0f)
      throw err
    }
  }
  Box(modifier = Modifier.fillMaxSize()) {
    AnimatedVisibility(visibleState = shown, enter = fadeIn(Motion.fade()), exit = fadeOut(Motion.fade())) {
      Box(
        Modifier
          .fillMaxSize()
          .graphicsLayer { alpha = 1f - pull.fraction }
          .background(colors.scrim)
          .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClickLabel = "关闭", onClick = pull::dismiss),
      )
    }
    AnimatedVisibility(
      visibleState = shown,
      enter = slideInVertically(Motion.travel(IntOffset.VisibilityThreshold)) { it },
      exit = slideOutVertically(Motion.travel(IntOffset.VisibilityThreshold)) { it },
      modifier = Modifier.align(Alignment.BottomCenter),
    ) {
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
            .glass(behind, Radii.sheet, Material.Hero)
            .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {}
            .padding(18.dp),
      ) {
        if (title.isNotEmpty()) SheetHead(title)
        content()
      }
    }
  }
}

@Composable
private fun ColumnScope.SheetHead(title: String) {
  Box(Modifier.align(Alignment.CenterHorizontally).size(width = 36.dp, height = 4.dp).background(LocalGlass.current.inkSoft.copy(alpha = 0.35f), CircleShape))
  Spacer(Modifier.size(10.dp))
  Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, color = LocalGlass.current.ink)
  Spacer(Modifier.size(12.dp))
}

/**
 * The same panel, grown out of what was tapped: its outline travels from [from] to its own place and
 * back again, so it can be caught half way, and a pull lets it go back from under the finger.
 */
@Composable
private fun GrowingSheet(
  behind: HazeState,
  from: GrowFrom,
  onClose: () -> Unit,
  title: String,
  letter: Boolean,
  content: @Composable ColumnScope.() -> Unit,
) {
  val colors = LocalGlass.current
  val leaving = LocalLeaving.current
  val grown = remember { Animatable(0f) }
  val pull = rememberSheetPull(onClose)
  pull.staysPut = true
  var place by remember { mutableStateOf<Rect?>(null) }
  LaunchedEffect(leaving, place != null) {
    if (!leaving) pull.reset()
    if (place != null) grown.animateTo(if (leaving) 0f else 1f, Motion.grow(leaving))
  }
  SideEffect { pull.leaving = leaving }
  val cover = LocalCover.current
  val layer = remember { Any() }
  LaunchedEffect(cover) { snapshotFlow { grown.value.coerceIn(0f, 1f) * (1f - pull.fraction) }.collect { cover?.set(layer, it) } }
  DisposableEffect(cover) { onDispose { cover?.clear(layer) } }
  PredictiveBackHandler(enabled = !leaving) { progress ->
    try {
      progress.collect { pull.peek(it.progress) }
      pull.dismiss()
    } catch (err: CancellationException) {
      pull.settle(0f)
      throw err
    }
  }
  Box(modifier = Modifier.fillMaxSize()) {
    Box(
      Modifier
        .fillMaxSize()
        .graphicsLayer { alpha = (grown.value * (1f - pull.fraction)).coerceIn(0f, 1f) }
        .background(colors.scrim)
        // On the way out, touches already reach the page again.
        .then(
          if (leaving) {
            Modifier
          } else {
            Modifier.clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClickLabel = "关闭", onClick = pull::dismiss)
          },
        ),
    )
    // Where the panel rests, in the window; measured outside everything that moves it.
    Box(
      Modifier
        .align(if (letter) Alignment.Center else Alignment.BottomCenter)
        .fillMaxWidth()
        .navigationBarsPadding()
        .imePadding()
        .padding(10.dp)
        .onGloballyPositioned {
          place = Rect(it.positionInWindow(), it.size.toSize())
          pull.height = it.size.height.toFloat()
        },
    ) {
      // The preview stays put until the measured sheet has actually started drawing.
      // Pulling a card retraces the same path instead of dragging it off the screen.
      val preview = from.previewAlpha
      val at = if (preview == null) grown.value else cardGrowth(grown.value, pull.fraction)
      val travel = if (preview == null) pull.offset else 0f
      if (preview != null) {
        SideEffect { preview.floatValue = cardPreviewAlpha(at) }
        DisposableEffect(preview) { onDispose { preview.floatValue = 1f } }
      }
      val rest = place
      val start = rest?.let { from.rect.translate(-it.left, -it.top - travel) } ?: Rect.Zero
      // Move the paper itself from the tapped card. An outline alone cannot draw outside the layer.
      val shift = if (letter && rest != null) start.center - Rect(Offset.Zero, rest.size).center else Offset.Zero
      val corner = with(LocalDensity.current) { (if (letter) Radii.PAPER else Radii.SHEET).toPx() }
      val outline =
        rest?.let { Grown(lerpRect(start.translate(-shift.x, -shift.y), Rect(Offset.Zero, it.size), at), (from.radius + (corner - from.radius) * at).coerceAtLeast(0f)) }
          ?: Grown(Rect.Zero, 0f)
      Column(
        modifier =
          Modifier
            .fillMaxWidth()
            .graphicsLayer {
              translationX = shift.x * (1f - at)
              translationY = travel + shift.y * (1f - at)
              // Nothing is left of it once it is back where it came from.
              alpha =
                when {
                  rest == null -> 0f
                  preview != null -> cardPaperAlpha(at)
                  else -> (at / 0.16f).coerceIn(0f, 1f)
                }
            }.then(
              if (leaving) {
                Modifier
              } else {
                Modifier
                  .nestedScroll(pull)
                  .draggable(rememberDraggableState { pull.drag(it) }, Orientation.Vertical, onDragStopped = { pull.settle(it) })
                  .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {}
              },
            ).then(
              if (letter) {
                Modifier.clip(outline).background(sheetPaper()).airmail()
              } else {
                Modifier.glass(behind, outline, Material.Hero)
              },
            )
            // The words travel with the outline and come into view as it opens.
            .graphicsLayer {
              translationX = (start.center.x - shift.x - size.width / 2f) * (1f - at) * 0.45f
              translationY = (start.top - shift.y) * (1f - at) * 0.45f
              alpha = if (preview == null) ((at - 0.3f) / 0.55f).coerceIn(0f, 1f) else (at / 0.5f).coerceIn(0f, 1f)
            }.padding(18.dp),
      ) {
        if (letter && title.isNotEmpty()) {
          Text(title, Modifier.padding(vertical = Space.S), fontFamily = songti, color = colors.primary, style = MaterialTheme.typography.labelLarge)
        } else if (title.isNotEmpty()) {
          SheetHead(title)
        }
        CompositionLocalProvider(LocalGrowFrom provides null) { content() }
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
