package ai.openclaw.app.pinkie.timetable

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.io.IOException

/** Something the school's script asks the user. */
sealed interface ImportQuestion {
  val id: String
  val title: String

  data class Say(
    override val id: String,
    override val title: String,
    val text: String,
    val confirm: String,
  ) : ImportQuestion

  data class Type(
    override val id: String,
    override val title: String,
    val text: String,
    val value: String,
    val problem: String,
  ) : ImportQuestion

  data class Pick(
    override val id: String,
    override val title: String,
    val items: List<String>,
    val selected: Int,
  ) : ImportQuestion
}

data class ImportState(
  val running: Boolean = false,
  val question: ImportQuestion? = null,
  val message: String? = null,
  /** Classes were saved and the script is finished. */
  val finished: Boolean = false,
  /** The school's page did not say when the semester starts, or when classes begin. */
  val needsSetup: Boolean = false,
)

/**
 * Answers the school's script and keeps what it finds. [answer] runs JavaScript in the page; [answers] holds what the
 * user chose before.
 */
class TimetableImport(
  private val school: String,
  private val store: TimetableStore,
  private val answers: MutableMap<String, String> = mutableMapOf(),
  private val answer: (String) -> Unit,
) {
  private val json =
    Json {
      ignoreUnknownKeys = true
      coerceInputValues = true
      isLenient = true
    }
  private val _state = MutableStateFlow(ImportState())
  val state: StateFlow<ImportState> = _state.asStateFlow()
  private var courses = 0
  private var knowsStart = false
  private var knowsSlots = false
  private var who = Asking.Everything

  /** What the school told its students, newest first. */
  var notices: List<String> = emptyList()
    private set

  /** How much of what the script asks reaches the user. */
  enum class Asking { Everything, OnlyNew, Nothing }

  fun begin(asking: Asking = Asking.Everything) {
    who = asking
    notices = emptyList()
    courses = 0
    knowsStart = false
    knowsSlots = false
    _state.value = ImportState(running = true)
  }

  /** Pages may only speak while the user is importing. */
  fun receive(text: String) {
    if (!_state.value.running) return
    val message =
      try {
        json.decodeFromString(JsonObject.serializer(), text)
      } catch (_: SerializationException) {
        return
      }
    val id = (message["id"] as? JsonPrimitive)?.contentOrNull
    val data = message["data"] as? JsonObject ?: return
    when ((message["action"] as? JsonPrimitive)?.contentOrNull) {
      "toast" -> _state.value = _state.value.copy(message = data.text("text"))
      "alert" ->
        if (who == Asking.Everything) {
          ask(ImportQuestion.Say(id ?: return, data.text("title"), data.text("text"), data.text("confirm").ifBlank { "确定" }))
        } else {
          // Nearly always "sign in first, then go on"; when it is a complaint, the user can read it.
          _state.value = _state.value.copy(message = data.text("text"))
          resolve(id ?: return, true, JsonPrimitive(true))
        }
      "prompt" -> prompt(id ?: return, data)
      "notices" -> notices = readNotices(data.text("json"))
      "select" -> pick(id ?: return, data)
      "courses" -> save(id ?: return) { keepCourses(data.text("json")) }
      "slots" -> save(id ?: return) { keepSlots(data.text("json")) }
      "config" -> save(id ?: return) { keepConfig(data.text("json")) }
      "seasons" -> save(id ?: return) { keepSeasons(data.text("json")) }
      "done" -> finish()
    }
  }

  fun reply(
    question: ImportQuestion,
    value: JsonElement,
  ) {
    if (_state.value.question != question) return
    _state.value = _state.value.copy(question = null)
    when (question) {
      is ImportQuestion.Say -> Unit
      is ImportQuestion.Type -> (value as? JsonPrimitive)?.contentOrNull?.let { answers[question.title] = it }
      is ImportQuestion.Pick -> (value as? JsonPrimitive)?.intOrNull?.let(question.items::getOrNull)?.let { answers[question.title] = it }
    }
    resolve(question.id, true, value)
  }

  /** What each question means when it is waved away. */
  fun dismiss(question: ImportQuestion) = reply(question, if (question is ImportQuestion.Say) JsonPrimitive(false) else JsonNull)

  private fun ask(question: ImportQuestion) {
    _state.value = _state.value.copy(question = question)
  }

  private fun prompt(
    id: String,
    data: JsonObject,
  ) {
    val question = ImportQuestion.Type(id, data.text("title"), data.text("text"), data.text("value"), data.text("problem"))
    val known = answers[question.title]?.takeIf { who != Asking.Everything && question.problem.isBlank() }
    when {
      known != null -> resolve(id, true, JsonPrimitive(known))
      who == Asking.Nothing -> resolve(id, true, JsonNull)
      else -> ask(question)
    }
  }

  private fun readNotices(text: String): List<String> =
    try {
      json.decodeFromString(ListSerializer(FoundNotice.serializer()), text).map { it.text }.filter { it.isNotBlank() }
    } catch (_: SerializationException) {
      emptyList()
    }

  private fun pick(
    id: String,
    data: JsonObject,
  ) {
    try {
      val items = json.decodeFromString(ListSerializer(String.serializer()), data.text("items"))
      val question = ImportQuestion.Pick(id, data.text("title"), items, data["selected"]?.jsonPrimitive?.intOrNull ?: -1)
      val known = items.indexOf(answers[question.title]).takeIf { who != Asking.Everything && it >= 0 }
      when {
        known != null -> resolve(id, true, JsonPrimitive(known))
        who == Asking.Nothing -> resolve(id, true, JsonNull)
        else -> ask(question)
      }
    } catch (err: SerializationException) {
      resolve(id, false, JsonPrimitive(err.message))
    }
  }

  private fun save(
    id: String,
    block: () -> Unit,
  ) {
    try {
      block()
      resolve(id, true, JsonPrimitive(true))
    } catch (err: SerializationException) {
      failed(id, err)
    } catch (err: IOException) {
      failed(id, err)
    }
  }

  private fun failed(
    id: String,
    err: Exception,
  ) {
    _state.value = _state.value.copy(message = "没有保存成功，请再试一次。")
    resolve(id, false, JsonPrimitive(err.message))
  }

  private fun finish() {
    val timetable = store.state.value
    _state.value =
      if (courses == 0) {
        _state.value.copy(running = false, question = null)
      } else {
        ImportState(finished = true, needsSetup = !knowsStart || (!knowsSlots && timetable.needsSlots()))
      }
  }

  private fun resolve(
    id: String,
    ok: Boolean,
    value: JsonElement,
  ) = answer("window.pinkieTimetableAnswer(${JsonPrimitive(id)}, $ok, $value)")

  private fun keepCourses(text: String) {
    val found = json.decodeFromString(ListSerializer(FoundCourse.serializer()), text).filter { it.name.isNotBlank() && it.day in 1..7 }
    val used = mutableSetOf<String>()
    val kept =
      found.map { it.toCourse() }.distinct().map { course ->
        // Same class, same time, two rooms: both stay, each with an id of its own.
        var id = course.id
        while (!used.add(id)) id += "+"
        course.copy(id = id)
      }
    if (kept.isEmpty()) return
    store.update { old ->
      val all = kept + old.courses.filter { it.mine }
      val ids = all.map { it.id }.toSet()
      old.copy(
        school = school,
        courses = all,
        changes = old.changes.filter { it.course in ids },
        totalWeeks = maxOf(old.totalWeeks, all.maxOf { it.weeks.maxOrNull() ?: 0 }),
      )
    }
    courses = kept.size
  }

  private fun keepSlots(text: String) {
    val slots = json.decodeFromString(ListSerializer(FoundSlot.serializer()), text).toSlots()
    if (slots.isEmpty()) return
    store.update { it.copy(slots = slots, seasons = emptyList()) }
    knowsSlots = true
  }

  private fun keepConfig(text: String) {
    val config = json.decodeFromString(FoundConfig.serializer(), text)
    val start = parseDate(config.semesterStartDate)
    store.update { old ->
      old.copy(
        semesterStart = start?.toString() ?: old.semesterStart,
        totalWeeks = config.semesterTotalWeeks.coerceIn(1, 60),
        firstDay = config.firstDayOfWeek,
      )
    }
    if (start != null) knowsStart = true
  }

  private fun keepSeasons(text: String) {
    val combo = json.decodeFromString(FoundCombo.serializer(), text)
    store.update { old ->
      old.copy(
        seasons =
          combo.publicSchedules.map { season ->
            val own = season.timeSlots.toSlots().associateBy { it.number }
            SeasonSlots(season.startDate, season.endDate, old.slots.map { own[it.number] ?: it })
          },
      )
    }
  }
}

