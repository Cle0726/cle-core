package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.R
import android.animation.ValueAnimator
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.tanh

@Composable
internal fun AirMail(
  modifier: Modifier,
  page: Int,
) {
  val dark = isSystemInDarkTheme()
  val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateFlow
    .collectAsState()
  val moving = lifecycle == Lifecycle.State.RESUMED && ValueAnimator.areAnimatorsEnabled()
  val drift = remember { Animatable(0f) }
  val glide = remember { Animatable(0f) }
  val turn = remember { Animatable(0f) }
  LaunchedEffect(moving) {
    if (!moving) return@LaunchedEffect
    launch { drift.animateTo(1f, infiniteRepeatable(tween(15000), RepeatMode.Reverse)) }
    launch { glide.animateTo(1f, infiniteRepeatable(tween(3100), RepeatMode.Reverse)) }
  }
  LaunchedEffect(page, moving) {
    if (moving) turn.animateTo(page.toFloat(), tween(490, easing = pageEase)) else turn.snapTo(page.toFloat())
  }
  // The original illustration has clear paper between the sky, post and foothills.
  // Crop on those quiet seams so the envelope travels with its strings, independently of the clouds.
  Image(
    painterResource(R.drawable.pinkie_airmail),
    null,
    modifier
      .fillMaxSize()
      .background(Brush.verticalGradient(PinkieSkin.light.stops(dark)))
      .drawWithContent {
        val sky = size.height * 0.104f
        val paper = size.height * 0.31f
        val slide = turn.value * size.width * 0.023f
        clipRect(bottom = sky) {
          scale(1.18f, 1f, center) {
            translate(left = drift.value * size.width * 0.06f - slide) { this@drawWithContent.drawContent() }
          }
        }
        clipRect(top = sky, bottom = paper) {
          scale(1.11f, 1f, center) {
            translate(left = -slide + 5.dp.toPx() * glide.value, top = 8.dp.toPx() * glide.value) { this@drawWithContent.drawContent() }
          }
        }
        clipRect(top = paper) {
          scale(1.06f, 1f, center) {
            translate(left = -drift.value * size.width * 0.018f) { this@drawWithContent.drawContent() }
          }
        }
      },
    contentScale = ContentScale.FillBounds,
    alpha = if (dark) 0.22f else 1f,
  )
}

// On short displays the hanging letter shares the navigation row. Leave its right quarter free.
internal fun guideSkipInset(
  width: Dp,
  height: Dp,
): Dp = if (height < 700.dp) width * 0.25f else 0.dp

internal fun pageTurn(
  page: Int,
  distance: Float,
  vertical: Float = 0f,
): Int =
  when {
    abs(vertical) >= abs(distance) -> page
    distance < -45f -> minOf(2, page + 1)
    distance > 45f -> maxOf(0, page - 1)
    else -> page
  }

// Distances use the same logical units as the Pocket prototype, independent of screen density.
internal fun pagePull(x: Float): Float = 87f * tanh(x / 144f)

internal fun practicePull(delta: Offset): Offset = Offset(57f * tanh(delta.x / 86f), 45f * tanh(delta.y / 98f))

private val pageEase = CubicBezierEasing(0.21f, 0.82f, 0.2f, 1f)

@Composable
private fun Modifier.followFinger(
  practice: Boolean,
  release: (Offset) -> Unit,
): Modifier {
  val onRelease by rememberUpdatedState(release)
  // Only the draw layer reads live travel. Don't recompose the page or start a tween on every move.
  var shift by remember { mutableStateOf<Offset?>(null) }
  val tail = remember { Animatable(Offset.Zero, Offset.VectorConverter) }
  val scope = rememberCoroutineScope()
  val settle: () -> Unit = {
    shift?.let { last ->
      scope.launch(start = CoroutineStart.UNDISPATCHED) {
        tail.snapTo(last)
        shift = null
        tail.animateTo(Offset.Zero, spring(dampingRatio = 0.81f, stiffness = 410f))
      }
    }
  }
  return pointerInput(practice) {
    var distance = Offset.Zero
    var moving = true
    val start: (Offset) -> Unit = {
      distance = Offset.Zero
      moving = ValueAnimator.areAnimatorsEnabled()
    }
    val track: (Offset) -> Unit = { step ->
      distance += step / density
      if (moving) shift = if (practice) practicePull(distance) else Offset(pagePull(distance.x), 0f)
    }
    val end: () -> Unit = {
      settle()
      onRelease(distance)
    }
    if (practice) {
      detectDragGestures(onDragStart = start, onDragCancel = settle, onDragEnd = end) { _, step -> track(step) }
    } else {
      detectHorizontalDragGestures(onDragStart = start, onDragCancel = settle, onDragEnd = end) { change, dx ->
        track(Offset(dx, change.position.y - change.previousPosition.y))
      }
    }
  }.graphicsLayer {
    val drag = shift ?: tail.value
    translationX = drag.x * density
    translationY = drag.y * density
    if (practice) {
      rotationZ = drag.x / 19f
      scaleX = 1f + 0.046f * (drag.getDistance() / 35f).coerceAtMost(1f)
      scaleY = scaleX
    }
  }
}

