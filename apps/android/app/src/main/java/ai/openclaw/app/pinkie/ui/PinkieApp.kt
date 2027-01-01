package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.gateway.GatewayRegistryEntryKind
import ai.openclaw.app.pinkie.PinkieException
import android.util.Log
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private enum class AppPage { TIMETABLE, COMPUTERS }

/** Sign in, use Pinkie directly on this phone, and optionally connect to a computer. */
@Composable
fun PinkieApp(viewModel: MainViewModel) {
  val app = LocalContext.current.applicationContext as NodeApp
  val session by app.pinkie.session.collectAsState()
  val prefs = remember { app.getSharedPreferences("pinkie.look", android.content.Context.MODE_PRIVATE) }
  var first by rememberSaveable { mutableStateOf(session == null && !prefs.getBoolean("letter.read", false)) }
  val gateways by viewModel.pairedGateways.collectAsState()
  val hasComputer = gateways.any { it.kind == GatewayRegistryEntryKind.LINKED && it.lastConnectedAtMs > 0 }
  var showComputers by rememberSaveable { mutableStateOf(false) }
  val shared by app.pinkieShare.pending.collectAsState()
  LaunchedEffect(shared) {
    if (shared != null) showComputers = false
  }

  // Alarms are gone after the app was force-stopped; opening it brings them back.
  LaunchedEffect(Unit) { withContext(Dispatchers.IO) { runCatching { app.classReminders.run() } } }

  val taps = remember { Taps() }
  val letter = remember { LetterFlight() }
  CompositionLocalProvider(LocalTaps provides taps, LocalLetter provides letter, LocalHapticFeedback provides rememberPinkieHaptics()) {
    Box(Modifier.fillMaxSize()) {
      Backdrop {
        if (session == null) {
          // Nothing typed under one account is left for the next.
          LaunchedEffect(Unit) {
            app.roomDrafts.clear()
            app.selectPhone(null)
            runCatching { app.todoReminders.schedule() }
            app.pinkieShare.pending.value
              ?.let(app.pinkieShare::consume)
            app.directChat.clear()
            app.pinkiePlan.clear()
            app.pinkieCards.invalidateTrust()
            app.pinkieMemory.invalidate()
            showComputers = false
          }
          if (first) {
            FirstLetter(returning = false) {
              prefs.edit().putBoolean("letter.read", true).apply()
              first = false
            }
          } else {
            SignInScreen(app)
          }
        } else {
          val activeSession = session
          // If exactly one computer is already online after sign-in, pair with it quietly without blocking phone use.
          LaunchedEffect(activeSession?.deviceId, hasComputer) {
            if (hasComputer) return@LaunchedEffect
            runCatching {
              val online = app.pinkie.computers().filter { it.online == true }
              online.singleOrNull()?.let { app.pinkie.connect(it) }
            }
          }
          // The connection runtime starts with the first signed-in screen and on every later launch.
          LaunchedEffect(Unit) { viewModel.setOnboardingCompleted(true) }
          val connection by viewModel.gatewayConnectionDisplay.collectAsState()
          val table by app.timetable.state.collectAsState()
          val host by viewModel.activeGatewayStableId.collectAsState()
          val main by viewModel.mainSessionKey.collectAsState()
          val local = remember(activeSession?.username, host, connection.isConnected) { app.selectPhone(host?.takeIf { connection.isConnected }) }
          LaunchedEffect(local, connection.isConnected, host) {
            withContext(Dispatchers.IO) {
              runCatching { app.todoReminders.run() }
              runCatching { local.briefing.schedule() }
              val computer = host ?: return@withContext
              if (!connection.isConnected) return@withContext
              val runtime = app.ensureRuntime()
              val request: suspend (String, String, Long) -> String = { method, params, timeout ->
                fun current() = app.phoneData === local && runtime.activeGatewayStableId.value == computer && app.pinkie.session.value == activeSession && runtime.gatewayConnectionDisplay.value.isConnected
                check(current())
                runtime.operatorRequest(method, params, timeout).also { check(current()) }
              }
              while (true) {
                runCatching { local.briefing.sync(computer, request) }
                runCatching { local.todos.sync(computer, request) }
                runCatching { local.memories.sync(request) }
                runCatching { app.pinkieCards.syncTimetable(app.timetable.state.value) }
                delay(30_000)
              }
            }
          }
          var opened by remember { mutableStateOf<String?>(null) }
          LaunchedEffect(host, main, connection.isConnected) {
            if (connection.isConnected && main.startsWith("agent:") && host != null && opened != host) {
              viewModel.loadChat(phoneMain(main))
              opened = host
            }
          }
          LaunchedEffect(host, connection.isConnected) {
            app.pinkieMemory.invalidateComputer()
            app.pinkiePlan.clear()
            if (connection.isConnected) {
              app.pinkieMemory.checkRouting()
            } else {
              app.pinkieCards.invalidateTrust()
              app.pinkieCards.resetTimetableSync()
            }
          }
          LaunchedEffect(connection.isConnected, table) {
            if (!connection.isConnected) return@LaunchedEffect
            runCatching { app.pinkieCards.syncTimetable(table) }
          }
          val timetable by app.timetable.shown.collectAsState()
          val page =
            when {
              timetable -> AppPage.TIMETABLE
              showComputers -> AppPage.COMPUTERS
              else -> null
            }
          PageStack(
            page = page,
            onBack = {
              if (timetable) app.timetable.shown.value = false else showComputers = false
            },
            under = { HomeScreen(app = app, viewModel = viewModel, hasComputer = hasComputer, onComputers = { showComputers = true }) },
          ) { shown ->
            Backdrop {
              when (shown) {
                AppPage.TIMETABLE -> TimetableScreen(app = app, onClose = { app.timetable.shown.value = false })
                AppPage.COMPUTERS ->
                  ComputersScreen(app = app, viewModel = viewModel, onBack = { showComputers = false }, onConnected = { showComputers = false })
              }
            }
          }
        }
      }
      TapLayer(taps)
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

  /** A problem belongs to the step it happened on. */
  fun clear() {
    problem = null
  }

  fun run(block: suspend () -> Unit) {
    if (busy) return
    busy = true
    problem = null
    scope.launch {
      try {
        block()
      } catch (err: CancellationException) {
        throw err
      } catch (err: PinkieException) {
        problem = err.message
      } catch (_: IllegalStateException) {
        // The connection dropped between the tap and the request.
        problem = "电脑没有连上，请稍后再试。"
      } catch (err: Exception) {
        runCatching { Log.w("PinkieApp", "action failed: ${err.javaClass.simpleName}: ${err.message}") }
        problem = "操作没有完成，请稍后再试。"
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