private fun JsonObject.text(name: String): String = (this[name] as? JsonPrimitive)?.contentOrNull.orEmpty()

/** Some class follows sections whose times nobody has given. */
fun Timetable.needsSlots(): Boolean = courses.any { it.start == null && slots.none { slot -> slot.number == it.from } }

// The shapes the school scripts hand over.

@Serializable
private data class FoundCourse(
  val name: String = "",
  val teacher: String = "",
  val position: String = "",
  val day: Int = 0,
  val startSection: Int? = null,
  val endSection: Int? = null,
  val weeks: List<Int> = emptyList(),
  val isCustomTime: Boolean = false,
  val customStartTime: String? = null,
  val customEndTime: String? = null,
) {
  fun toCourse(): Course {
    val ownTime = isCustomTime && parseTime(customStartTime) != null
    val at = if (ownTime) "$customStartTime-$customEndTime" else "$startSection-$endSection"
    val sorted = weeks.distinct().sorted()
    return Course(
      // The room may change between imports; a change made for one day must still find its class.
      id = "${name.trim()}|$day|$at|${weeksText(sorted)}",
      name = name.trim(),
      teacher = teacher.trim(),
      room = position.trim(),
      day = day,
      from = startSection,
      to = endSection ?: startSection,
      start = customStartTime.takeIf { ownTime },
      end = customEndTime.takeIf { ownTime },
      weeks = sorted,
    )
  }
}

@Serializable
private data class FoundSlot(
  val number: Int = 0,
  val startTime: String = "",
  val endTime: String = "",
)

private fun List<FoundSlot>.toSlots(): List<TimeSlot> =
  filter { parseTime(it.startTime) != null && parseTime(it.endTime) != null }
    .distinctBy { it.number }
    .sortedBy { it.number }
    .map { TimeSlot(it.number, it.startTime, it.endTime) }

@Serializable
private data class FoundConfig(
  val semesterStartDate: String? = null,
  val semesterTotalWeeks: Int = 20,
  val firstDayOfWeek: Int = 1,
)

@Serializable
private data class FoundSeason(
  val startDate: String = "",
  val endDate: String = "",
  val timeSlots: List<FoundSlot> = emptyList(),
)

@Serializable
private data class FoundNotice(
  val text: String = "",
)

@Serializable
private data class FoundCombo(
  val publicSchedules: List<FoundSeason> = emptyList(),
)
