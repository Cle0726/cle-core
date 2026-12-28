package ai.openclaw.app

import ai.openclaw.app.pinkie.ui.PinkieApp
import ai.openclaw.app.pinkie.ui.PinkieTheme
import ai.openclaw.app.pinkie.ui.UpdateHost
import ai.openclaw.app.ui.AndroidScreenshotModeScreen
import android.content.Intent
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.colorResource
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Main Android activity that owns Compose UI attachment and runtime UI wiring.
 */
class MainActivity : ComponentActivity() {
  private val viewModel: MainViewModel by viewModels()
  private lateinit var permissionRequester: PermissionRequester
  private var initializedViewModel: MainViewModel? = null
  private var didAttachRuntimeUi = false
  private var didStartNodeService = false
  private var didStartViewModelCollectors = false
  private var foreground = false
  private var pendingIntent: Intent? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    pendingIntent = intent
    if (savedInstanceState == null) {
      (application as NodeApp).pinkieShare.accept(intent)
      (application as NodeApp).timetable.accept(intent)
    }
    WindowCompat.setDecorFitsSystemWindows(window, false)
    permissionRequester = PermissionRequester(this)
    if (BuildConfig.DEBUG) {
      parseAndroidScreenshotModeIntent(intent)?.let { scene ->
        enterScreenshotMode(scene)
        return
      }
    }

    // Keep one system-owned monogram until the destination has a frame. No second logo or minimum dwell.
    val destination = CompletableDeferred<Unit>()
    splashScreen.setOnExitAnimationListener { splash ->
      lifecycleScope.launch {
        destination.await()
        // Clear the initial before revealing the first headline behind it.
        val initial: android.view.View? = splash.iconView
        initial?.let {
          it
            .animate()
            .alpha(0f)
            .translationY(-0.04f * it.height)
            .setDuration(110L)
            .start()
        }
        splash
          .animate()
          .alpha(0f)
          .setStartDelay(if (initial == null) 0L else 105L)
          .setDuration(175L)
          .withEndAction { splash.remove() }
          .start()
      }
    }
    setContent {
      var activeViewModel by remember { mutableStateOf<MainViewModel?>(null) }

      LaunchedEffect(Unit) {
        withFrameNanos { }
        withContext(Dispatchers.Default) {
          (application as NodeApp).prefs
        }
        val readyViewModel = viewModel
        activateViewModel(readyViewModel)
        activeViewModel = readyViewModel
        withFrameNanos { destination.complete(Unit) }
      }

      PinkieTheme {
        val currentViewModel = activeViewModel
        if (currentViewModel == null) {
          Box(Modifier.fillMaxSize().background(colorResource(R.color.pinkie_window)))
        } else {
          UpdateHost { PinkieApp(viewModel = currentViewModel) }
        }
      }
    }
  }

  private fun enterScreenshotMode(scene: AndroidScreenshotScene) {
    hideScreenshotModeStatusBar()
    setContent {
      AndroidScreenshotModeScreen(scene = scene)
    }
  }

  private fun hideScreenshotModeStatusBar() {
    WindowCompat
      .getInsetsController(window, window.decorView)
      .apply {
        systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        hide(WindowInsetsCompat.Type.statusBars())
      }
  }

  override fun onStart() {
    super.onStart()
    foreground = true
    initializedViewModel?.setForeground(true)
  }

  override fun onStop() {
    foreground = false
    initializedViewModel?.setForeground(false)
    super.onStop()
  }

  override fun onNewIntent(intent: android.content.Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    pendingIntent = intent
    (application as NodeApp).pinkieShare.accept(intent)
    (application as NodeApp).timetable.accept(intent)
    initializedViewModel?.let { handleAssistantIntent(viewModel = it, intent = intent) }
  }

  /**
   * Wires MainViewModel only after Activity first draw and background prefs warm-up.
   */
  private fun activateViewModel(readyViewModel: MainViewModel) {
    if (initializedViewModel != null) return
    initializedViewModel = readyViewModel
    readyViewModel.setForeground(foreground)
    startViewModelCollectors(readyViewModel)
    pendingIntent?.let { initialIntent ->
      handleAssistantIntent(viewModel = readyViewModel, intent = initialIntent)
      pendingIntent = null
    }
  }

  /**
   * Starts lifecycle collectors after ViewModel construction so they cannot force early startup.
   */
  private fun startViewModelCollectors(readyViewModel: MainViewModel) {
    if (didStartViewModelCollectors) return
    didStartViewModelCollectors = true

    lifecycleScope.launch(Dispatchers.IO) { (application as NodeApp).resumeTimetable() }
    lifecycleScope.launch {
      repeatOnLifecycle(Lifecycle.State.STARTED) {
        readyViewModel.preventSleep.collect { enabled ->
          if (enabled) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
          } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
          }
        }
      }
    }

    lifecycleScope.launch {
      repeatOnLifecycle(Lifecycle.State.STARTED) {
        readyViewModel.runtimeInitialized.collect { ready ->
          if (!ready || didAttachRuntimeUi) return@collect
          // Runtime UI helpers need an Activity owner, so attach once after NodeRuntime is ready.
          readyViewModel.attachRuntimeUi(owner = this@MainActivity, permissionRequester = permissionRequester)
          didAttachRuntimeUi = true
          if (!didStartNodeService) {
            NodeForegroundService.start(this@MainActivity)
            didStartNodeService = true
          }
        }
      }
    }
  }

  /**
   * Routes assistant/app-action intents into ViewModel state without recreating the activity.
   */
  private fun handleAssistantIntent(
    viewModel: MainViewModel,
    intent: Intent?,
  ) {
    parseHomeDestinationIntent(intent)?.let { destination ->
      viewModel.requestHomeDestination(destination)
      return
    }
    val request = parseAssistantLaunchIntent(intent) ?: return
    viewModel.handleAssistantLaunch(request)
  }
}
