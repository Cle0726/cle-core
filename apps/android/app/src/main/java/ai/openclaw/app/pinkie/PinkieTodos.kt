package ai.openclaw.app.pinkie

import ai.openclaw.app.gateway.GatewayRequestRejected
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** One thing to do, as the computer keeps it. [due] is 0 when no day was said. */
@Serializable
internal data class Todo(
  val id: String,
  val title: String,
  val note: String = "",
  val due: Long = 0,
  val timed: Boolean = false,
  val remind: List<Long> = emptyList(),
  val doneAt: Long = 0,
  /** The computer's own words for [due]: 今天, 明天 18:00. */
  @SerialName("when") val whenText: String = "",
  val overdue: Boolean = false,
)

@Serializable
internal data class TodoList(
  val items: List<Todo> = emptyList(),
  val done: List<Todo> = emptyList(),
)

/** What a change leaves behind: the receipt takes it back, and is empty when nothing changed. */
@Serializable
internal data class TodoChange(
  val receipt: String = "",
)

/** What the editor holds. */
internal data class TodoDraft(
  val title: String,
  val note: String = "",
  val date: LocalDate? = null,
  val time: LocalTime? = null,
  val remind: Boolean = true,
) {
  /** The computer reads this as its own local time. */
  val due: String
    get() {
      val day = date ?: return ""
      val clock = time ?: return day.toString()
      return day.toString() + " " + clock.format(CLOCK)
    }

  private companion object {
    val CLOCK: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")
  }
}

internal fun Todo.draft(zone: ZoneId = ZoneId.systemDefault()): TodoDraft {
  val at: LocalDateTime? = due.takeIf { it > 0 }?.let { Instant.ofEpochMilli(it).atZone(zone).toLocalDateTime() }
  return TodoDraft(
    title = title,
    note = note,
    date = at?.toLocalDate(),
    time = at?.toLocalTime()?.takeIf { timed },
    remind = remind.isNotEmpty() || due == 0L,
  )
}

/** Later than today, or not dated at all: the groups a list reads in, soonest first. */
internal fun groupTodos(
  items: List<Todo>,
  today: LocalDate,
  zone: ZoneId = ZoneId.systemDefault(),
): List<Pair<String, List<Todo>>> =
  items
    .groupBy { item ->
      if (item.overdue) return@groupBy "过期了"
      if (item.due <= 0) return@groupBy "没定时间"
      val day = Instant.ofEpochMilli(item.due).atZone(zone).toLocalDate()
      when {
        day <= today -> "今天"
        day == today.plusDays(1) -> "明天"
        day < today.plusDays(7) -> "这几天"
        else -> "以后"
      }
    }.toList()

private val CLOCK_IN_WORDS = Regex("""\d{1,2}:\d{2}""")

/** What a row says on its right: the computer's own words, or only the hour under a named day. */
internal fun todoRowWhen(
  whenText: String,
  showDay: Boolean,
): String = if (showDay) whenText else CLOCK_IN_WORDS.find(whenText)?.value.orEmpty()

private val SEVERAL_DUE = Regex("""\d+ 件事快到时间了""")

/**
 * Which to-do a reminder card is about: its id, "" for a card about several, null when it is no
 * reminder. The card carries no id, only the title the computer cut to 60 characters.
 */
internal fun todoForNotice(
  title: String,
  items: List<Todo>,
): String? {
  if (SEVERAL_DUE.matches(title)) return ""
  return items.firstOrNull { it.title.take(60) == title }?.id
}

/** Where the to-do page reads and writes: the phone's own list, or a computer's over the wire. */
internal interface TodoBook {
  suspend fun list(): TodoList

  suspend fun add(draft: TodoDraft): TodoChange

  suspend fun edit(
    id: String,
    before: TodoDraft,
    after: TodoDraft,
  ): TodoChange

  /** [action] is done, reopen or remove. */
  suspend fun act(
    id: String,
    action: String,
  ): TodoChange

  suspend fun undo(receipt: String)
}

internal class PinkieTodos(
  private val request: suspend (method: String, paramsJson: String, timeoutMs: Long) -> String,
) : TodoBook {
  private val json = Json { ignoreUnknownKeys = true }

  override suspend fun list(): TodoList = json.decodeFromString(call("list") { put("done", true) })

  override suspend fun add(draft: TodoDraft): TodoChange =
    json.decodeFromString(
      call("add") {
        put("title", draft.title.trim())
        put("note", draft.note.trim())
        if (draft.due.isNotEmpty()) put("due", draft.due)
        if (!draft.remind) put("remind", JsonArray(emptyList()))
      },
    )

  /** Sends only what the user moved, so the reminders already set are left alone. */
  override suspend fun edit(
    id: String,
    before: TodoDraft,
    after: TodoDraft,
  ): TodoChange =
    json.decodeFromString(
      call("change") {
        put("id", id)
        put("action", "edit")
        put("title", after.title.trim())
        put("note", after.note.trim())
        val moved = after.due != before.due
        if (moved) put("due", after.due)
        if (!after.remind && (moved || before.remind)) put("remind", JsonArray(emptyList()))
        // Turned back on: a new due brings the usual reminders, so it is sent even when unmoved.
        if (after.remind && !before.remind && !moved) put("due", after.due)
      },
    )

  /** [action] is done, reopen or remove. */
  override suspend fun act(
    id: String,
    action: String,
  ): TodoChange =
    json.decodeFromString(
      call("change") {
        put("id", id)
        put("action", action)
      },
    )

  override suspend fun undo(receipt: String) {
    call("undo") { put("receipt", receipt) }
  }

  private suspend fun call(
    name: String,
    params: JsonObjectBuilder.() -> Unit,
  ): String =
    try {
      request("pinkie.todos.$name", buildJsonObject(params).toString(), 15_000L)
    } catch (err: GatewayRequestRejected) {
      throw PinkieException(err.gatewayError.message)
    }
}
