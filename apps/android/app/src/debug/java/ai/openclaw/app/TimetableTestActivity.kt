package ai.openclaw.app

import ai.openclaw.app.pinkie.PinkieException
import ai.openclaw.app.pinkie.timetable.TableReading
import ai.openclaw.app.pinkie.ui.PinkieTheme
import ai.openclaw.app.pinkie.ui.TimetableScreen
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.core.view.WindowCompat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection
import java.net.URL

/** The timetable on its own, without signing in first. */
class TimetableTestActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    WindowCompat.setDecorFitsSystemWindows(window, false)
    val app = application as NodeApp
    // There is no account here: the stand-in school answers for the model too.
    intent.getStringExtra("model")?.let(::standIn)
    setContent { PinkieTheme { TimetableScreen(app = app, onClose = ::finish) } }
  }

  private fun standIn(address: String) {
    TableReading.standIn = { _, table ->
      withContext(Dispatchers.IO) {
        val call = URL(address).openConnection() as HttpURLConnection
        try {
          call.doOutput = true
          call.outputStream.use { it.write(table.toByteArray()) }
          if (call.responseCode != 200) throw PinkieException("请求太频繁或本周额度已用完，请稍后再试。")
          call.inputStream.bufferedReader().use { it.readText() }
        } finally {
          call.disconnect()
        }
      }
    }
  }
}
