package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.PinkieDevice
import ai.openclaw.app.pinkie.PinkieException
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

private const val CONNECT_WAIT_MS = 25_000L
private const val LOOK_AGAIN_MS = 4_000L

/** The user's computers. With just one online there is nothing to choose, so it connects by itself. */
@Composable
internal fun ComputersScreen(
  app: NodeApp,
  viewModel: MainViewModel,
  onBack: (() -> Unit)?,
  onConnected: () -> Unit,
) {
  var computers by remember { mutableStateOf<List<PinkieDevice>?>(null) }
  var unreachable by remember { mutableStateOf(false) }
  // Only the first arrival after signing in connects unasked; coming back here is for choosing.
  var automatic by rememberSaveable { mutableStateOf(onBack == null) }
  val action = rememberAction()
  val active by viewModel.activeGatewayStableId.collectAsState()
  val connection by viewModel.gatewayConnectionDisplay.collectAsState()
  val behind = rememberHazeState()

  fun connect(computer: PinkieDevice) =
    action.run {
      app.pinkie.connect(computer)
      if (!app.connects()) {
        app.pinkie.connect(computer, again = true)
        if (!app.connects()) throw PinkieException("没有连上，请确认电脑开着，Pinkie 正在运行。")
      }
      onConnected()
    }

  LaunchedEffect(Unit) {
    while (true) {
      // A computer that signs in while this page is open shows up by itself.
      var read = false
      quietly {
        computers = app.pinkie.computers()
        read = true
      }
      unreachable = !read
      val online = computers.orEmpty().filter { it.online == true }
      if (automatic && online.isNotEmpty()) {
        automatic = false
        online.singleOrNull()?.let { connect(it) }
      }
      delay(LOOK_AGAIN_MS)
    }
  }

  Backdrop(modifier = Modifier.hazeSource(behind))
  Column(modifier = Modifier.fillMaxSize().safeDrawingPadding().padding(horizontal = 16.dp)) {
    Column(
      modifier = Modifier.weight(1f).verticalScroll(rememberScrollState()),
      verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
      if (onBack == null) {
        Box(Modifier.fillMaxWidth().height(64.dp), contentAlignment = Alignment.Center) {
          Box(Modifier.launchLetter()) { RibbonTitle("connecting", working = true) }
        }
      }
      Row(modifier = Modifier.fillMaxWidth().height(64.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        if (onBack != null) RoundButton(PocketGlyph.KeyboardArrowLeft, "返回", behind, onClick = onBack)
        Text("我的电脑", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
      }
      Column(modifier = Modifier.fillMaxWidth().glass(behind, Radii.card).padding(vertical = 4.dp)) {
        computers?.forEachIndexed { index, computer ->
          if (index > 0) GroupLine()
          val current = active?.endsWith(computer.id) == true && connection.isConnected
          ComputerRow(computer = computer, label = if (current) "已连接" else "连接", enabled = !action.busy) { if (current) onConnected() else connect(computer) }
        }
        if (computers?.isEmpty() == true) {
          Text("在电脑的 Pinkie 里登录同一个账号", color = LocalGlass.current.inkSoft, modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp))
        }
        if (computers == null || action.busy) {
          // Say so when the list cannot be read, instead of looking busy forever.
          val waiting = if (computers == null && unreachable) "读不到电脑列表，请检查网络，正在重试…" else "正在连接电脑…"
          Text(waiting, color = LocalGlass.current.inkSoft, modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp))
        }
      }
      Problem(action.problem, modifier = Modifier.fillMaxWidth())
    }
    // At the bottom of the screen, where computers arriving in the list cannot push it.
    if (onBack == null) {
      SignOutRow(action, onSignOut = { action.run { app.pinkie.signOut() } }) { ask ->
        TextButton(onClick = ask, modifier = Modifier.align(Alignment.CenterHorizontally)) { Text("退出登录") }
      }
    }
  }
}

private suspend fun NodeApp.connects(): Boolean {
  val display = ensureRuntime().gatewayConnectionDisplay
  return withTimeoutOrNull(CONNECT_WAIT_MS) { display.first { it.isConnected } } != null
}

@Composable
private fun ComputerRow(
  computer: PinkieDevice,
  label: String,
  enabled: Boolean,
  onClick: () -> Unit,
) {
  val online = computer.online == true
  Row(
    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    StatusDot(online)
    Column(modifier = Modifier.weight(1f)) {
      Text(computer.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
      Text(if (online) "在线" else "离线", style = MaterialTheme.typography.bodySmall, color = LocalGlass.current.inkSoft)
    }
    TextButton(onClick = onClick, enabled = enabled && online) { Text(label, fontWeight = FontWeight.SemiBold) }
  }
}
