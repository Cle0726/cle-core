package ai.openclaw.app.pinkie.timetable

import ai.openclaw.app.pinkie.PinkieException
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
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
import java.security.MessageDigest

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

  /** What the model read off the page; nothing is kept until the user says so. */
  data class Review(
    override val id: String,
    override val title: String,
    val text: String,
    val confirm: String,
  ) : ImportQuestion
}

/** The model that reads a timetable for schools Pinkie has no script for. */
class TableModel(
  val scope: CoroutineScope,
  val ask: suspend (table: String) -> String,
)

/** A look by itself: whether a page needs reading at all, and what was made of it. Nothing is saved. */
interface TableWatch {
  /** True when the model need not or should not read this page now. */
  fun skip(table: String): Boolean

  fun failed()

  fun proposed(
    table: String,
    timetable: Timetable,
  )
}

private val offline = Regex("failed to fetch|load failed|networkerror|network request failed|net::err_|network connection was lost|appears to be offline|timed out|could not connect", RegexOption.IGNORE_CASE)

// Three words in a row: a sentence of the browser's, not a menu's name or an address inside a Chinese one.
private val foreign = Regex("[A-Za-z']+(?: +[A-Za-z']+){2,}")

/** What to say instead when a script or the system passes on an English error; null when [said] can be shown. */
internal fun plainTrouble(said: String): String? =
  when {
    offline.containsMatchIn(said) -> "网络不通，没有读到课表"
    foreign.containsMatchIn(said) -> "这一页没读出来，换到课表页再试"
    else -> null
  }

data class ImportState(
  val running: Boolean = false,
  val question: ImportQuestion? = null,
  val message: String? = null,
  /** Classes were saved and the script is finished. */
  val finished: Boolean = false,
  /** The school's page did not say when the semester starts, or when classes begin. */
  val needsSetup: Boolean = false,
  /** The model is reading the page. */
  val reading: Boolean = false,
  /** Why the page could not be read; the user may try again. */
  val trouble: String? = null,
)

/**
 * Answers the school's script and keeps what it finds. [answer] runs JavaScript in the page; [answers] holds what the
 * user chose before.
 */
