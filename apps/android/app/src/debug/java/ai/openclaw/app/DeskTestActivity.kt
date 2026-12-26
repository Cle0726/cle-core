package ai.openclaw.app

import ai.openclaw.app.pinkie.DesktopProfile
import ai.openclaw.app.pinkie.PinkieLiveScreen
import ai.openclaw.app.pinkie.PocketWorkClient
import ai.openclaw.app.pinkie.ui.LiveFullScreen
import ai.openclaw.app.pinkie.ui.PinkieTheme
import ai.openclaw.app.pinkie.ui.PocketDeskContent
import ai.openclaw.app.pinkie.ui.UsageCell
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import java.net.InetSocketAddress
import java.net.Socket

/** Emulator-only E2E entry, like TimetableTestActivity. No account, pairing or app gateway.
 * A private test process on the host exposes only the fixture RPCs via adb reverse tcp:35836.
 * One UTF-8 line each for the ephemeral run id, method and params; one JSON line back.
 */
class DeskTestActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val id = intent.getStringExtra("run").orEmpty()
    if (!id.matches(Regex("[0-9a-f]{32}")) ||
      android.os.Build.MODEL
        .let { !it.contains("sdk", true) && !it.contains("Emulator") }
    ) {
      finish()
      return
    }
    val rpc: suspend (String, String, Long) -> String = { method, params, timeout ->
      withContext(Dispatchers.IO) {
        Socket().use { socket ->
          socket.connect(InetSocketAddress("127.0.0.1", 35836), 3000)
          socket.soTimeout = timeout.toInt()
          socket.getOutputStream().write("$id\n$method\n$params\n".toByteArray())
          checkNotNull(socket.getInputStream().bufferedReader().readLine())
        }
      }
    }
    val watch = intent.getBooleanExtra("watch", false)
    val showUsage = intent.getBooleanExtra("usage", false)
    val json = Json { ignoreUnknownKeys = true }
    val desk = PocketWorkClient(rpc)
    val screen = PinkieLiveScreen(rpc)
    setContent {
      PinkieTheme {
        var full by remember { mutableStateOf(watch) }
        var take by remember { mutableStateOf(!watch) }
        var profile by remember { mutableStateOf<DesktopProfile?>(null) }
        val state by screen.state.collectAsState()
        LaunchedEffect(screen) { screen.followState() }
        LaunchedEffect(showUsage) {
          if (showUsage) {
            profile = runCatching { json.decodeFromString<DesktopProfile>(rpc("pinkie.official.profile", "{}", 10_000L)) }.getOrNull()
          }
        }
        if (full) {
          BackHandler { full = false }
          LiveFullScreen(take, screen) { full = false }
        } else if (showUsage) {
          Surface(Modifier.fillMaxSize()) {
            Column(Modifier.safeDrawingPadding().padding(16.dp)) {
              Text("用量统计  ·  隔离联测", Modifier.padding(bottom = 14.dp))
              val usage = profile?.latestUsage
              if (usage != null) {
                UsageCell(usage)
              } else {
                Text("正在读取电脑统计…")
              }
            }
          }
        } else {
          Surface(Modifier.fillMaxSize()) {
            Column(Modifier.safeDrawingPadding().padding(16.dp)) {
              Text("工作台  ·  隔离联测", Modifier.padding(bottom = 14.dp))
              PocketDeskContent(
                desk,
                screen,
                "agent:main:pinkie-phone",
                0,
                state.available,
                true,
                state.working != null,
                "执行中",
                0,
                {},
                {
                  take = true
                  full = true
                },
              ) { Text("联测不读取聊天记录") }
            }
          }
        }
      }
    }
  }
}
