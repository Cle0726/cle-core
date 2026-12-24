package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.BuildConfig
import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.R
import ai.openclaw.app.gateway.GatewayRegistryEntryKind
import ai.openclaw.app.pinkie.PinkieException
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Sign in, pick a computer, then talk to Pinkie on it. */
@Composable
fun PinkieApp(viewModel: MainViewModel) {
  val app = LocalContext.current.applicationContext as NodeApp
  val session by app.pinkie.session.collectAsState()
  val gateways by viewModel.pairedGateways.collectAsState()
  val hasComputer = gateways.any { it.kind == GatewayRegistryEntryKind.LINKED && it.lastConnectedAtMs > 0 }
  var showComputers by rememberSaveable { mutableStateOf(false) }
  val shared by app.pinkieShare.pending.collectAsState()
  LaunchedEffect(shared) {
    if (shared != null && hasComputer) showComputers = false
  }

  // Alarms are gone after the app was force-stopped; opening it brings them back.
  LaunchedEffect(Unit) { withContext(Dispatchers.IO) { app.classReminders.run() } }

  Backdrop {
    if (session == null) {
      SignInScreen(app)
      return@Backdrop
    }
    // The connection runtime starts with the first signed-in screen and on every later launch.
    LaunchedEffect(Unit) { viewModel.setOnboardingCompleted(true) }
    val timetable by app.timetable.shown.collectAsState()
    if (timetable) {
      TimetableScreen(app = app, onClose = { app.timetable.shown.value = false })
      return@Backdrop
    }
    if (showComputers || !hasComputer) {
      BackHandler(enabled = hasComputer) { showComputers = false }
      ComputersScreen(app = app, viewModel = viewModel, onBack = { showComputers = false }.takeIf { hasComputer }, onConnected = { showComputers = false })
    } else {
      HomeScreen(app = app, viewModel = viewModel, onComputers = { showComputers = true })
    }
  }
}

/** One action at a time, with its failure in words the user can act on. */
internal class Action(
  private val scope: CoroutineScope,
) {
  var busy by mutableStateOf(false)
    private set
  var problem by mutableStateOf<String?>(null)
    private set

  fun run(block: suspend () -> Unit) {
    if (busy) return
    busy = true
    problem = null
    scope.launch {
      try {
        block()
      } catch (err: PinkieException) {
        problem = err.message
      } catch (_: IllegalStateException) {
        // The connection dropped between the tap and the request.
        problem = "电脑没有连上，请稍后再试。"
      } finally {
        busy = false
      }
    }
  }
}

@Composable
internal fun rememberAction(): Action {
  val scope = rememberCoroutineScope()
  return remember(scope) { Action(scope) }
}

@Composable
private fun SignInScreen(app: NodeApp) {
  var name by rememberSaveable { mutableStateOf("") }
  var password by remember { mutableStateOf("") }
  val action = rememberAction()
  val submit = { action.run { app.pinkie.signIn(name, password, Build.MODEL, BuildConfig.VERSION_NAME) } }
  Column(
    modifier =
      Modifier
        .fillMaxSize()
        .safeDrawingPadding()
        .imePadding()
        .verticalScroll(rememberScrollState())
        .padding(horizontal = 28.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.spacedBy(14.dp),
  ) {
    Spacer(Modifier.height(96.dp))
    Image(painter = painterResource(R.drawable.pinkie_avatar), contentDescription = null, modifier = Modifier.size(96.dp).clip(Radii.card))
    Text("碧琪", style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.SemiBold)
    Spacer(Modifier.height(20.dp))
    GlassField(value = name, onValueChange = { name = it }, label = "账号", keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next))
    GlassField(
      value = password,
      onValueChange = { password = it },
      label = "密码",
      visualTransformation = PasswordVisualTransformation(),
      keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
      keyboardActions = KeyboardActions(onDone = { submit() }),
    )
    Problem(action.problem)
    MainPill(text = if (action.busy) "登录中…" else "登录", enabled = !action.busy, modifier = Modifier.fillMaxWidth(), onClick = submit)
  }
}
