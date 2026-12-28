package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.PocketWorkClient
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

/** The computer may be slow to answer; the page is shown as it is by then. */
private const val SKELETON_LIMIT_MS = 4_000L

/**
 * Tasks, works and clippings. Until the computer's first answer the page shows the shape of what is
 * coming, and comes into focus when it does.
 */
@Composable
internal fun Workbench(
  app: NodeApp,
  viewModel: MainViewModel,
  session: String,
  connected: Boolean,
  foreground: Boolean,
  pending: Boolean,
  status: String,
  waiting: Int,
  pick: (String) -> Unit,
  onReturn: () -> Unit,
  onTake: () -> Unit,
  replying: Boolean,
) {
  var arrived by remember { mutableStateOf(false) }
  val client =
    remember {
      PocketWorkClient { method, params, timeout ->
        try {
          app.ensureRuntime().operatorRequest(method, params, timeout)
        } finally {
          arrived = true
        }
      }
    }
  LaunchedEffect(Unit) {
    delay(SKELETON_LIMIT_MS)
    arrived = true
  }
  val focus by animateDpAsState(if (arrived) 0.dp else 6.dp, label = "focus")
  Box {
    Column(if (focus > 0.dp) Modifier.blur(focus) else Modifier) {
      PocketDeskContent(client, app.liveScreen, session, 0, connected, foreground, pending, status, waiting, onReturn, onTake, replying) {
        val playbooks by app.pinkieMemory.playbooks.collectAsState()
        val messages by viewModel.chatMessages.collectAsState()
        LaunchedEffect(connected) {
          if (connected) quietly { app.pinkieMemory.refreshPlaybooks() }
        }
        ClippingDesk(messages, playbooks.filter { it.kind == "saved" }, pick)
      }
    }
    AnimatedVisibility(visible = !arrived, enter = EnterTransition.None, exit = fadeOut(Motion.fade())) { PageSkeleton() }
  }
}

/** Grey bars where the rows will be. */
@Composable
internal fun PageSkeleton() {
  val colors = LocalGlass.current
  Column(Modifier.fillMaxWidth().background(colors.glassFallback, Radii.cell).padding(16.dp), verticalArrangement = Arrangement.spacedBy(22.dp)) {
    for (width in listOf(0.72f, 0.56f, 0.64f, 0.48f)) {
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.size(28.dp).background(colors.fill, CircleShape))
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
          Box(Modifier.fillMaxWidth(width).height(10.dp).background(colors.fill, CircleShape))
          Box(Modifier.fillMaxWidth(width * 0.6f).height(8.dp).background(colors.fill, CircleShape))
        }
      }
    }
  }
}

/** What the workbench says without a computer: the one thing that helps. */
@Composable
internal fun NoComputer(onConnect: () -> Unit) {
  Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
    Text("电脑未连接", style = MaterialTheme.typography.bodyMedium, color = LocalGlass.current.inkSoft)
    MainPill(text = "连接电脑", modifier = Modifier.fillMaxWidth(), onClick = onConnect)
  }
}
