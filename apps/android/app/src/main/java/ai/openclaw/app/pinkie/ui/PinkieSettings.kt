package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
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
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState

/** A page of its own over the home screen: back at the top, one subject below. */
@Composable
private fun HomeSubpage(
  title: String,
  onBack: () -> Unit,
  content: @Composable ColumnScope.() -> Unit,
) {
  val behind = rememberHazeState()
  Box(
    Modifier
      .fillMaxSize()
      .swipeBack(onBack = onBack)
      // Nothing under the page is reachable through it.
      .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {},
  ) {
    HomePaper(modifier = Modifier.hazeSource(behind))
    Column(modifier = Modifier.fillMaxSize().safeDrawingPadding().padding(horizontal = 16.dp)) {
      Row(modifier = Modifier.fillMaxWidth().height(64.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        RoundButton(PocketGlyph.KeyboardArrowLeft, "返回", behind, onClick = onBack)
        Text(title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold, color = LocalGlass.current.ink)
      }
      Column(modifier = Modifier.weight(1f).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
    }
  }
}

@Composable
internal fun SettingsPage(
  app: NodeApp,
  viewModel: MainViewModel,
  connected: Boolean,
  onMemory: () -> Unit,
  onGuide: () -> Unit,
  onBack: () -> Unit,
) {
  val action = rememberAction()
  val trust by app.pinkieCards.fullTrust.collectAsState()
  val briefing by app.pinkieCards.briefing.collectAsState()
  val active by viewModel.activeGatewayStableId.collectAsState()
  var reading by remember(active, connected) { mutableStateOf(connected) }
  var confirming by remember(active, connected) { mutableStateOf(false) }
  var saving by remember { mutableStateOf("") }
  LaunchedEffect(active, connected) {
    app.pinkieCards.invalidateTrust()
    if (connected) quietly { app.pinkieCards.refreshTrust() }
    reading = false
  }
  LaunchedEffect(Unit) { quietly { app.pinkieCards.refreshBriefing() } }
  HomeSubpage("设置", onBack) {
    val known = trust.takeIf { connected && !reading }
    GlassGroup {
      SwitchRow("完全访问", on = known, enabled = !action.busy, saving = action.busy && saving == "trust") { wanted ->
        if (wanted) {
          confirming = true
        } else {
          saving = "trust"
          action.run { app.pinkieCards.setFullTrust(false) }
        }
      }
      if (confirming) {
        // Said at the moment it matters, not on the page all the time.
        Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
          Text("发送、删除等操作也不再问你。", style = MaterialTheme.typography.bodyMedium, color = LocalGlass.current.ink)
          Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            QuietPill(text = "取消", modifier = Modifier.weight(1f)) { confirming = false }
            MainPill(text = "开启", modifier = Modifier.weight(1f)) {
              confirming = false
              saving = "trust"
              action.run { app.pinkieCards.setFullTrust(true) }
            }
          }
        }
      }
      val state =
        when {
          !connected -> "连接电脑后可设置"
          !reading && known == null && !action.busy -> "读取失败，点此重试"
          else -> null
        }
      if (state != null) {
        Text(
          state,
          color = LocalGlass.current.inkSoft,
          style = MaterialTheme.typography.bodySmall,
          modifier =
            Modifier
              .fillMaxWidth()
              .clickable(enabled = connected) {
                saving = "trust"
                action.run { app.pinkieCards.refreshTrust() }
              }.padding(start = 16.dp, end = 16.dp, bottom = 14.dp),
        )
      }
      GroupLine()
      SwitchRow("每日早晚报", on = briefing, enabled = !action.busy, saving = action.busy && saving == "briefing") { wanted ->
        saving = "briefing"
        action.run { app.pinkieCards.setBriefing(wanted) }
      }
    }
    GlassGroup {
      MenuRow("手机记忆", onClick = onMemory)
      GroupLine()
      MenuRow("使用引导", onClick = onGuide)
    }
    Problem(action.problem)
  }
}

@Composable
internal fun LookPage(onBack: () -> Unit) {
  HomeSubpage("外观", onBack) {
    GlassGroup {
      SkinRow()
      GroupLine()
      PhotoRow()
    }
  }
}
