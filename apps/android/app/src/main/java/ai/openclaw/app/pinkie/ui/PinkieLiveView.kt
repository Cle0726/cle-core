package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.pinkie.PinkieException
import ai.openclaw.app.pinkie.PinkieFrame
import ai.openclaw.app.pinkie.PinkieInput
import ai.openclaw.app.pinkie.PinkieInputQueue
import ai.openclaw.app.pinkie.PinkieLiveScreen
import ai.openclaw.app.pinkie.PinkieLiveState
import ai.openclaw.app.pinkie.PinkiePictureQuality
import ai.openclaw.app.pinkie.PinkieViewSize
import ai.openclaw.app.pinkie.ScreenMapper
import ai.openclaw.app.pinkie.ScreenPoint
import ai.openclaw.app.ui.OpenClawSystemBarAppearance
import android.app.Activity
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.BitmapFactory
import androidx.activity.compose.LocalActivity
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt

private const val MAX_ZOOM = 5f
private const val SCROLL_STEP_PX = 80f

@Composable
internal fun rememberPicture(frame: PinkieFrame?): ImageBitmap? {
  // Keeps the previous picture on screen while the next one decodes.
  val picture by produceState<ImageBitmap?>(null, frame?.id) {
    if (frame == null) {
      value = null
      return@produceState
    }
    val shown = frame
    withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(shown.jpeg, 0, shown.jpeg.size)?.asImageBitmap() }?.let { value = it }
  }
  return picture
}

internal fun liveLabel(state: PinkieLiveState): String =
  when {
    state.control?.mine == true -> "你在操作"
    state.control != null -> "${state.control.name} 在操作"
    !state.working?.step.isNullOrBlank() -> "Pinkie · ${state.working.step}"
    state.working?.tool == "app_browser" -> "Pinkie 在看网页"
    state.working != null -> "Pinkie 在操作"
    else -> "空闲"
  }

internal fun dockSide(
  x: Float,
  left: Float,
  projected: Float,
): Float = if (x + projected < left / 2) left else 0f

// Coordinates here are in dp. Resist vertical scrolling and ordinary edge docking.
internal fun parkSide(
  x: Float,
  left: Float,
  dx: Float,
  dy: Float,
  speed: Float,
): Int {
  if (left >= 0f || kotlin.math.abs(dx) <= kotlin.math.abs(dy) * 1.15f) return 0
  val sign = if (dx > 0f) 1 else -1
  val beyond = if (sign == 1) x else left - x
  val flick = beyond > -40f && speed * sign > 1050f && dx * sign > 28f
  return if (beyond >= 42f || flick) sign else 0
}

@Composable
private fun EdgeGrip(
  side: Int,
  room: IntSize,
  y: Float,
  onReturn: () -> Unit,
) {
  val colors = LocalGlass.current
  val right = side == 1
  val rim = if (right) RoundedCornerShape(topStart = Radii.CARD, bottomStart = Radii.CARD) else RoundedCornerShape(topEnd = Radii.CARD, bottomEnd = Radii.CARD)
  var stretch by remember { mutableStateOf(0f) }
  val haptics = LocalHapticFeedback.current
  val restore = {
    haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
    onReturn()
  }
  Box(
    contentAlignment = if (right) Alignment.CenterEnd else Alignment.CenterStart,
    modifier =
      Modifier
        .offset {
          val x = if (right) 0 else minOf(0, 44.dp.roundToPx() - room.width)
          IntOffset(x, y.roundToInt().coerceIn(0, maxOf(0, room.height - 76.dp.roundToPx())))
        }.size(44.dp, 76.dp)
        .pointerInput(side) {
          detectDragGestures(
            onDragStart = { stretch = 0f },
            onDragCancel = { stretch = 0f },
            onDragEnd = {
              if (stretch >= 17.dp.toPx()) restore()
              stretch = 0f
            },
          ) { change, by ->
            change.consume()
            stretch = (stretch - by.x * side).coerceIn(0f, 32.dp.toPx())
          }
        }.clickable(onClickLabel = "拉回电脑小窗", onClick = restore),
  ) {
    Box(
      contentAlignment = Alignment.Center,
      modifier =
        Modifier
          .graphicsLayer {
            transformOrigin = TransformOrigin(if (right) 1f else 0f, 0.5f)
            scaleX = 1f + stretch / 54.dp.toPx()
          }.size(30.dp, 68.dp)
          .shadow(8.dp, rim)
          .background(colors.glassFallback, rim)
          .border(1.dp, glassRim(colors), rim),
    ) {
      Icon(PocketGlyph.KeyboardArrowRight, "拉回电脑小窗", Modifier.size(19.dp).graphicsLayer { scaleX = -side.toFloat() }, tint = colors.primary)
    }
  }
}

