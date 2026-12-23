package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.pinkie.PinkieException
import ai.openclaw.app.pinkie.PinkieFrame
import ai.openclaw.app.pinkie.PinkieInput
import ai.openclaw.app.pinkie.PinkieLiveScreen
import ai.openclaw.app.pinkie.PinkieLiveState
import ai.openclaw.app.pinkie.PinkieViewSize
import ai.openclaw.app.pinkie.ScreenMapper
import ai.openclaw.app.ui.OpenClawSystemBarAppearance
import android.graphics.BitmapFactory
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt

private const val MAX_ZOOM = 5f
private const val SCROLL_STEP_PX = 80f

@Composable
private fun rememberPicture(frame: PinkieFrame?): ImageBitmap? {
  // Keeps the previous picture on screen while the next one decodes.
  val picture by produceState<ImageBitmap?>(null, frame?.id) {
    val shown = frame ?: return@produceState
    withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(shown.jpeg, 0, shown.jpeg.size)?.asImageBitmap() }?.let { value = it }
  }
  return picture
}

internal fun liveLabel(state: PinkieLiveState): String =
  when {
    state.control?.mine == true -> "你在操作"
    state.control != null -> "${state.control.name} 在操作"
    state.working != null -> "碧琪在操作"
    else -> "空闲"
  }

/** Small picture of the computer floating over the chat while something is going on there. */
@Composable
internal fun LiveMiniWindow(
  live: PinkieLiveScreen,
  onOpen: () -> Unit,
  onClose: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val state by live.state.collectAsState()
  val frame by live.frame.collectAsState()
  val picture = rememberPicture(frame)
  var moved by remember { mutableStateOf(Offset.Zero) }
  LaunchedEffect(live) { live.followScreen(PinkieViewSize.SMALL) }
  Box(
    modifier =
      modifier
        .offset { IntOffset(moved.x.roundToInt(), moved.y.roundToInt()) }
        .width(176.dp)
        .shadow(10.dp, RoundedCornerShape(14.dp))
        .clip(RoundedCornerShape(14.dp))
        .background(Color.Black)
        .pointerInput(Unit) {
          detectDragGestures { change, by ->
            change.consume()
            moved += by
          }
        }.clickable(onClickLabel = "放大画面", onClick = onOpen),
  ) {
    val shape = frame?.takeIf { it.width > 0 && it.height > 0 }?.let { it.width.toFloat() / it.height } ?: (16f / 10f)
    if (picture != null) {
      Image(bitmap = picture, contentDescription = "电脑小窗口", contentScale = ContentScale.Fit, modifier = Modifier.fillMaxWidth().aspectRatio(shape))
    } else {
      Box(Modifier.fillMaxWidth().aspectRatio(shape))
    }
    Text(
      liveLabel(state),
      color = Color.White,
      style = MaterialTheme.typography.labelSmall,
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
      modifier = Modifier.align(Alignment.BottomStart).padding(6.dp).background(Color.Black.copy(alpha = 0.6f), CircleShape).padding(horizontal = 8.dp, vertical = 3.dp),
    )
    IconButton(onClick = onClose, modifier = Modifier.align(Alignment.TopEnd).size(36.dp)) {
      Icon(Icons.Default.Close, contentDescription = "收起画面", tint = Color.White, modifier = Modifier.size(22.dp).background(Color.Black.copy(alpha = 0.55f), CircleShape).padding(4.dp))
    }
  }
}

/** The computer's screen, full size: look, take over, hand back. */
@Composable
internal fun LiveFullScreen(
  live: PinkieLiveScreen,
  onClose: () -> Unit,
) {
  val state by live.state.collectAsState()
  val problem by live.problem.collectAsState()
  val mine = state.control?.mine == true
  val action = rememberAction()
  // Taps and scrolls go out one after another, in the order they were made.
  val inputs = remember { Channel<PinkieInput>(Channel.UNLIMITED) }
  var failure by remember { mutableStateOf<String?>(null) }
  LaunchedEffect(live) { live.followScreen(PinkieViewSize.FULL) }
  LaunchedEffect(live) {
    for (input in inputs) {
      failure =
        try {
          live.send(input)
          null
        } catch (err: PinkieException) {
          err.message
        } catch (_: IllegalStateException) {
          "电脑没有连上，请稍后再试。"
        }
    }
  }
  BackHandler(onBack = onClose)
  OpenClawSystemBarAppearance(lightAppearance = false)
  Column(modifier = Modifier.fillMaxSize().background(Color.Black).safeDrawingPadding().imePadding()) {
    Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
      IconButton(onClick = onClose) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "返回", tint = Color.White) }
      Text(liveLabel(state), color = Color.White, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
      Button(
        onClick = { action.run { if (mine) live.handBack() else live.takeOver() } },
        enabled = !action.busy && (mine || state.available),
        modifier = Modifier.padding(end = 10.dp),
      ) { Text(if (mine) "交还" else "接管") }
    }
    ScreenPicture(live = live, mine = mine, onInput = { inputs.trySend(it) }, modifier = Modifier.weight(1f).fillMaxWidth())
    val words = action.problem ?: failure ?: problem ?: if (state.available) null else "这台电脑没有开放画面。"
    if (words != null) Text(words, color = Color(0xFFFFB3C8), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
    if (mine) KeyPanel { inputs.trySend(it) }
  }
}

