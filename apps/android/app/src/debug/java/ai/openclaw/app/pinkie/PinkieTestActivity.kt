package ai.openclaw.app.pinkie

import ai.openclaw.app.BuildConfig
import ai.openclaw.app.NodeApp
import android.graphics.BitmapFactory
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** Exercises the framework end to end before the real screens exist. Not part of release builds. */
class PinkieTestActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val app = application as NodeApp
    app.ensureRuntime().setForeground(true)
    setContent { MaterialTheme { TestPage(app) } }
  }
}

@Composable
private fun TestPage(app: NodeApp) {
  val scope = rememberCoroutineScope()
  val session by app.pinkie.session.collectAsState()
  val connection by app.ensureRuntime().gatewayConnectionDisplay.collectAsState()
  var note by remember { mutableStateOf("") }

  fun run(block: suspend () -> Unit) {
    scope.launch {
      note = "…"
      note =
        try {
          block()
          "好了"
        } catch (err: CancellationException) {
          throw err
        } catch (err: PinkieException) {
          err.message.orEmpty()
        }
    }
  }
  Column(
    modifier =
      Modifier
        .safeDrawingPadding()
        .padding(16.dp)
        .verticalScroll(rememberScrollState()),
    verticalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    Text(note, Modifier.testTag("note"))
    if (session == null) {
      SignIn { name, password -> run { app.pinkie.signIn(name, password, Build.MODEL, BuildConfig.VERSION_NAME) } }
    } else {
      Text("已登录 ${session?.username} · ${connection.statusText}")
      Computers(app, ::run)
      if (connection.isConnected) LiveView(app.liveScreen, ::run)
      Button(onClick = { run { app.pinkie.signOut() } }) { Text("退出登录") }
    }
  }
}

@Composable
private fun SignIn(submit: (String, String) -> Unit) {
  var name by remember { mutableStateOf("") }
  var password by remember { mutableStateOf("") }
  OutlinedTextField(name, { name = it }, label = { Text("账号") }, singleLine = true)
  OutlinedTextField(password, { password = it }, label = { Text("密码") }, singleLine = true, visualTransformation = PasswordVisualTransformation())
  Button(onClick = { submit(name, password) }) { Text("登录") }
}

@Composable
private fun Computers(
  app: NodeApp,
  run: (suspend () -> Unit) -> Unit,
) {
  var computers by remember { mutableStateOf(emptyList<PinkieDevice>()) }
  var code by remember { mutableStateOf("") }
  Button(onClick = { run { computers = app.pinkie.computers() } }) { Text("刷新电脑") }
  computers.forEach { computer ->
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      Text("${computer.name} ${if (computer.online == true) "在线" else "离线"}")
      Button(onClick = { run { app.pinkie.connect(computer) } }) { Text("连接") }
    }
  }
  OutlinedTextField(code, { code = it }, label = { Text("配对码") }, singleLine = true)
  Button(onClick = { run { app.pinkie.pair(code) } }) { Text("配对") }
}

@Composable
private fun LiveView(
  live: PinkieLiveScreen,
  run: (suspend () -> Unit) -> Unit,
) {
  val state by live.state.collectAsState()
  val frame by live.frame.collectAsState()
  val problem by live.problem.collectAsState()
  var full by remember { mutableStateOf(false) }
  var text by remember { mutableStateOf("") }
  val mine = state.control?.mine == true
  LaunchedEffect(live) { live.followState() }
  LaunchedEffect(live, full) { live.followScreen(if (full) PinkieViewSize.FULL else PinkieViewSize.SMALL) }
  Text(problem ?: if (state.working != null) "碧琪正在操作电脑" else "电脑空闲")
  frame?.let { shown ->
    val bitmap = remember(shown.id) { BitmapFactory.decodeByteArray(shown.jpeg, 0, shown.jpeg.size)?.asImageBitmap() }
    if (bitmap != null) {
      Image(
        bitmap = bitmap,
        contentDescription = "电脑画面",
        modifier =
          Modifier
            .fillMaxWidth()
            .aspectRatio(shown.width.toFloat() / shown.height)
            .background(Color.Black)
            .pointerInput(shown.width, shown.height, mine) {
              if (!mine) return@pointerInput
              val mapper = ScreenMapper(size.width.toFloat(), size.height.toFloat(), shown.width, shown.height)
              detectTapGestures(
                onTap = { at -> mapper.toScreen(at.x, at.y)?.let { run { live.send(PinkieInput.click(it)) } } },
                onLongPress = { at -> mapper.toScreen(at.x, at.y)?.let { run { live.send(PinkieInput.click(it, PinkieInput.Button.RIGHT)) } } },
              )
            },
      )
    }
  }
  Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    Button(onClick = { run { if (mine) live.handBack() else live.takeOver() } }) { Text(if (mine) "交还" else "接管") }
    Button(onClick = { full = !full }) { Text(if (full) "小窗口" else "大画面") }
  }
  if (mine) {
    OutlinedTextField(text, { text = it }, label = { Text("打字") })
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      Button(onClick = { run { live.send(PinkieInput.text(text)) } }) { Text("发送") }
      Button(onClick = { run { live.send(PinkieInput.keys("enter")) } }) { Text("回车") }
    }
  }
}
