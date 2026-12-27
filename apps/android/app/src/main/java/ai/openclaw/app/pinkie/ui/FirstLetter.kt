package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.R
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.spring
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState

@Composable
internal fun AirMail(modifier: Modifier) {
  val dark = isSystemInDarkTheme()
  Image(
    painterResource(R.drawable.pinkie_airmail),
    null,
    modifier.fillMaxSize().background(Color(0xFF201E2C)),
    contentScale = ContentScale.FillBounds,
    alpha = if (dark) 0.22f else 1f,
  )
}

internal fun pageTurn(
  page: Int,
  distance: Float,
): Int =
  when {
    distance < -45f -> minOf(2, page + 1)
    distance > 45f -> maxOf(0, page - 1)
    else -> page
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
    AirMail(Modifier.hazeSource(behind))
    BoxWithConstraints(Modifier.fillMaxSize().safeDrawingPadding(), contentAlignment = Alignment.TopCenter) {
      val room = maxHeight
      Column(
        Modifier
          .widthIn(max = 480.dp)
          .fillMaxWidth()
          .verticalScroll(rememberScrollState())
          .heightIn(min = room)
          .padding(horizontal = 24.dp, vertical = 18.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
      ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
          if (page > 0) RoundButton(PocketGlyph.KeyboardArrowLeft, "上一步", behind, onClick = back)
          Spacer(Modifier.weight(1f))
          TextButton(onClick = onEnd) { Text("跳过", color = LocalGlass.current.primary) }
        }
        Spacer(Modifier.weight(1.3f))
        val turn =
          Modifier.pointerInput(page) {
            var distance = 0f
            detectHorizontalDragGestures(
              onDragStart = { distance = 0f },
              onDragEnd = {
                val next = pageTurn(page, distance / density)
                if (next != page) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                page = next
              },
            ) { _, dx -> distance += dx }
          }
        AnimatedContent(targetState = page, modifier = turn, label = "welcome") { index ->
          Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            BoxWithConstraints(Modifier.fillMaxWidth().height(if (index == 0) 138.dp else 206.dp), contentAlignment = Alignment.Center) {
              if (index == 0) {
                RibbonTitle("letter", minOf(92f, room.value * 0.10f, maxWidth.value / 3.55f))
              } else {
                Practice(index == 2, behind)
              }
            }
            Spacer(Modifier.height(22.dp))
            val headline = listOf("让自己的电脑，随身走。", "边聊，边看它在做什么。", "想自己来，随时接管。")
            val copy =
              listOf(
                "在手机和电脑上登录同一账号。电脑在线时会自动连接，不用扫码。",
                "上滑电脑画面，把它变成小窗。向外甩到边缘收起，轻点拉手就能拉回来。",
                "点「接管」后，由你操作电脑。处理完再点「交还」，让 Pinkie 继续。",
              )
            Text(headline[index], style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(12.dp))
            Text(copy[index], Modifier.widthIn(max = 292.dp).heightIn(min = 90.dp), style = MaterialTheme.typography.bodyLarge, color = LocalGlass.current.inkSoft, textAlign = TextAlign.Center)
          }
        }
        Spacer(Modifier.weight(1f))
        Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
          repeat(3) { index ->
            val dot by animateDpAsState(if (index == page) 24.dp else 6.dp, label = "page")
            Box(Modifier.size(dot, 6.dp).background(LocalGlass.current.primary.copy(alpha = if (index == page) 1f else 0.18f), CircleShape))
          }
        }
        Spacer(Modifier.height(24.dp))
        val last = if (returning) "回到首页" else "前往登录"
        MainPill(if (page < 2) "下一步" else last, Modifier.fillMaxWidth().height(56.dp), forward = true) {
          haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
          if (page < 2) page += 1 else onEnd()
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
  Box(Modifier.size(280.dp, 205.dp)) {
    Box(
      Modifier
        .align(Alignment.TopCenter)
        .offset(x = (238.dp - size) / 2, y = (238.dp - size) / 4)
        .size(size, maxOf(62.dp, size / 1.55f))
        .jelly(source)
        .glass(behind, RoundedCornerShape(22.dp))
        .semantics { contentDescription = if (control) "练习接管" else "练习收窗" }
        .clickable(interactionSource = source, indication = null, onClick = cycle)
        .pointerInput(control) {
          var delta = Offset.Zero
          detectDragGestures(
            onDragStart = { delta = Offset.Zero },
            onDragEnd = { if (!control && delta.getDistance() > 30.dp.toPx()) cycle() },
          ) { _, movement -> delta += movement }
        }.padding(6.dp),
      contentAlignment = Alignment.Center,
    ) {
      if (dock) {
        Icon(PocketGlyph.KeyboardArrowLeft, "拉回", tint = LocalGlass.current.primary)
      } else {
        Image(painterResource(R.drawable.pinkie_practice), null, Modifier.fillMaxSize().clip(RoundedCornerShape(16.dp)), contentScale = ContentScale.Crop)
        if (control) {
          if (step == 0) Image(painterResource(R.drawable.pinkie_curl), null, Modifier.size(40.dp))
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
