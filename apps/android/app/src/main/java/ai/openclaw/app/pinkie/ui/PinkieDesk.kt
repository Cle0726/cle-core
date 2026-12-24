package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.pinkie.PinkieFrame
import ai.openclaw.app.pinkie.PinkieLiveScreen
import ai.openclaw.app.pinkie.PinkieViewSize
import android.graphics.BitmapFactory
import android.text.format.DateUtils
import androidx.compose.foundation.Image
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.text.style.TextOverflow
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
  viewModel: MainViewModel,
  onSessions: () -> Unit,
  live: PinkieLiveScreen,
  connected: Boolean,
  /** False while something covers this page, so no pictures are fetched for nothing. */
  watching: Boolean,
  padding: PaddingValues,
  onOpen: () -> Unit,
  onTakeOver: () -> Unit,
  onPick: (String) -> Unit,
) {
  val colors = LocalGlass.current
  BoxWithConstraints(modifier = Modifier.fillMaxSize().padding(padding)) {
    val room = maxHeight
    Column(
      modifier =
        Modifier
          .fillMaxSize()
          .verticalScroll(rememberScrollState())
          .heightIn(min = room),
      // The suggestions rest just above the composer; everything else starts at the top.
      verticalArrangement = Arrangement.SpaceBetween,
    ) {
      Column(modifier = Modifier.padding(horizontal = 16.dp)) {
        val mark = remember { MutableInteractionSource() }
        Box(
          Modifier
            .jelly(mark)
            .clip(CircleShape)
            .clickable(interactionSource = mark, indication = LocalIndication.current, onClickLabel = "对话列表", onClick = onSessions)
            .padding(vertical = 6.dp),
        ) {
          WordmarkTitle(Modifier.size(width = 108.dp, height = 36.dp))
        }
        Spacer(Modifier.height(12.dp))
        ComputerCard(live = live, connected = connected, watching = watching, onOpen = onOpen, onTakeOver = onTakeOver)
        Recent(viewModel)
      }
      Row(
        modifier =
          Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        suggestions.forEach { text ->
          val source = remember { MutableInteractionSource() }
          Text(
            text,
            style = MaterialTheme.typography.labelLarge,
            modifier =
              Modifier
                .jelly(source)
                .clip(CircleShape)
                .background(colors.cell)
                .clickable(interactionSource = source, indication = LocalIndication.current) { onPick(text) }
                .padding(horizontal = 16.dp, vertical = 10.dp),
          )
        }
      }
    }
  }
}

private const val RECENT_ROWS = 3

/** The latest conversations; nothing at all when there are none. */
@Composable
private fun Recent(viewModel: MainViewModel) {
  val sessions by viewModel.chatSessions.collectAsState()
  val mainKey by viewModel.mainSessionKey.collectAsState()
  val current by viewModel.chatSessionKey.collectAsState()
  // The one on screen is empty, or this page would not be showing.
  val rows = visibleSessions(sessions, mainKey).filter { it.key != current && it.updatedAtMs != null }.sortedByDescending { it.updatedAtMs }.take(RECENT_ROWS)
  if (rows.isEmpty()) return
  val colors = LocalGlass.current
  Text("最近", style = MaterialTheme.typography.labelLarge, color = colors.inkSoft, modifier = Modifier.padding(start = 4.dp, top = 22.dp, bottom = 8.dp))
  GlassGroup {
    rows.forEachIndexed { index, row ->
      if (index > 0) GroupLine()
      Row(
        modifier =
          Modifier
            .fillMaxWidth()
            .clickable { viewModel.switchChatSession(row.key) }
            .padding(horizontal = 16.dp, vertical = 15.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
      ) {
        Text(rowTitle(row, mainKey, sessions), style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        Text(
          DateUtils.getRelativeTimeSpanString(row.updatedAtMs ?: 0L, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS).toString(),
          style = MaterialTheme.typography.labelMedium,
          color = colors.inkSoft,
        )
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
  val shape = Radii.card
  val colors = LocalGlass.current
  LaunchedEffect(open, watching) {
    if (open && watching) live.followScreen(PinkieViewSize.SMALL, gapMs = HOME_GAP_MS)
  }
  Box(
    modifier =
      Modifier
        .fillMaxWidth()
        .shadow(14.dp, shape, ambientColor = colors.shadow, spotColor = colors.shadow)
        .clip(shape)
        .background(SCREEN)
        .border(1.dp, colors.hairline, shape),
  ) {
    Box(
      modifier =
        Modifier
          .fillMaxWidth()
          // A fixed shape: the first picture must not move the button on it.
          .aspectRatio(1.5f)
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
      if (open && state.working != null) Mascot(Mood.Pointer, 40.dp, Modifier.align(Alignment.TopEnd).padding(12.dp))
    }
    Row(
      modifier = Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(10.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.SpaceBetween,
    ) {
      Row(
        modifier = Modifier.clip(CircleShape).background(colors.cell.copy(alpha = 0.94f)).padding(horizontal = 13.dp, vertical = 8.dp),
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
        )
      }
      val source = remember { MutableInteractionSource() }
      val take = rememberPoke(onTakeOver)
      Text(
        "接管",
        style = MaterialTheme.typography.titleSmall,
        fontWeight = FontWeight.Bold,
        color = colors.onPrimary,
        modifier =
          Modifier
            .then(take.modifier)
            .jelly(source, down = 0.9f)
            .clip(CircleShape)
            // The light edge keeps the dark button readable on a black desktop.
            .background(if (open) colors.primary else colors.primary.copy(alpha = 0.55f))
            .border(1.5.dp, colors.cell.copy(alpha = 0.9f), CircleShape)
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