class TimetableImport(
  private var school: String,
  private val store: TimetableStore,
  private val answers: MutableMap<String, String> = mutableMapOf(),
  private val model: TableModel? = null,
  private val watch: TableWatch? = null,
  private val answer: (String) -> Unit,
) {
  companion object {
    /** A week of classes is a few thousand characters; more is not a timetable. */
    const val MOST_TEXT = 24_000
    const val MOST_READS = 6
    const val READ_MS = 75_000L
  }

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
  private var reads = 0
  private var menus = 0
  private var proposedStart: String? = null
  private var proposedSlots = emptyList<TimeSlot>()
  private var reading: Pair<String, Job>? = null
  private var confirmed = false
  private var usesModel = model != null

  /** The page the classes came from, as a fingerprint: the same page later needs no model. */
  var table: String? = null
    private set

  /** What the school told its students, newest first. */
  var notices: List<String> = emptyList()
    private set

  /** How much of what the script asks reaches the user. */
  enum class Asking { Everything, OnlyNew, Nothing }

  fun begin(
    asking: Asking = Asking.Everything,
    school: String? = null,
    usesModel: Boolean? = null,
  ) {
    if (school != null) this.school = school
    this.usesModel = (usesModel ?: (model != null)) && model != null
    who = asking
    table = null
    proposedStart = null
    proposedSlots = emptyList()
    notices = emptyList()
    courses = 0
    knowsStart = false
    knowsSlots = false
    confirmed = false
    cancel()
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
    val action = (message["action"] as? JsonPrimitive)?.contentOrNull
    if (usesModel && action !in setOf("toast", "done", "menu", "read", "check", "courses", "slots")) return
    when (action) {
      "toast" -> tell(data.text("text"))
      "alert" ->
        if (plainTrouble(data.text("text")) != null) {
          tell(data.text("text"))
          resolve(id ?: return, true, JsonPrimitive(true))
        } else if (who == Asking.Everything) {
          ask(ImportQuestion.Say(id ?: return, data.text("title"), data.text("text"), data.text("confirm").ifBlank { "确定" }))
        } else {
          // Nearly always "sign in first, then go on"; when it is a complaint, the user can read it.
          tell(data.text("text"))
          resolve(id ?: return, true, JsonPrimitive(true))
        }
      "prompt" -> prompt(id ?: return, data)
      "notices" -> notices = readNotices(data.text("json"))
      "select" -> pick(id ?: return, data)
      "courses" -> save(id ?: return) { keepCourses(data.text("json")) }
      "slots" -> save(id ?: return) { keepSlots(data.text("json")) }
      "config" -> save(id ?: return) { keepConfig(data.text("json")) }
      "seasons" -> save(id ?: return) { keepSeasons(data.text("json")) }
      "menu" -> menu(id ?: return, data.text("text"))
      "read" -> read(id ?: return, data.text("text"))
      "check" -> check(id ?: return, data)
      "done" -> finish()
    }
  }

  /** What the script says; a failure in the browser's own words becomes a state the user can try again from. */
  private fun tell(said: String) {
    val trouble = plainTrouble(said)
    if (trouble == null) {
      _state.value = _state.value.copy(message = said)
    } else {
      Log.w("PinkieTimetable", said)
      _state.value = _state.value.copy(trouble = trouble)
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
      is ImportQuestion.Review -> {
        confirmed = (value as? JsonPrimitive)?.content == "true"
        if (!confirmed) _state.value = _state.value.copy(trouble = "没有保存")
      }
      is ImportQuestion.Type -> (value as? JsonPrimitive)?.contentOrNull?.let { answers[question.title] = it }
      is ImportQuestion.Pick -> (value as? JsonPrimitive)?.intOrNull?.let(question.items::getOrNull)?.let { answers[question.title] = it }
    }
    resolve(question.id, true, value)
  }

  /** What each question means when it is waved away. */
  fun dismiss(question: ImportQuestion) {
    val no = question is ImportQuestion.Say || question is ImportQuestion.Review
    reply(question, if (no) JsonPrimitive(false) else JsonNull)
  }

  /** Stops waiting for the model. */
  fun cancel(why: String? = null) {
    val (id, job) = reading ?: return
    reading = null
    job.cancel()
    _state.value = _state.value.copy(reading = false, trouble = why)
    resolve(id, true, JsonNull)
  }

  // Only a choice among known menu names, not a URL or executable code.
  private fun menu(
    id: String,
    labels: String,
  ) {
    val choices = labels.split('|')
    if (!usesModel || choices.size !in 2..8 || choices.any { it !in schoolMenus }) return resolve(id, true, JsonNull)
    val key = "菜单：$labels"
    answers[key]?.takeIf { it in choices }?.let { return resolve(id, true, JsonPrimitive(it)) }
    if (menus++ >= 2 || reading != null) return resolve(id, true, JsonNull)
    read(id, key, choices)
  }

  /** The rules the model follows are the app's own; all the page gives is the text to read. */
  private fun read(
    id: String,
    text: String,
    choices: List<String>? = null,
  ) {
    val model = model ?: return resolve(id, true, JsonNull)
    val print = fingerprint(text)
    if (choices == null && watch?.skip(print) == true) return resolve(id, true, JsonNull)
    val trouble =
      when {
        reading != null -> "正在读上一页"
        text.length > MOST_TEXT -> "这一页内容太多，打开只有课表的那一页"
        reads >= MOST_READS -> "读了太多次，退出后再试"
        else -> null
      }
    if (trouble != null) {
      _state.value = _state.value.copy(trouble = trouble)
      return resolve(id, true, JsonNull)
    }
    reads++
    confirmed = false
    table = print.takeIf { choices == null }
    _state.value = _state.value.copy(reading = true, trouble = null, message = if (choices == null) "找到课表，正在读…" else "正在找课表…")
    val job =
      model.scope.launch(start = CoroutineStart.LAZY) {
        var why = "等了太久，没有读出来"
        val said =
          try {
            withTimeoutOrNull(if (choices == null) READ_MS else 8_000L) { model.ask(text) }
          } catch (err: PinkieException) {
            why = err.message ?: why
            null
          }
        reading = null
        if (choices != null) {
          val selected = said?.let { runCatching { json.decodeFromString(JsonObject.serializer(), it).text("menu") }.getOrNull() }?.takeIf { it in choices }
          if (selected != null) answers[text] = selected
          _state.value = _state.value.copy(reading = false)
          return@launch resolve(id, true, selected?.let(::JsonPrimitive) ?: JsonNull)
        }
        if (said == null) watch?.failed()
        _state.value = _state.value.copy(reading = false, trouble = (plainTrouble(why) ?: why).takeIf { said == null })
        resolve(id, true, said?.let(::JsonPrimitive) ?: JsonNull)
      }
    reading = id to job
    job.start()
  }

  private fun check(
    id: String,
    data: JsonObject,
  ) {
    if (model == null) return resolve(id, true, JsonPrimitive(false))
    proposedStart = parseDate(data.text("semesterStart"))?.toString()
    val slots = runCatching { json.decodeFromString(ListSerializer(FoundSlot.serializer()), data.text("slots")).toSlots() }.getOrDefault(emptyList())
    proposedSlots =
      slots
        .takeIf { list ->
          list.size <= 20 &&
            list.withIndex().all { (i, slot) ->
              slot.number == i + 1 && slot.start < slot.end && (i == 0 || list[i - 1].end <= slot.start)
            }
        }.orEmpty()
    val print = table ?: fingerprint("${data.text("semesterStart")}|${data.text("slots")}|${data.text("courses")}")
    table = print
    val parsed = found(data.text("courses"))
    // Background refresh hands the validated timetable directly to SchoolWatch.
    if (who == Asking.Nothing) {
      if (watch?.skip(print) == true) return resolve(id, true, JsonPrimitive(false))
      val proposed = parsed?.let { merged(store.state.value, it) }
      if (proposed != null) watch?.proposed(print, proposed)
      return resolve(id, true, JsonPrimitive(false))
    }
    // End-to-end import: save validated schedules directly without forcing a manual review tap.
    if (parsed.isNullOrEmpty()) return resolve(id, true, JsonPrimitive(false))
    confirmed = true
    _state.value = _state.value.copy(message = null)
    resolve(id, true, JsonPrimitive(true))
  }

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
        val startMissing = !knowsStart && (!usesModel || timetable.semesterStart == null)
        ImportState(finished = true, needsSetup = startMissing || (!knowsSlots && timetable.needsSlots()))
      }
  }

  private fun resolve(
    id: String,
    ok: Boolean,
    value: JsonElement,
  ) = answer("window.pinkieTimetableAnswer(${JsonPrimitive(id)}, $ok, $value)")

  private fun found(text: String): List<Course>? =
    try {
      courses(text)
    } catch (_: SerializationException) {
      null
    }

  private fun courses(text: String): List<Course> {
    val found = json.decodeFromString(ListSerializer(FoundCourse.serializer()), text).filter { it.name.isNotBlank() && it.day in 1..7 }
    val used = mutableSetOf<String>()
    return found.map { it.toCourse() }.distinct().map { course ->
      // Same class, same time, two rooms: both stay, each with an id of its own.
      var id = course.id
      while (!used.add(id)) id += "+"
      course.copy(id = id)
    }
  }

  private fun merged(
    old: Timetable,
    kept: List<Course>,
  ): Timetable? {
    if (kept.isEmpty()) return null
    val all = kept + old.courses.filter { it.mine }
    val ids = all.map { it.id }.toSet()
    return old.copy(
      school = school,
      semesterStart = proposedStart ?: old.semesterStart,
      slots = if (old.seasons.isEmpty() && proposedSlots.size >= kept.maxOf { it.to ?: 0 }) proposedSlots else old.slots,
      courses = all,
      changes = old.changes.filter { it.course in ids },
      totalWeeks = maxOf(old.totalWeeks, all.maxOf { it.weeks.maxOrNull() ?: 0 }),
    )
  }

  private fun keepCourses(text: String) {
    // A page the model read is kept only after the user looked at it.
    if (usesModel && !confirmed) return
    val kept = courses(text)
    if (kept.isEmpty()) return
    store.update { old -> merged(old, kept) ?: old }
    courses = kept.size
  }

  private fun keepSlots(text: String) {
    if (usesModel) return // Already saved atomically with the reviewed courses.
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

private fun fingerprint(text: String): String {
  val digest = MessageDigest.getInstance("SHA-256").digest(text.toByteArray())
  return digest.joinToString("") { "%02x".format(it) }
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