/** Small picture of the computer floating over the chat while something is going on there. */
@Composable
internal fun LiveMiniWindow(
  room: IntSize,
  live: PinkieLiveScreen,
  onOpen: () -> Unit,
  onClose: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val state by live.state.collectAsState()
  val frame by live.frame.collectAsState()
  val picture = rememberPicture(frame)
  val problem by live.problem.collectAsState()
  val at = remember { Animatable(Offset.Zero, Offset.VectorConverter) }
  val drag = rememberCoroutineScope()
  var held by remember { mutableStateOf(false) }
  val lift by animateFloatAsState(if (held) 1.05f else 1f, spring(dampingRatio = 0.5f, stiffness = 500f), label = "lift")
  val arrive = remember { Animatable(0.4f) }
  LaunchedEffect(Unit) { arrive.animateTo(1f, spring(dampingRatio = 0.6f, stiffness = 350f)) }
  var measured by remember { mutableStateOf(IntSize.Zero) }
  val inset = with(androidx.compose.ui.platform.LocalDensity.current) { 14.dp.roundToPx() }
  var parked by remember { mutableStateOf(0) }
  val left = -maxOf(0, room.width - measured.width - 2 * inset).toFloat()
  val bottom = maxOf(0, room.height - measured.height).toFloat()
  LaunchedEffect(left, bottom) {
    at.updateBounds(lowerBound = Offset(left, 0f), upperBound = Offset(0f, bottom))
    at.snapTo(Offset(if (parked == -1 || (parked == 0 && at.value.x < left / 2)) left else 0f, at.value.y.coerceIn(0f, bottom)))
  }
  val haptics = LocalHapticFeedback.current
  val idle = state.working == null && state.control == null
  LaunchedEffect(live, parked, idle) {
    if (parked == 0) live.followScreen(PinkieViewSize.SMALL, gapMs = if (idle) 2500L else 0L)
  }
  val exit by animateFloatAsState(parked.toFloat(), spring(dampingRatio = 0.86f, stiffness = 490f), label = "edge")
  if (parked != 0) {
    EdgeGrip(parked, room, at.value.y + measured.height * 0.5f - inset * 2.7f) { parked = 0 }
    if (kotlin.math.abs(exit) > 0.99f) return
  }
  Box(
    modifier =
      modifier
        .offset { IntOffset(at.value.x.roundToInt() - inset, at.value.y.roundToInt()) }
        .width(184.dp)
        .onSizeChanged { measured = it }
        .graphicsLayer {
          translationX = exit * (size.width + inset)
          scaleX = lift * arrive.value
          scaleY = lift * arrive.value
          // It grows out of the screen button in the top corner.
          transformOrigin = TransformOrigin(if (arrive.value < 0.999f) 1f else 0.5f, if (arrive.value < 0.999f) 0f else 0.5f)
        }.shadow(if (held) 22.dp else 14.dp, Radii.cell)
        .clip(Radii.cell)
        .background(Color.Black)
        .border(if (state.working != null) 2.dp else 0.dp, if (state.working != null) MaterialTheme.colorScheme.primary else Color.Transparent, Radii.cell)
        .pointerInput(left, bottom) {
          var start = Offset.Zero
          var travel = Offset.Zero
          val velocity = VelocityTracker()
          val limit = 72.dp.toPx()
          val settle: (Float) -> Unit = { projected ->
            held = false
            val side = dockSide(at.value.x, left, projected.coerceIn(-limit, limit))
            drag.launch { at.animateTo(Offset(side, at.value.y), spring(dampingRatio = 0.76f, stiffness = 420f)) }
          }
          detectDragGestures(
            onDragStart = {
              start = at.value
              travel = Offset.Zero
              velocity.resetTracking()
              held = true
              haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
            },
            onDragEnd = {
              val speed = velocity.calculateVelocity().x
              val edge = parkSide((start.x + travel.x) / density, left / density, travel.x / density, travel.y / density, speed / density)
              if (edge != 0) parked = edge
              settle(speed * 0.12f)
              haptics.performHapticFeedback(HapticFeedbackType.Confirm)
            },
            onDragCancel = { settle(0f) },
          ) { change, by ->
            change.consume()
            travel += by
            velocity.addPosition(change.uptimeMillis, travel)
            val destination = start + travel
            drag.launch { at.snapTo(destination) }
          }
        }.clickable(onClickLabel = "放大画面", onClick = onOpen),
  ) {
    val shape = 1.6f
    if (picture != null) {
      Image(bitmap = picture, contentDescription = "电脑小窗口", contentScale = ContentScale.Fit, modifier = Modifier.fillMaxWidth().aspectRatio(shape))
    } else {
      Box(Modifier.fillMaxWidth().aspectRatio(shape))
    }
    // Never a bare black box: say that the picture is on its way, or what is in its way.
    val words = problem ?: if (picture == null) "正在取画面" else null
    if (words != null) {
      Text(
        words,
        style = MaterialTheme.typography.bodySmall,
        color = Color.White,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier =
          Modifier
            .align(if (picture == null) Alignment.Center else Alignment.BottomCenter)
            .padding(6.dp)
            .background(Color.Black.copy(alpha = 0.6f), CircleShape)
            .padding(horizontal = 8.dp, vertical = 4.dp),
      )
    }
    IconButton(onClick = onClose, modifier = Modifier.align(Alignment.TopEnd).size(44.dp)) {
      Icon(PocketGlyph.Close, contentDescription = "收起画面", tint = Color.White, modifier = Modifier.size(22.dp).background(Color.Black.copy(alpha = 0.55f), CircleShape).padding(4.dp))
    }
  }
}

