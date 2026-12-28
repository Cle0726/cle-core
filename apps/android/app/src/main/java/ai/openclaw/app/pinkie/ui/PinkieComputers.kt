package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.PinkieDevice
import ai.openclaw.app.pinkie.PinkieException
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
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
  // Only the first arrival after signing in connects unasked; coming back here is for choosing.
  var automatic by rememberSaveable { mutableStateOf(onBack == null) }
  val action = rememberAction()
  val active by viewModel.activeGatewayStableId.collectAsState()
  val connection by viewModel.gatewayConnectionDisplay.collectAsState()
  val live by app.liveScreen.state.collectAsState()
  val frame by app.liveScreen.frame.collectAsState()
  var viewing by remember { mutableStateOf(false) }
  var selected by remember { mutableStateOf<String?>(null) }
  var fetchFailed by remember { mutableStateOf(false) }
  var reload by remember { mutableIntStateOf(0) }

  fun connect(computer: PinkieDevice) =
    action.run {
      selected = computer.id
      app.pinkie.connect(computer)
      if (!app.connects()) {
        app.pinkie.connect(computer, again = true)
        if (!app.connects()) throw PinkieException("没有连上，请确认电脑开着，Pinkie 正在运行。")
      }
      onConnected()
    }

  LaunchedEffect(reload) {
    while (true) {
      // A computer that signs in while this page is open shows up by itself.
      try {
        computers = app.pinkie.computers()
        fetchFailed = false
      } catch (cancel: CancellationException) {
        throw cancel
      } catch (_: Exception) {
        fetchFailed = true
      }
      val online = computers.orEmpty().filter { it.online == true }
      if (automatic && online.isNotEmpty()) {
        automatic = false
        online.singleOrNull()?.let { connect(it) }
      }
      delay(LOOK_AGAIN_MS)
    }
  }

  val colors = LocalGlass.current
  val linked = active?.substringAfter('|')?.takeIf { connection.isConnected }
  val ordered = computerOrder(computers.orEmpty(), linked, selected)
  val first = ordered.firstOrNull()
  val current = first != null && first.id == linked
  val picture = if (current) rememberPicture(frame) else null
  LaunchedEffect(linked) { viewing = false }
  Column(Modifier.fillMaxSize().safeDrawingPadding().padding(horizontal = Space.L)) {
    if (onBack != null) {
      LetterHeader("我的电脑", "Desk", null, onBack)
    } else {
      Box(Modifier.fillMaxWidth().height(64.dp), contentAlignment = Alignment.Center) {
        Box(Modifier.launchLetter()) { RibbonTitle("connecting", working = true) }
      }
      PageTitle("我的电脑", "Desk")
    }
    Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(vertical = Space.M), verticalArrangement = Arrangement.spacedBy(Space.M, if (ordered.size > 1) Alignment.Top else Alignment.CenterVertically)) {
      Column(Modifier.fillMaxWidth().letterPaper().padding(Space.L), verticalArrangement = Arrangement.spacedBy(Space.M)) {
        Monitor(picture)
        when {
          first != null -> {
            val status =
              when {
                current -> "已连接"
                first.online == true -> "在线"
                else -> "离线"
              }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.S)) {
              Text(first.name, Modifier.weight(1f), fontFamily = songti, fontSize = 21.sp, fontWeight = FontWeight.Bold, color = colors.ink)
              Text(status, Modifier.rotate(-7f).border(1.dp, colors.primary, Radii.paper).padding(Space.XS), color = colors.primary, style = MaterialTheme.typography.bodySmall)
            }
            if (current && (live.working != null || live.control != null)) Text(liveLabel(live), color = colors.inkSoft)
            if (selected == first.id) Problem(action.problem)
            StitchLine()
            when {
              current && live.available -> QuietPill("看电脑", Modifier.fillMaxWidth()) { viewing = true }
              current -> QuietPill("返回聊天", Modifier.fillMaxWidth(), onClick = onConnected)
              first.online == true ->
                QuietPill(if (action.problem == null) "连接" else "重试", Modifier.fillMaxWidth(), busy = action.busy) { connect(first) }
            }
          }
          computers != null -> {
            Text("在电脑上做两步", fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 20.sp, color = colors.ink)
            Text("①   打开 Super Pinkie", fontFamily = songti, color = colors.ink)
            StitchLine()
            Text("②   登录同一个账号", fontFamily = songti, color = colors.ink)
          }
          !fetchFailed -> {
            Text("正在找电脑…", fontFamily = songti, color = colors.ink)
            CircularProgressIndicator(Modifier.size(22.dp))
          }
        }
        if (fetchFailed) {
          Problem("没读到电脑列表")
          QuietPill("重新查找", Modifier.fillMaxWidth()) { reload++ }
        }
      }
      for (computer in ordered.drop(1)) {
        val online = computer.online == true
        Column(Modifier.fillMaxWidth().parcelTag().padding(start = 36.dp, end = Space.M)) {
          Row(Modifier.heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(computer.name, Modifier.weight(1f), fontFamily = songti, fontWeight = FontWeight.Bold, color = if (online) colors.ink else colors.inkSoft)
            if (online) {
              TextButton(onClick = { connect(computer) }, enabled = !action.busy) { Text("在线 · 连接 ›") }
            } else {
              Text("离线", color = colors.inkSoft)
            }
          }
          if (selected == computer.id) Problem(action.problem)
        }
      }
    }
    if (onBack != null && !connection.isConnected) {
      QuietPill("先在手机上用", Modifier.align(Alignment.CenterHorizontally).padding(bottom = Space.L), onClick = onBack)
    } else if (onBack == null) {
      TextButton(onClick = { action.run { app.pinkie.signOut() } }, modifier = Modifier.align(Alignment.CenterHorizontally)) { Text("退出登录") }
    }
  }
  if (viewing && current) {
    BackHandler { viewing = false }
    LiveFullScreen(false, app.liveScreen) { viewing = false }
  }
}

internal fun computerOrder(
  devices: List<PinkieDevice>,
  linked: String?,
  selected: String?,
): List<PinkieDevice> =
  devices.sortedBy {
    when {
      it.id == linked -> 0
      it.id == selected -> 1
      it.online == true -> 2
      else -> 3
    }
  }

@Composable
private fun Monitor(picture: ImageBitmap?) {
  val frame = if (isSystemInDarkTheme()) Color(0xFF332738) else Color(0xFF614E4C)
  val stand = lerp(frame, Color.White, 0.24f)
  val glow = Brush.linearGradient(listOf(Color(0xFFF9E6DD), Color(0xFFD6E3F0)))
  Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
    Box(
      Modifier
        .fillMaxWidth()
        .aspectRatio(16f / 9f)
        .background(frame, Radii.tag)
        .padding(6.dp)
        .clip(Radii.paper)
        .background(glow),
    ) {
      if (picture != null) Image(picture, "电脑画面", Modifier.fillMaxSize(), contentScale = ContentScale.Fit)
    }
    Box(Modifier.size(64.dp, 14.dp).background(stand))
    Box(Modifier.size(130.dp, 5.dp).background(stand, CircleShape))
  }
}

private suspend fun NodeApp.connects(): Boolean {
  val display = ensureRuntime().gatewayConnectionDisplay
  return withTimeoutOrNull(CONNECT_WAIT_MS) { display.first { it.isConnected } } != null
}
