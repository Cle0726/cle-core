package ai.openclaw.app.pinkie.timetable

import android.content.Intent
import android.util.AtomicFile
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import java.io.File
import java.io.IOException

/** The timetable on this phone. It needs neither the network nor the computer. */
class TimetableStore(
  file: File,
  private val onChange: () -> Unit,
) {
  private val file = AtomicFile(file)
  private val json =
    Json {
      ignoreUnknownKeys = true
      coerceInputValues = true
    }
  private val _state = MutableStateFlow(read())
  val state: StateFlow<Timetable> = _state.asStateFlow()

  /** The timetable page is open. */
  val shown = MutableStateFlow(false)

  /** Opens the page when a class reminder was tapped. */
  fun accept(intent: Intent?) {
    if (intent?.action == ACTION_OPEN_TIMETABLE) shown.value = true
  }

  @Synchronized
  fun update(change: (Timetable) -> Timetable) {
    val next = change(_state.value)
    if (next == _state.value) return
    _state.value = next
    val out = file.startWrite()
    try {
      out.write(json.encodeToString(Timetable.serializer(), next).toByteArray())
      file.finishWrite(out)
    } catch (err: IOException) {
      file.failWrite(out)
      throw err
    }
    onChange()
  }

  private fun read(): Timetable =
    try {
      json.decodeFromString(Timetable.serializer(), String(file.readFully()))
    } catch (_: IOException) {
      Timetable()
    } catch (_: SerializationException) {
      Timetable()
    }
}