internal fun nextPractice(
  step: Int,
  control: Boolean,
): Int = (step + 1) % if (control) 2 else 3

@Composable
internal fun FirstLetter(
  returning: Boolean,
  onEnd: () -> Unit,
) {
  var page by rememberSaveable { mutableIntStateOf(0) }
  val behind = rememberHazeState()
  val haptics = LocalHapticFeedback.current
  val back = { if (page > 0) page -= 1 else onEnd() }
  BackHandler { back() }
  Box(Modifier.fillMaxSize()) {
    AirMail(Modifier.hazeSource(behind), page)
    BoxWithConstraints(Modifier.fillMaxSize().safeDrawingPadding(), contentAlignment = Alignment.TopCenter) {
      val room = maxHeight
      val skipInset = guideSkipInset(maxWidth.coerceAtMost(480.dp), room)
      Column(
        Modifier
          .widthIn(max = 480.dp)
          .fillMaxWidth()
          .verticalScroll(rememberScrollState())
          .heightIn(min = room)
          .padding(start = Space.XL, top = Space.XS, end = Space.XL, bottom = Space.L),
        horizontalAlignment = Alignment.CenterHorizontally,
      ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
          if (page > 0) RoundButton(PocketGlyph.KeyboardArrowLeft, "上一步", behind, onClick = back)
          Spacer(Modifier.weight(1f))
          TextButton(onClick = onEnd, modifier = Modifier.padding(end = skipInset)) { Text("跳过", color = LocalGlass.current.primary) }
        }
        Spacer(Modifier.weight(1.3f))
        AnimatedContent(
          targetState = page,
          modifier =
            Modifier.followFinger(practice = false) { distance ->
              val next = pageTurn(page, distance.x, distance.y)
              if (next != page) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
              page = next
            },
          transitionSpec = {
            val from = if (targetState > initialState) 44 else -44
            val slide = slideInHorizontally(tween(490, easing = pageEase)) { (it * from / 330f).toInt() }
            (slide + scaleIn(tween(490, easing = pageEase), initialScale = 0.94f) + fadeIn(tween(230))) togetherWith
              fadeOut(tween(115))
          },
          label = "welcome",
        ) { index ->
          Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            // Every page shows the computer as a print laid on the paper.
            Box(
              Modifier
                .rotate(if (index == 1) 1.2f else -1.2f)
                .letterPaper()
                .padding(Space.M),
              contentAlignment = Alignment.Center,
            ) {
              if (index == 0) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Space.M)) {
                  Image(
                    painterResource(R.drawable.pinkie_practice),
                    null,
                    Modifier.size(238.dp, 154.dp).clip(Radii.tag),
                    contentScale = ContentScale.Crop,
                  )
                  Text("电脑画面", fontFamily = songti, color = LocalGlass.current.primary)
                }
              } else {
                Practice(index == 2, behind)
              }
            }
            Spacer(Modifier.height(22.dp))
            val headline = listOf("让自己的电脑，随身走。", "边聊，边看它在做什么。", "想自己来，随时接管。")
            val copy =
              listOf(
                "手机和电脑登录同一账号，电脑在线自动连接。",
                "上滑画面变小窗，甩到边缘收起。",
                "点「接管」由你操作，处理完点「交还」。",
              )
            Column(Modifier.fillMaxWidth().letterPaper().padding(Space.L), verticalArrangement = Arrangement.spacedBy(Space.S)) {
              Text(headline[index], style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, fontFamily = songti, color = LocalGlass.current.ink)
              Text(copy[index], style = MaterialTheme.typography.bodyLarge, color = LocalGlass.current.inkSoft)
            }
          }
        }
        Spacer(Modifier.weight(1f))
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
          Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
            repeat(3) { index ->
              val dot by animateDpAsState(if (index == page) 24.dp else 6.dp, label = "page")
              Box(Modifier.size(dot, 6.dp).background(LocalGlass.current.primary.copy(alpha = if (index == page) 1f else 0.18f), CircleShape))
            }
          }
          Spacer(Modifier.weight(1f))
          if (page < 2) {
            QuietPill("下一步") {
              haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
              page += 1
            }
          } else {
            SealButton(if (returning) "回去" else "开始", if (returning) "回到首页" else "前往登录", true, onClick = onEnd)
          }
        }
      }
    }
  }
}