/** The computer's screen, full size: look, take over, hand back. */
@Composable
internal fun LiveFullScreen(
  takeOnOpen: Boolean,
  live: PinkieLiveScreen,
  onClose: () -> Unit,
) {
  val state by live.state.collectAsState()
  val problem by live.problem.collectAsState()
  val mine = state.control?.mine == true
  val action = rememberAction()
  val feedback = LocalHapticFeedback.current
  var controlled by remember { mutableStateOf(mine) }
  LaunchedEffect(mine) {
    if (mine && !controlled) feedback.performHapticFeedback(HapticFeedbackType.Confirm)
    controlled = mine
  }
  LaunchedEffect(Unit) { if (takeOnOpen && !mine && state.available) action.run { live.takeOver() } }
  val take = rememberPoke { action.run { if (mine) live.handBack() else live.takeOver() } }
  // Actions go out strictly in order; mouse moves coalesce so slides stay responsive.
  val inputs = remember { PinkieInputQueue() }
  DisposableEffect(inputs) { onDispose { inputs.close() } }
  var failure by remember { mutableStateOf<String?>(null) }
  var focus by remember(state.control != null) { mutableStateOf(false) }
  var trackpad by remember { mutableStateOf(true) }
  var cursor by remember { mutableStateOf(ScreenPoint(0.5, 0.5)) }
  var dragOrigin by remember { mutableStateOf<ScreenPoint?>(null) }
  // Zoomed close in, the picture is asked for again, sharper.
  var zoomed by remember { mutableStateOf(false) }
  LaunchedEffect(mine) {
    dragOrigin = null
    if (mine) {
      cursor = ScreenPoint(0.5, 0.5)
      inputs.enqueueMove(cursor)
    }
  }
  LaunchedEffect(live, focus, zoomed) { live.followScreen(PinkieViewSize.FULL, focus = focus, zoomed = zoomed) }
  LaunchedEffect(live) {
    while (true) {
      val input = inputs.next() ?: break
      failure =
        try {
          live.send(input)
          null
        } catch (err: PinkieException) {
          err.message
        } catch (err: CancellationException) {
          throw err
        } catch (_: Exception) {
          "未收到电脑确认，请检查画面后再操作。"
        }
    }
  }
  val activity = LocalActivity.current
  val wide = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE
  var keyboard by remember(mine, wide) { mutableStateOf(false) }
  var compact by remember(wide, mine, focus, keyboard) { mutableStateOf(false) }
  LaunchedEffect(compact, wide, mine, focus, keyboard) {
    if (!compact && !keyboard) {
      delay(6500)
      compact = true
    }
  }
  DisposableEffect(activity) {
    val before = activity?.requestedOrientation
    onDispose { if (activity != null && before != null) activity.requestedOrientation = before }
  }
  val back = Modifier.swipeBack(onBack = onClose)
  // The page under it has its own status bar words: put them back on leaving, or they stay white by day.
  val view = LocalView.current
  DisposableEffect(view) {
    val bars = (view.context as? Activity)?.window?.let { WindowCompat.getInsetsController(it, view) }
    if (bars == null) {
      onDispose {}
    } else {
      val status = bars.isAppearanceLightStatusBars
      val navigation = bars.isAppearanceLightNavigationBars
      onDispose {
        bars.isAppearanceLightStatusBars = status
        bars.isAppearanceLightNavigationBars = navigation
      }
    }
  }
  OpenClawSystemBarAppearance(lightAppearance = false)
  val behind = rememberHazeState()
  CompositionLocalProvider(LocalGlass provides nightGlass, LocalContentColor provides nightGlass.ink) {
    Box(modifier = back.fillMaxSize().background(Color.Black).safeDrawingPadding()) {
      ScreenPicture(
        live = live,
        mine = mine,
        trackpad = trackpad,
        cursor = cursor,
        dragOrigin = dragOrigin,
        working = state.working != null,
        onCursorChange = { cursor = it },
        onMove = { inputs.enqueueMove(it) },
        onInput = { inputs.enqueue(it) },
        onZoom = { zoomed = PinkiePictureQuality.closeUp(zoomed, it) },
        modifier = Modifier.padding(horizontal = if (wide) 56.dp else 0.dp).fillMaxSize().hazeSource(behind),
      )

      @Composable
      fun rotate() {
        TextButton(
          onClick = {
            feedback.performHapticFeedback(HapticFeedbackType.TextHandleMove)
            activity?.requestedOrientation = if (wide) ActivityInfo.SCREEN_ORIENTATION_PORTRAIT else ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
          },
          modifier = Modifier.glass(behind, CircleShape),
          contentPadding =
            androidx.compose.foundation.layout
              .PaddingValues(4.dp),
        ) { Text(if (wide) "竖屏" else "横屏", color = nightGlass.ink) }
      }

      @Composable
      fun toggleKeys() {
        if (mine) {
          TextButton(
            onClick = {
              keyboard = !keyboard
              feedback.performHapticFeedback(HapticFeedbackType.TextHandleMove)
            },
            modifier = Modifier.glass(behind, CircleShape),
            contentPadding =
              androidx.compose.foundation.layout
                .PaddingValues(4.dp),
          ) { Text(if (keyboard) "收起" else "键盘", color = nightGlass.ink) }
        }
      }

      @Composable
      fun secondary() {
        if (!compact) {
          rotate()
          if (state.control == null && (focus || state.working != null)) {
            TextButton(
              onClick = {
                feedback.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                focus = !focus
              },
              modifier = Modifier.glass(behind, CircleShape),
              contentPadding =
                androidx.compose.foundation.layout
                  .PaddingValues(4.dp),
            ) { Text(if (focus) "整屏" else "聚焦", color = nightGlass.ink) }
          }
        } else {
          TextButton(
            onClick = { compact = false },
            modifier = Modifier.glass(behind, CircleShape),
            contentPadding =
              androidx.compose.foundation.layout
                .PaddingValues(4.dp),
          ) { Text("更多", color = nightGlass.ink) }
        }
      }
      if (wide) {
        Column(Modifier.align(Alignment.TopStart).width(54.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
          RoundButton(PocketGlyph.KeyboardArrowLeft, "返回", behind, onClick = onClose)
          secondary()
        }
        Column(Modifier.align(Alignment.TopEnd).width(54.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
          Button(
            onClick = take.click,
            enabled = !action.busy && (mine || state.available),
            modifier = take.modifier,
            contentPadding =
              androidx.compose.foundation.layout
                .PaddingValues(4.dp),
          ) {
            Text(
              if (action.busy) {
                "…"
              } else if (mine) {
                "交还"
              } else {
                "接管"
              },
            )
          }
          toggleKeys()
        }
      } else {
        Row(
          Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
          RoundButton(PocketGlyph.KeyboardArrowLeft, "返回", behind, onClick = onClose)
          secondary()
          Text(liveLabel(state), style = MaterialTheme.typography.labelMedium, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
          MainPill(text = if (mine) "交还" else "接管", enabled = !action.busy && (mine || state.available), busy = action.busy, modifier = take.modifier, onClick = take.click)
        }
      }
      Column(
        modifier =
          Modifier
            .align(Alignment.BottomCenter)
            .fillMaxWidth()
            .padding(horizontal = if (wide) 60.dp else 14.dp, vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        val words = action.problem ?: failure ?: problem ?: if (state.available) null else "这台电脑没有开放画面。"
        if (words != null) Text(words, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.glass(behind, CircleShape).padding(horizontal = 18.dp, vertical = 10.dp))
        if (mine && !keyboard) {
          MouseControlBar(
            behind = behind,
            trackpad = trackpad,
            dragging = dragOrigin != null,
            onToggleMode = {
              trackpad = !trackpad
              dragOrigin = null
            },
            onLeftClick = { inputs.enqueue(PinkieInput.click(cursor)) },
            onDoubleClick = { inputs.enqueue(PinkieInput.click(cursor, double = true)) },
            onRightClick = { inputs.enqueue(PinkieInput.click(cursor, PinkieInput.Button.RIGHT)) },
            onDragToggle = {
              val start = dragOrigin
              if (start == null) {
                dragOrigin = cursor
              } else {
                dragOrigin = null
                inputs.enqueue(PinkieInput.drag(start, cursor))
              }
            },
            onScrollUp = { PinkieInput.scroll(cursor, 0f, 120f)?.let { inputs.enqueue(it) } },
            onScrollDown = { PinkieInput.scroll(cursor, 0f, -120f)?.let { inputs.enqueue(it) } },
          )
        }
        if (!wide) toggleKeys()
        if (mine && keyboard) KeyPanel(behind) { inputs.enqueue(it) }
      }
    }
  }
}

@Composable
private fun MouseControlBar(
  behind: HazeState,
  trackpad: Boolean,
  dragging: Boolean,
  onToggleMode: () -> Unit,
  onLeftClick: () -> Unit,
  onDoubleClick: () -> Unit,
  onRightClick: () -> Unit,
  onDragToggle: () -> Unit,
  onScrollUp: () -> Unit,
  onScrollDown: () -> Unit,
) {
  val accentColor = accent()
  Row(
    modifier = Modifier.glass(behind, CircleShape).horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp, vertical = 4.dp),
    horizontalArrangement = Arrangement.spacedBy(6.dp),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    @Composable
    fun actionChip(
      label: String,
      highlighted: Boolean = false,
      onClick: () -> Unit,
    ) {
      TextButton(
        onClick = onClick,
        modifier = Modifier.clip(CircleShape).background(if (highlighted) accentColor else Color.White.copy(alpha = 0.14f)),
        contentPadding =
          androidx.compose.foundation.layout
            .PaddingValues(horizontal = 12.dp, vertical = 6.dp),
      ) { Text(label, color = Color.White, style = MaterialTheme.typography.labelLarge) }
    }
    actionChip(if (trackpad) "鼠标·触控板" else "直点屏幕", highlighted = trackpad, onClick = onToggleMode)
    actionChip("左键", onClick = onLeftClick)
    actionChip("双击", onClick = onDoubleClick)
    actionChip("右键", onClick = onRightClick)
    actionChip(if (dragging) "松开拖放" else "拖放", highlighted = dragging, onClick = onDragToggle)
    actionChip("↑滚", onClick = onScrollUp)
    actionChip("↓滚", onClick = onScrollDown)
  }
}

private fun DrawScope.drawMousePointer(
  tip: Offset,
  dragStart: Offset?,
  accentColor: Color,
) {
  if (dragStart != null) {
    drawLine(
      color = accentColor,
      start = dragStart,
      end = tip,
      strokeWidth = 2.dp.toPx(),
      pathEffect = PathEffect.dashPathEffect(floatArrayOf(12f, 8f)),
    )
    drawCircle(color = accentColor, radius = 5.dp.toPx(), center = dragStart)
  }
  val sx = 22.dp.toPx() / 22f
  val sy = 26.dp.toPx() / 26f
  val arrow =
    Path().apply {
      moveTo(tip.x, tip.y)
      lineTo(tip.x, tip.y + 21f * sy)
      lineTo(tip.x + 5.5f * sx, tip.y + 16.5f * sy)
      lineTo(tip.x + 9.8f * sx, tip.y + 24.8f * sy)
      lineTo(tip.x + 13.2f * sx, tip.y + 23.2f * sy)
      lineTo(tip.x + 9.0f * sx, tip.y + 15.0f * sy)
      lineTo(tip.x + 16.8f * sx, tip.y + 15.0f * sy)
      close()
    }
  drawPath(arrow, color = Color.Black.copy(alpha = 0.45f), style = Stroke(width = 4.5.dp.toPx(), join = StrokeJoin.Round))
  drawPath(arrow, color = accentColor)
  drawPath(arrow, color = Color.White, style = Stroke(width = 2.dp.toPx(), join = StrokeJoin.Round))
}

@Composable
private fun ScreenPicture(
  live: PinkieLiveScreen,
  mine: Boolean,
  trackpad: Boolean,
  cursor: ScreenPoint,
  dragOrigin: ScreenPoint?,
  working: Boolean,
  onCursorChange: (ScreenPoint) -> Unit,
  onMove: (ScreenPoint) -> Unit,
  onInput: (PinkieInput) -> Unit,
  onZoom: (Float) -> Unit,
  modifier: Modifier = Modifier,
) {
  val stream by live.frame.collectAsState()
  val frame = stream?.takeIf { !mine || it.desktop }
  val taps = LocalTaps.current
  var origin by remember { mutableStateOf(Offset.Zero) }
  val pulse by rememberInfiniteTransition(label = "pulse").animateFloat(1f, 0.35f, infiniteRepeatable(tween(800), RepeatMode.Reverse), label = "glow")
  // White when your finger drives the computer, pink while Pinkie does.
  val edge by animateFloatAsState(if (mine) 1f else 0f, spring(dampingRatio = 0.6f, stiffness = 300f), label = "edge")
  val picture = rememberPicture(frame)
  var box by remember { mutableStateOf(IntSize.Zero) }
  var zoom by remember { mutableStateOf(1f) }
  var pan by remember { mutableStateOf(Offset.Zero) }
  val inControl by rememberUpdatedState(mine && frame?.desktop == true)
  val isTrackpad by rememberUpdatedState(trackpad)
  val currentCursor by rememberUpdatedState(cursor)
  val setCursor by rememberUpdatedState(onCursorChange)
  val sendMove by rememberUpdatedState(onMove)
  val send by rememberUpdatedState(onInput)
  val zoomedTo by rememberUpdatedState(onZoom)
  LaunchedEffect(Unit) { snapshotFlow { zoom }.collect { zoomedTo(it) } }

  val latest by rememberUpdatedState(frame)

  fun mapper() = ScreenMapper(box.width.toFloat(), box.height.toFloat(), latest?.width ?: 0, latest?.height ?: 0, zoom, pan.x, pan.y)

  fun point(at: Offset) = mapper().toScreen(at.x, at.y)
  val cursorAccent = accent()
  Box(
    modifier =
      modifier
        .onGloballyPositioned { origin = it.positionInWindow() }
        .drawWithContent {
          drawContent()
          val shown = frame?.takeIf { it.width > 0 && it.height > 0 }
          if (shown != null && zoom <= 1.02f && (mine || working)) {
            val fit = minOf(size.width / shown.width, size.height / shown.height)
            val pictureSize = Size(shown.width * fit, shown.height * fit)
            val corner = Offset((size.width - pictureSize.width) / 2, (size.height - pictureSize.height) / 2)
            val line = 3.dp.toPx()
            val color = if (mine) Color.White.copy(alpha = edge) else cursorAccent.copy(alpha = pulse)
            drawRect(color, topLeft = corner, size = pictureSize, style = Stroke(line))
          }
          if (inControl) {
            val map = mapper()
            map.toView(cursor)?.let { (cx, cy) ->
              val dragTip = dragOrigin?.let { map.toView(it) }?.let { (dx, dy) -> Offset(dx, dy) }
              drawMousePointer(Offset(cx, cy), dragTip, cursorAccent)
            }
          }
        }.onSizeChanged {
          box = it
          zoom = 1f
          pan = Offset.Zero
        }.clip(RoundedCornerShape(0.dp))
        .pointerInput(live) {
          awaitEachGesture {
            awaitFirstDown(requireUnconsumed = false)
            var moving = false
            var travelled = Offset.Zero
            var scrolled = Offset.Zero
            var activeCursor = currentCursor
            do {
              val event = awaitPointerEvent()
              val by = event.calculatePan()
              val fingers = event.changes.count { it.pressed }
              travelled += by
              if (fingers > 1 || travelled.getDistance() > viewConfiguration.touchSlop) moving = true
              if (moving) {
                if (fingers > 1) {
                  zoom = (zoom * event.calculateZoom()).coerceIn(1f, MAX_ZOOM)
                  pan += by
                  mapper().clamped().let { pan = Offset(it.panX, it.panY) }
                } else if (inControl && isTrackpad) {
                  activeCursor = mapper().moveCursor(activeCursor, by.x, by.y)
                  setCursor(activeCursor)
                  sendMove(activeCursor)
                } else if (zoom > 1.02f || !inControl) {
                  zoom = (zoom * event.calculateZoom()).coerceIn(1f, MAX_ZOOM)
                  pan += by
                  mapper().clamped().let { pan = Offset(it.panX, it.panY) }
                } else {
                  // Direct mode and not zoomed: a swipe scrolls what is under the finger.
                  scrolled += by
                  if (scrolled.getDistance() >= SCROLL_STEP_PX) {
                    point(event.calculateCentroid())?.let { at -> PinkieInput.scroll(at, scrolled.x, scrolled.y)?.let(send) }
                    scrolled = Offset.Zero
                  }
                }
                event.changes.forEach { if (it.positionChanged()) it.consume() }
              }
            } while (event.changes.any { it.pressed })
            if (moving && inControl && isTrackpad) {
              sendMove(activeCursor)
            }
          }
        }.pointerInput(live, mine) {
          if (mine) {
            detectTapGestures(
              onTap = { at ->
                if (!inControl) return@detectTapGestures
                if (isTrackpad) {
                  mapper().toView(currentCursor)?.let { (cx, cy) -> taps.finger(origin + Offset(cx, cy)) }
                  send(PinkieInput.click(currentCursor))
                } else {
                  point(at)?.let { hit ->
                    taps.finger(origin + at)
                    setCursor(hit)
                    send(PinkieInput.click(hit))
                  }
                }
              },
              onLongPress = { at ->
                if (!inControl) return@detectTapGestures
                if (isTrackpad) {
                  mapper().toView(currentCursor)?.let { (cx, cy) -> taps.finger(origin + Offset(cx, cy)) }
                  send(PinkieInput.click(currentCursor, PinkieInput.Button.RIGHT))
                } else {
                  point(at)?.let { hit ->
                    taps.finger(origin + at)
                    setCursor(hit)
                    send(PinkieInput.click(hit, PinkieInput.Button.RIGHT))
                  }
                }
              },
            )
          } else {
            detectTapGestures(
              onDoubleTap = {
                zoom = if (zoom > 1.02f) 1f else 2f
                pan = Offset.Zero
              },
            )
          }
        },
    contentAlignment = Alignment.Center,
  ) {
    if (picture != null) {
      Image(
        bitmap = picture,
        contentDescription = "电脑画面",
        contentScale = ContentScale.Fit,
        modifier =
          Modifier.fillMaxSize().graphicsLayer {
            scaleX = zoom
            scaleY = zoom
            translationX = pan.x
            translationY = pan.y
          },
      )
    }
  }
}

internal val desktopKeys =
  listOf(
    "保存" to "ctrl+s",
    "撤销" to "ctrl+z",
    "复制" to "ctrl+c",
    "粘贴" to "ctrl+v",
    "全选" to "ctrl+a",
    "剪切" to "ctrl+x",
    "重做" to "ctrl+shift+z",
    "查找" to "ctrl+f",
    "切换窗口" to "alt+tab",
    "回车" to "enter",
    "退格" to "backspace",
    "Esc" to "esc",
    "Tab" to "tab",
    "上一项" to "shift+tab",
    "地址栏" to "ctrl+l",
    "新标签" to "ctrl+t",
    "刷新" to "ctrl+r",
    "另存为" to "ctrl+shift+s",
    "↑" to "up",
    "↓" to "down",
    "←" to "left",
    "→" to "right",
    "上翻页" to "pageup",
    "下翻页" to "pagedown",
    "行首" to "home",
    "行尾" to "end",
  )

@Composable
private fun KeyPanel(
  behind: HazeState,
  onInput: (PinkieInput) -> Unit,
) {
  var text by remember { mutableStateOf("") }
  Column(modifier = Modifier.fillMaxWidth().glass(behind, Radii.card).padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Row(modifier = Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      val haptics = LocalHapticFeedback.current
      desktopKeys.forEach { (label, combo) ->
        val source = remember { MutableInteractionSource() }
        Text(
          label,
          style = MaterialTheme.typography.labelLarge,
          modifier =
            Modifier
              .jelly(source, down = 0.86f)
              .clip(CircleShape)
              .background(LocalGlass.current.cell)
              .clickable(interactionSource = source, indication = LocalIndication.current) {
                haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                onInput(PinkieInput.keys(combo))
              }.padding(horizontal = 16.dp, vertical = 12.dp),
        )
      }
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      GlassField(value = text, onValueChange = { text = it }, label = "在电脑上打字", modifier = Modifier.weight(1f))
      RoundButton(PocketGlyph.Send, "打到电脑上", behind, enabled = text.isNotEmpty()) {
        onInput(PinkieInput.text(text))
        text = ""
      }
    }
  }
}
