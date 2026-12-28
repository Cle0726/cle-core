package ai.openclaw.app.pinkie.ui

import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableFloatState
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.lerp
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** What a panel grows out of and goes back into: its place in the window and the roundness of its corners. */
internal data class GrowFrom(
  val rect: Rect,
  val radius: Float,
  val previewAlpha: MutableFloatState? = null,
)

internal val LocalGrowFrom = compositionLocalOf<GrowFrom?> { null }

/**
 * A page of its own, grown out of what was tapped. It can be caught half way, follows the system back
 * gesture, and its own bar can pull it down through [SheetPull].
 */
@Composable
internal fun GrowingPage(
  from: GrowFrom,
  onClose: () -> Unit,
  content: @Composable (SheetPull) -> Unit,
) {
  val leaving = LocalLeaving.current
  val grown = remember { Animatable(0f) }
  val pull = rememberSheetPull(onClose)
  var place by remember { mutableStateOf<Rect?>(null) }
  SideEffect {
    pull.staysPut = true
    pull.leaving = leaving
  }
  LaunchedEffect(leaving, place != null) {
    if (!leaving) pull.reset()
    if (place != null) grown.animateTo(if (leaving) 0f else 1f, Motion.grow(leaving))
  }
  val back by rememberUpdatedState(onClose)
  val scope = rememberCoroutineScope()
  PredictiveBackHandler(enabled = !leaving) { events ->
    try {
      events.collect { grown.snapTo(1f - it.progress * 0.2f) }
      back()
    } catch (err: CancellationException) {
      scope.launch { grown.animateTo(1f, Motion.grow(false)) }
      throw err
    }
  }
  Box(
    Modifier.fillMaxSize().onGloballyPositioned {
      place = Rect(it.positionInWindow(), it.size.toSize())
      pull.height = it.size.height.toFloat()
    },
  ) {
    val at = grown.value
    val rest = place
    val corner = with(LocalDensity.current) { 40.dp.toPx() }
    val outline =
      rest?.let {
        val start = from.rect.translate(-it.left, -it.top - pull.offset)
        // Square again once it fills the screen.
        val radius = if (at >= 0.999f && pull.offset <= 0f) 0f else from.radius + (corner - from.radius) * at
        Grown(lerp(start, Rect(Offset.Zero, it.size), at), radius.coerceAtLeast(0f))
      } ?: Grown(Rect.Zero, 0f)
    Box(
      Modifier
        .fillMaxSize()
        .graphicsLayer {
          translationY = pull.offset
          alpha = if (rest == null) 0f else (at / 0.2f).coerceIn(0f, 1f)
          shape = outline
          clip = true
        }
        // Nothing underneath can be touched through it; on the way out touches reach the home page again.
        .then(if (leaving) Modifier else Modifier.pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } }),
    ) { content(pull) }
  }
}

/** A rounded rectangle somewhere inside the thing it cuts. A path, so borders and shadows follow it too. */
internal data class Grown(
  val rect: Rect,
  val radius: Float,
) : Shape {
  override fun createOutline(
    size: Size,
    layoutDirection: LayoutDirection,
    density: Density,
  ): Outline {
    // Before the first layout there is no rectangle yet, and a border around nothing crashes.
    val cut = if (rect.width < 1f || rect.height < 1f) Rect(Offset.Zero, size) else rect
    return Outline.Generic(Path().apply { addRoundRect(RoundRect(cut, CornerRadius(radius))) })
  }
}