// A self-contained rehearsal. Never sends input to the linked machine.
@Composable
private fun Practice(
  control: Boolean,
  behind: HazeState,
) {
  var step by remember(control) { mutableIntStateOf(0) }
  val haptics = LocalHapticFeedback.current
  val cycle = {
    step = nextPractice(step, control)
    haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
  }
  val dock = !control && step == 2
  val small = !control && step == 1
  val source = remember { MutableInteractionSource() }
  val panelWidth = if (small) 124.dp else 238.dp
  val size by animateDpAsState(if (dock) 44.dp else panelWidth, spring(dampingRatio = 0.77f, stiffness = 400f), label = "fold")
  val dropTarget =
    when {
      dock -> 66.dp
      small -> 82.dp
      else -> 0.dp
    }
  val landing by animateDpAsState(dropTarget, spring(0.81f, 410f), label = "drop")
  val paper by animateFloatAsState(if (small || dock) 1f else 0f, tween(370, easing = pageEase), label = "reveal chat")
  val manual by animateFloatAsState(if (control && step == 1) 1f else 0f, tween(380, easing = pageEase), label = "take control")
  Box(Modifier.size(280.dp, 205.dp)) {
    if (paper > 0f) {
      Column(
        Modifier
          .padding(top = 9.dp)
          .fillMaxWidth()
          .height(145.dp)
          .graphicsLayer { alpha = paper * 0.8f }
          .glass(behind, Radii.card)
          .padding(horizontal = 18.dp, vertical = 21.dp),
        verticalArrangement = Arrangement.spacedBy(11.dp),
      ) {
        repeat(3) { line ->
          Spacer(Modifier.fillMaxWidth(if (line == 0) 0.43f else 0.74f).height(10.dp).background(LocalGlass.current.inkSoft.copy(alpha = 0.2f), CircleShape))
        }
      }
    }
    Box(
      Modifier
        .align(Alignment.TopCenter)
        .offset(x = (238.dp - size) / 2 + (paper * 18).dp, y = landing)
        .graphicsLayer {
          scaleX = 1f - manual * 0.04f
          scaleY = scaleX
        }.size(size, maxOf(62.dp, size / 1.55f))
        .then(if (control) Modifier else Modifier.followFinger(practice = true) { if (it.getDistance() > 28f) cycle() })
        .jelly(source)
        .glass(behind, RoundedCornerShape((22 - paper * 8).dp))
        .glint()
        .semantics { contentDescription = if (control) "练习接管" else "练习收窗" }
        .clickable(interactionSource = source, indication = null, onClick = cycle)
        .padding((6 - paper * 2).dp),
      contentAlignment = Alignment.Center,
    ) {
      if (dock) {
        Icon(PocketGlyph.KeyboardArrowLeft, "拉回", tint = LocalGlass.current.primary)
      } else {
        Image(painterResource(R.drawable.pinkie_practice), null, Modifier.fillMaxSize().clip(RoundedCornerShape((16 - paper * 6).dp)), contentScale = ContentScale.Crop)
        if (control) {
          Image(
            painterResource(R.drawable.pinkie_curl),
            null,
            Modifier.size(40.dp).graphicsLayer {
              alpha = 1f - manual
              scaleX = 1f - 0.9f * manual
              scaleY = scaleX
              translationY = -12.dp.toPx() * manual
            },
          )
          Text(
            if (step == 0) "接管" else "交还",
            Modifier
              .align(Alignment.BottomEnd)
              .padding(9.dp)
              .background(if (step == 0) Color(0xFF742741) else Color(0xFF236258), CircleShape)
              .padding(horizontal = 20.dp, vertical = 8.dp),
            color = Color.White,
          )
        }
      }
    }
    val label = if (control) listOf("练习模式 · 不操作电脑", "练习模式 · 你正在操作") else listOf("试试轻点画面", "向外甩或轻点，收成拉手", "轻点拉手，回到大画面")
    Text(label[step], Modifier.align(Alignment.BottomCenter), style = MaterialTheme.typography.bodyMedium, color = LocalGlass.current.primary)
  }
}
