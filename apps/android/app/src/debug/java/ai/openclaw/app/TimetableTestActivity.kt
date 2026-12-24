package ai.openclaw.app

import ai.openclaw.app.pinkie.ui.PinkieTheme
import ai.openclaw.app.pinkie.ui.TimetableScreen
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.core.view.WindowCompat

/** The timetable on its own, without signing in first. */
class TimetableTestActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    WindowCompat.setDecorFitsSystemWindows(window, false)
    val app = application as NodeApp
    setContent { PinkieTheme { TimetableScreen(app = app, onClose = ::finish) } }
  }
}
