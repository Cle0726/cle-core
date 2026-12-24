package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.pinkie.PinkieFrame
import ai.openclaw.app.pinkie.PinkieLiveScreen
import ai.openclaw.app.pinkie.PinkieViewSize
import android.graphics.BitmapFactory
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Image
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** How often the home card refreshes its picture. */
private const val HOME_GAP_MS = 2_500L

private val suggestions = listOf("看看电脑上开着什么", "帮我盯着新消息", "整理一下下载文件夹")

/**
 * The empty home: the user's computer itself, and things to ask with one tap. Laid out from the top,
 * so a card arriving above the composer covers the bottom and moves nothing.
 */
@Composable
internal fun Desk(
  live: PinkieLiveScreen,
  connected: Boolean,
  /** False while something covers this page, so no pictures are fetched for nothing. */
  watching: Boolean,
  padding: PaddingValues,
  onOpen: () -> Unit,
  onTakeOver: () -> Unit,
  onPick: (String) -> Unit,
) {
  Column(
    modifier =
      Modifier
        .fillMaxSize()
        .padding(padding)
        .verticalScroll(rememberScrollState())
        .padding(horizontal = 16.dp, vertical = 8.dp),
    verticalArrangement = Arrangement.spacedBy(32.dp),
  ) {
    ComputerCard(live = live, connected = connected, watching = watching, onOpen = onOpen, onTakeOver = onTakeOver)
    GlassGroup {
      suggestions.forEachIndexed { index, text ->
        if (index > 0) GroupLine()
        val source = remember { MutableInteractionSource() }
        val pressed by source.collectIsPressedAsState()
        // The arrow leans the way the words are about to go.
        val lean by animateDpAsState(if (pressed) 5.dp else 0.dp, spring(dampingRatio = 0.4f, stiffness = 500f), label = "lean")
        Row(
          modifier =
            Modifier
              .fillMaxWidth()
              .clickable(interactionSource = source, indication = LocalIndication.current) { onPick(text) }
              .padding(horizontal = 20.dp, vertical = 17.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Text(text, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
          Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = null, tint = LocalGlass.current.inkSoft, modifier = Modifier.offset(x = lean).size(18.dp))
        }
      }
    }
  }
}

/** A computer's picture always sits on black, day or night. */
private val SCREEN = Color(0xFF17141A)

@Composable
private fun ComputerCard(
  live: PinkieLiveScreen,
  connected: Boolean,
  watching: Boolean,
  onOpen: () -> Unit,
  onTakeOver: () -> Unit,
) {
  val state by live.state.collectAsState()
  val frame by live.frame.collectAsState()
  val open = connected && state.available
  val picture = rememberScreen(frame)
  val shape = RoundedCornerShape(30.dp)
  val colors = LocalGlass.current
  LaunchedEffect(open, watching) {
    if (open && watching) live.followScreen(PinkieViewSize.SMALL, gapMs = HOME_GAP_MS)
  }
  Column(
    modifier =
      Modifier
        .fillMaxWidth()
        .shadow(12.dp, shape, ambientColor = colors.shadow, spotColor = colors.shadow)
        .clip(shape)
        .background(colors.cell)
        .border(1.dp, colors.hairline, shape),
  ) {
    Box(
      modifier =
        Modifier
          .fillMaxWidth()
          .padding(start = 6.dp, end = 6.dp, top = 6.dp)
          .clip(RoundedCornerShape(24.dp))
          .background(SCREEN)
          // A fixed shape: the first picture must not move the button under it.
          .aspectRatio(1.6f)
          .clickable(enabled = open, onClickLabel = "放大画面", onClick = onOpen),
      contentAlignment = Alignment.Center,
    ) {
      when {
        open && picture != null -> Image(bitmap = picture, contentDescription = "电脑画面", contentScale = ContentScale.Fit, modifier = Modifier.fillMaxSize())
        connected && state.rev > 0 && !state.available -> Text("这台电脑没有开放画面。", style = MaterialTheme.typography.bodyMedium, color = Color.White.copy(alpha = 0.7f))
        // Nothing to show yet: Pinkie's pointer waits.
        else -> SoftCanvas(Modifier.size(width = 40.dp, height = 58.dp)) { pointerMark() }
      }
      // While she works on the computer the pointer is in its picture.
      if (open && state.working != null) Mascot(Mood.Pointer, 40.dp, Modifier.align(Alignment.BottomEnd).padding(12.dp))
    }
    Row(
      modifier = Modifier.fillMaxWidth().padding(start = 18.dp, end = 12.dp, top = 10.dp, bottom = 10.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(7.dp),
    ) {
      StatusDot(connected)
      Text(
        when {
          !connected -> "正在连接电脑"
          state.working != null || state.control != null -> liveLabel(state)
          else -> "电脑在线"
        },
        style = MaterialTheme.typography.labelLarge,
        color = colors.ink,
        modifier = Modifier.weight(1f),
      )
      val source = remember { MutableInteractionSource() }
      val take = rememberPoke(onTakeOver)
      Text(
        "接管",
        style = MaterialTheme.typography.titleSmall,
        fontWeight = FontWeight.Bold,
        color = colors.onPrimary,
        modifier =
          Modifier
            .alpha(if (open) 1f else 0.35f)
            .then(take.modifier)
            .jelly(source, down = 0.9f)
            .clip(CircleShape)
            .background(colors.primary)
            .clickable(interactionSource = source, indication = LocalIndication.current, enabled = open, onClick = take.click)
            .padding(horizontal = 20.dp, vertical = 9.dp),
      )
    }
  }
}

/** The picture of a frame; the previous one stays on screen while the next one decodes. */
@Composable
private fun rememberScreen(frame: PinkieFrame?): ImageBitmap? {
  val picture by produceState<ImageBitmap?>(null, frame?.id) {
    val shown = frame ?: return@produceState
    withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(shown.jpeg, 0, shown.jpeg.size)?.asImageBitmap() }?.let { value = it }
  }
  return picture
}