@Composable
private fun ScreenPicture(
  live: PinkieLiveScreen,
  mine: Boolean,
  onInput: (PinkieInput) -> Unit,
  modifier: Modifier = Modifier,
) {
  val frame by live.frame.collectAsState()
  val picture = rememberPicture(frame)
  var box by remember { mutableStateOf(IntSize.Zero) }
  var zoom by remember { mutableStateOf(1f) }
  var pan by remember { mutableStateOf(Offset.Zero) }
  val inControl by rememberUpdatedState(mine)
  val send by rememberUpdatedState(onInput)

  fun mapper() = ScreenMapper(box.width.toFloat(), box.height.toFloat(), frame?.width ?: 0, frame?.height ?: 0, zoom, pan.x, pan.y)

  fun point(at: Offset) = mapper().toScreen(at.x, at.y)
  Box(
    modifier =
      modifier
        .onSizeChanged { box = it }
        .clip(RoundedCornerShape(0.dp))
        .pointerInput(live) {
          awaitEachGesture {
            awaitFirstDown(requireUnconsumed = false)
            var moving = false
            var travelled = Offset.Zero
            var scrolled = Offset.Zero
            do {
              val event = awaitPointerEvent()
              val by = event.calculatePan()
              val fingers = event.changes.count { it.pressed }
              travelled += by
              if (fingers > 1 || travelled.getDistance() > viewConfiguration.touchSlop) moving = true
              if (moving) {
                if (fingers > 1 || zoom > 1.02f || !inControl) {
                  zoom = (zoom * event.calculateZoom()).coerceIn(1f, MAX_ZOOM)
                  pan += by
                  mapper().clamped().let { pan = Offset(it.panX, it.panY) }
                } else {
                  // Taken over and not zoomed: a swipe scrolls what is under the finger.
                  scrolled += by
                  if (scrolled.getDistance() >= SCROLL_STEP_PX) {
                    point(event.calculateCentroid())?.let { at -> PinkieInput.scroll(at, scrolled.x, scrolled.y)?.let(send) }
                    scrolled = Offset.Zero
                  }
                }
                event.changes.forEach { if (it.positionChanged()) it.consume() }
              }
            } while (event.changes.any { it.pressed })
          }
        }.pointerInput(live, mine) {
          if (mine) {
            detectTapGestures(
              onTap = { at -> point(at)?.let { send(PinkieInput.click(it)) } },
              onDoubleTap = { at -> point(at)?.let { send(PinkieInput.click(it, double = true)) } },
              onLongPress = { at -> point(at)?.let { send(PinkieInput.click(it, PinkieInput.Button.RIGHT)) } },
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

private val keys =
  listOf("回车" to "enter", "退格" to "backspace", "Esc" to "esc", "Tab" to "tab", "复制" to "ctrl+c", "粘贴" to "ctrl+v", "撤销" to "ctrl+z", "全选" to "ctrl+a", "切换窗口" to "alt+tab", "↑" to "up", "↓" to "down", "←" to "left", "→" to "right")

@Composable
private fun KeyPanel(onInput: (PinkieInput) -> Unit) {
  var text by remember { mutableStateOf("") }
  Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
    Row(modifier = Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      keys.forEach { (label, combo) ->
        AssistChip(onClick = { onInput(PinkieInput.keys(combo)) }, label = { Text(label) }, colors = AssistChipDefaults.assistChipColors(labelColor = Color.White))
      }
    }
    Surface(shape = RoundedCornerShape(24.dp), color = Color(0xFF241C20)) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        OutlinedTextField(
          value = text,
          onValueChange = { text = it },
          placeholder = { Text("在电脑上打字", color = Color.White.copy(alpha = 0.6f)) },
          maxLines = 3,
          colors =
            OutlinedTextFieldDefaults.colors(
              focusedTextColor = Color.White,
              unfocusedTextColor = Color.White,
              focusedBorderColor = Color.Transparent,
              unfocusedBorderColor = Color.Transparent,
            ),
          modifier = Modifier.weight(1f),
        )
        IconButton(
          onClick = {
            onInput(PinkieInput.text(text))
            text = ""
          },
          enabled = text.isNotEmpty(),
        ) { Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "打到电脑上", tint = if (text.isEmpty()) Color.Gray else Color.White) }
      }
    }
  }
}
