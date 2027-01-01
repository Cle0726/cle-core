package ai.openclaw.app.pinkie.todo

import ai.openclaw.app.pinkie.PinkieException
import android.util.AtomicFile
import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.File
import java.io.IOException
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.time.format.ResolverStyle
import java.util.Locale
import java.util.UUID

private const val TAG = "PinkieTodos"
private const val MINUTE = 60_000L
private const val HOUR = 60 * MINUTE
private const val DAY = 24 * HOUR
private val DAY_TIME = DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm", Locale.ROOT).withResolverStyle(ResolverStyle.STRICT)

// Android's regex engine refuses a bare closing brace; the JVM that runs the unit tests does not.
private val NEW_TODO = Regex("""<todo>\s*(\{[^<>]*\})\s*</todo>""")
private val MARKS = listOf("<todo", "</todo", "<remember", "</remember", "<computer_task", "</computer_task")
private val CONFIRM = Regex("记下[了啦咯]|记好[了啦]|记住[了啦]|帮你记下|已记|已保存|已添加|已安排|会提醒|记上了")

@Serializable
private data class AskedTodo(
  val title: String,
  val due: String = "",
  val note: String = "",
  val remind: List<String>? = null,
)

/** What the phone and the computer both know about one thing to do. */
@Serializable
data class TodoFields(
  val title: String,
  val note: String = "",
  /** Milliseconds; 0 when there is no date. A date without a time means the end of that day. */
  val due: Long = 0,
  val timed: Boolean = false,
  val done: Boolean = false,
  val remind: List<Long> = emptyList(),
)

@Serializable
data class Todo(
  val id: String,
  val title: String,
  val note: String = "",
  val due: Long = 0,
  val timed: Boolean = false,
  val remind: List<Long> = emptyList(),
  val doneAt: Long = 0,
  val createdAt: Long = 0,
  /** The computer's number for it, once they have met. */
  val remoteId: String? = null,
  /** As both sides had it at the last sync; says which side changed since. */
  val base: TodoFields? = null,
  /** Removed here. Kept until the computer has removed it too, so that it does not come back. */
  val deleted: Boolean = false,
) {
  val done: Boolean get() = doneAt > 0
  val fields: TodoFields get() = TodoFields(title, note, due, timed, done, remind)
}

/** One change that can still be taken back. */
data class TodoReceipt(
  val before: Todo?,
  val after: Todo,
)

@Serializable
private data class StoredTodos(
  /** The computer the remote numbers belong to. */
  val computer: String? = null,
  val items: List<Todo> = emptyList(),
)

@Serializable
private data class RemoteTodo(
  val id: String,
  val title: String = "",
  val note: String = "",
  val due: Long = 0,
  val timed: Boolean = false,
  val doneAt: Long = 0,
  val remind: List<Long> = emptyList(),
) {
  val fields: TodoFields get() = TodoFields(title, note, due, timed, doneAt > 0, remind)
}

@Serializable
private data class RemoteList(
  val items: List<RemoteTodo>,
  val done: List<RemoteTodo> = emptyList(),
)

@Serializable
private data class RemoteAdded(
  val item: RemoteTodo,
)

/** When to speak up, the same as on the computer: a day and two hours ahead, or the evening before and that morning. */
internal fun defaultReminders(
  due: Long,
  timed: Boolean,
  now: Long,
  zone: ZoneId = ZoneId.systemDefault(),
): List<Long> {
  if (due <= 0) return emptyList()
  val day = Instant.ofEpochMilli(due).atZone(zone).toLocalDate()

  fun clock(
    offset: Long,
    hour: Int,
  ) = day
    .plusDays(offset)
    .atTime(hour, 0)
    .atZone(zone)
    .toInstant()
    .toEpochMilli()
  val planned = (if (timed) listOf(due - DAY, due - 2 * HOUR) else listOf(clock(-1, 20), clock(0, 9))).filter { it > now }
  return planned.ifEmpty { if (due - now > 10 * MINUTE) listOf(now + (due - now) / 2) else emptyList() }
}

/** "2027-03-01 18:00" or "2027-03-01" to (milliseconds, has a time); null when it is neither. */
internal fun parseDue(
  text: String,
  zone: ZoneId = ZoneId.systemDefault(),
): Pair<Long, Boolean>? {
  val clean = text.trim().replace('T', ' ')
  if (clean.isEmpty()) return 0L to false
  return try {
    val timed = clean.length > 10
    val at = if (timed) LocalDateTime.parse(clean, DAY_TIME) else LocalDate.parse(clean).atTime(LocalTime.of(23, 59))
    if (zone.rules.getValidOffsets(at).isEmpty()) return null
    at.atZone(zone).toInstant().toEpochMilli() to timed
  } catch (_: DateTimeParseException) {
    null
  }
}

internal fun formatDue(
  due: Long,
  timed: Boolean,
  zone: ZoneId = ZoneId.systemDefault(),
): String {
  if (due <= 0) return ""
  val at = Instant.ofEpochMilli(due).atZone(zone)
  return if (timed) at.format(DAY_TIME) else at.toLocalDate().toString()
}

/** What the user is shown of a reply that may still be arriving: the marks for the app are not for reading. */
internal fun visibleReply(reply: String): String {
  val cut = MARKS.mapNotNull { mark -> reply.indexOf(mark, ignoreCase = true).takeIf { it >= 0 } }.minOrNull()
  val body = if (cut == null) reply else reply.take(cut).trimEnd()
  val partial = MARKS.maxOf { mark -> (mark.length - 1 downTo 1).firstOrNull { body.endsWith(mark.take(it), ignoreCase = true) } ?: 0 }
  return body.dropLast(partial).trimEnd()
}

internal fun streamingReply(reply: String): String = visibleReply(reply).substringBeforeConfirmation()

private fun String.substringBeforeConfirmation(): String = CONFIRM.find(this)?.let { take(it.range.first) } ?: this

/** Keep complete sentences before a failed save, without promising that it succeeded. */
internal fun unsavedReply(body: String): String {
  val promise = CONFIRM.find(body)
  val kept =
    if (promise == null) {
      body
    } else {
      val prefix = body.take(promise.range.first)
      prefix.take(prefix.indexOfLast { it in "。！？\n" } + 1).trimEnd()
    }
  return when {
    kept.trimEnd('。', '！', '，') in setOf("", "好", "好的", "收到", "没问题") -> "没记上。"
    promise == null -> kept
    else -> "$kept\n没记上。"
  }
}

/** The user's things to do. They work with neither the network nor the computer. */
class PhoneTodos(
  file: File,
  private val onChange: () -> Unit,
  private val now: () -> Long = System::currentTimeMillis,
) {
  private val file = AtomicFile(file)
  private val json =
    Json {
      ignoreUnknownKeys = true
      coerceInputValues = true
    }
  private var unreadable = false
  private var stored = read()
  private val _items = MutableStateFlow(visible())

  /** Open ones first, the soonest on top; then the finished, the latest on top. */
  val items: StateFlow<List<Todo>> = _items.asStateFlow()

  private val _lastSaved = MutableStateFlow<List<TodoReceipt>>(emptyList())

  /** What the last chat reply wrote down, for an undo bar. */
  val lastSaved: StateFlow<List<TodoReceipt>> = _lastSaved.asStateFlow()

  private val syncing = Mutex()
  private val removed = mutableSetOf<String>()

  /** Including removed ones; for reminders and sync. */
  internal fun all(): List<Todo> = synchronized(this) { stored.items }

  fun add(
    title: String,
    due: Long = 0,
    timed: Boolean = false,
    note: String = "",
    remind: List<Long>? = null,
  ): TodoReceipt {
    val clean = title.trim()
    if (clean.length > 80 || note.length > 500) throw PinkieException("请精简待办。")
    if (clean.isEmpty()) throw PinkieException("要写清是什么事。")
    if (remind != null && (remind.size > 3 || remind.any { it <= now() })) throw PinkieException("请核对提醒时间。")
    if (due < 0 || due in 1..now()) throw PinkieException("截止时间已经过了，请先核对日期。")
    val todo = Todo(UUID.randomUUID().toString(), clean, note.trim(), due, timed, remind?.distinct()?.sorted() ?: defaultReminders(due, timed, now()), createdAt = now())
    return append(listOf(todo)).single()
  }

  /** Validate a whole reply before publishing any part of it. */
  @Synchronized
  private fun append(batch: List<Todo>): List<TodoReceipt> {
    val next = stored.items.toMutableList()
    val receipts =
      batch.map { todo ->
        val same = next.firstOrNull { !it.deleted && !it.done && it.title == todo.title && it.due == todo.due }
        if (same == null) next.add(todo)
        TodoReceipt(same, same ?: todo)
      }
    save(stored.copy(items = next))
    return receipts
  }

  fun setDone(
    id: String,
    done: Boolean,
  ): TodoReceipt? = change(id) { it.copy(doneAt = if (done) it.doneAt.takeIf { at -> at > 0 } ?: now() else 0) }

  fun edit(
    id: String,
    title: String,
    due: Long,
    timed: Boolean,
    note: String,
    remind: List<Long>? = null,
  ): TodoReceipt? {
    val clean = title.trim()
    if (clean.length > 80 || note.length > 500) throw PinkieException("请精简待办。")
    if (clean.isEmpty()) throw PinkieException("要写清是什么事。")
    return change(id) {
      if (remind != null && (remind.size > 3 || remind.any { at -> at <= now() })) throw PinkieException("请核对提醒时间。")
      val moved = due != it.due || timed != it.timed
      if (due < 0 || (moved && due in 1..now())) throw PinkieException("截止时间已经过了，请先核对日期。")
      it.copy(title = clean, note = note.trim().take(500), due = due, timed = timed, remind = remind?.distinct()?.sorted() ?: if (moved) defaultReminders(due, timed, now()) else it.remind)
    }
  }

  fun remove(id: String): TodoReceipt? = change(id) { it.copy(deleted = true) }

  /** Takes a change back, unless the thing has been changed again since. */
  fun undo(receipt: TodoReceipt): Boolean {
    synchronized(this) {
      val current = stored.items.firstOrNull { it.id == receipt.after.id }
      if (current == null) {
        val before = receipt.before ?: return false
        if (!receipt.after.deleted || !removed.remove(before.id)) return false
        save(stored.copy(items = stored.items + before.copy(remoteId = null, base = null)))
        return true
      }
      if (current.fields != receipt.after.fields || current.deleted != receipt.after.deleted || receipt.before == receipt.after) return false
      // A new one that already reached the computer has to be removed there as well.
      val back = receipt.before?.copy(remoteId = current.remoteId, base = current.base) ?: current.copy(deleted = true)
      save(stored.copy(items = stored.items.map { if (it.id == back.id) back else it }))
      return true
    }
  }

  /** Writes down what the reply marks, and returns the reply as the user should read it. */
  fun keepFrom(reply: String): String {
    val body = visibleReply(reply)
    val tail = reply.drop(body.length).trim()
    _lastSaved.value = emptyList()
    if (tail.isEmpty()) return if (CONFIRM.containsMatchIn(body)) unsavedReply(body) else body
    val marks = NEW_TODO.findAll(tail).toList()
    if (marks.isEmpty() || NEW_TODO.replace(tail, "").isNotBlank() || (body.isNotEmpty() && !reply.drop(body.length).startsWith("\n"))) return unsavedReply(body)
    return try {
      val parsed =
        marks.map { mark ->
          val asked = Json.decodeFromString<AskedTodo>(mark.groupValues[1])
          val due = requireNotNull(parseDue(asked.due))
          require(asked.title.isNotBlank() && asked.title.length <= 80 && asked.note.length <= 500 && (due.first == 0L || due.first > now()))
          val times = asked.remind?.map { value -> requireNotNull(parseDue(value)?.takeIf { it.second && it.first > now() }).first }
          require((times?.size ?: 0) <= 3)
          val reminders = times?.distinct()?.sorted() ?: defaultReminders(due.first, due.second, now())
          Todo(UUID.randomUUID().toString(), asked.title.trim(), asked.note.trim(), due.first, due.second, reminders, createdAt = now())
        }
      _lastSaved.value = append(parsed)
      body.ifBlank { "记下了。" }
    } catch (_: Exception) {
      unsavedReply(body)
    }
  }

  /**
   * Makes the phone and the computer agree. A side that changed something since they last met wins; when both did,
   * the phone does, and finishing on either side counts. What one side removed stays removed.
   */
  suspend fun sync(
    computer: String,
    request: suspend (method: String, paramsJson: String, timeoutMs: Long) -> String,
  ) = syncing.withLock {
    synchronized(this) {
      // Numbers from another computer mean nothing here, and would read as "removed there".
      if (unreadable) return@withLock
      if (stored.computer == null) save(stored.copy(computer = computer))
      if (stored.computer != computer) return@withLock
    }

    suspend fun call(
      method: String,
      build: JsonObjectBuilder.() -> Unit,
    ) = request(method, buildJsonObject(build).toString(), 15_000)
    val list =
      try {
        json.decodeFromString<RemoteList>(call("pinkie.todos.list") { put("done", true) })
      } catch (e: CancellationException) {
        throw e
      } catch (e: Exception) {
        // An old computer without todos, or a dropped link: nothing changes on the phone.
        Log.w(TAG, "todo list not read", e)
        return@withLock
      }
    val remote = (list.items + list.done).associateBy { it.id }
    val claimed = all().mapNotNull { it.remoteId }.toMutableSet()

    fun JsonObjectBuilder.reminders(times: List<Long>) {
      put("remind", JsonArray(times.filter { it / MINUTE > now() / MINUTE }.map { JsonPrimitive(formatDue(it, true)) }))
    }

    suspend fun push(
      id: String,
      from: TodoFields,
      to: TodoFields,
    ) {
      if (from.title != to.title || from.note != to.note || from.due != to.due || from.timed != to.timed || from.remind != to.remind) {
        call("pinkie.todos.change") {
          put("id", id)
          put("action", "edit")
          put("title", to.title)
          put("note", to.note)
          if (from.remind != to.remind || from.due != to.due) reminders(to.remind)
          if (from.due != to.due || from.timed != to.timed) put("due", formatDue(to.due, to.timed))
        }
      }
      if (from.done != to.done) {
        call("pinkie.todos.change") {
          put("id", id)
          put("action", if (to.done) "done" else "reopen")
        }
      }
    }

    for (local in all()) {
      try {
        if (local.deleted) {
          if (local.remoteId != null && (local.remoteId in remote || (local.done && list.done.size >= 30))) {
            call("pinkie.todos.change") {
              put("id", local.remoteId)
              put("action", "remove")
            }
          }
          apply(local, null)
          continue
        }
        var theirs = local.remoteId?.let(remote::get)
        if (local.remoteId == null) {
          if (local.due in 1..now()) continue
          theirs = list.items.firstOrNull { it.title == local.title && it.due == local.due }
          if (theirs != null && theirs.id in claimed) continue
          if (theirs == null) {
            // The computer takes no date that has passed; such a one stays on the phone.
            val added =
              json
                .decodeFromString<RemoteAdded>(
                  call("pinkie.todos.add") {
                    put("title", local.title)
                    put("note", local.note)
                    reminders(local.remind)
                    if (local.due > 0) put("due", formatDue(local.due, local.timed))
                  },
                ).item
            if (!claimed.add(added.id)) continue
            if (local.note.isNotBlank() && added.note.isNotBlank() && local.note != added.note) continue
            // Checkpoint before a second RPC so an interrupted "done" cannot create another copy.
            val linked = local.copy(remoteId = added.id, base = added.fields, remind = added.remind)
            apply(local, linked)
            if (local.done) {
              push(added.id, added.fields, linked.fields)
              apply(linked, linked.copy(base = linked.fields))
            }
            continue
          }
          // A first match with conflicting notes must not discard either person's text.
          if (local.note.isNotBlank() && theirs.note.isNotBlank() && local.note != theirs.note) continue
          claimed += theirs.id
        }
        if (theirs == null) {
          // Gone there. Finished ones only drop off the computer's short list, so they stay.
          if (!local.done && local.fields == local.base) apply(local, null)
          continue
        }
        val base = local.base ?: theirs.fields
        val mine = local.fields
        val agreed =
          when {
            local.base == null -> theirs.fields.copy(done = mine.done || theirs.doneAt > 0, note = theirs.note.ifBlank { mine.note })
            mine == theirs.fields -> mine
            mine == base -> theirs.fields
            theirs.fields == base -> mine
            else -> mine.copy(done = mine.done || theirs.doneAt > 0)
          }
        push(theirs.id, theirs.fields, agreed)
        apply(local, local.take(agreed, theirs.doneAt).copy(remoteId = theirs.id, base = agreed))
      } catch (e: CancellationException) {
        throw e
      } catch (e: Exception) {
        // This one is tried again next time; the others go on.
        Log.w(TAG, "todo not synced", e)
      }
    }

    synchronized(this) {
      val known = stored.items.mapNotNull { it.remoteId }.toSet() + claimed
      val fresh =
        (list.items + list.done)
          .filter { it.id !in known }
          .map {
            Todo(UUID.randomUUID().toString(), it.title, it.note, it.due, it.timed, it.remind, it.doneAt, now(), it.id, it.fields)
          }
      if (fresh.isNotEmpty()) save(stored.copy(items = stored.items + fresh))
    }
  }

  private fun Todo.take(
    fields: TodoFields,
    theirDoneAt: Long,
  ): Todo =
    copy(
      title = fields.title,
      note = fields.note,
      due = fields.due,
      timed = fields.timed,
      remind = fields.remind,
      doneAt = if (!fields.done) 0 else doneAt.takeIf { it > 0 } ?: theirDoneAt.takeIf { it > 0 } ?: now(),
    )

  /** The outcome of a sync for one item; what the user changed meanwhile is kept and settled next time. */
  @Synchronized
  private fun apply(
    seen: Todo,
    next: Todo?,
  ) {
    val current = stored.items.firstOrNull { it.id == seen.id } ?: return
    if (seen.deleted && next == null && current == seen) removed += seen.id
    val items =
      when {
        current != seen && next == null -> stored.items.map { if (it.id == seen.id) current.copy(remoteId = null, base = null) else it }
        current != seen -> stored.items.map { if (it.id == seen.id) current.copy(remoteId = next?.remoteId ?: current.remoteId, base = next?.base ?: current.base) else it }
        next == null -> stored.items.filter { it.id != seen.id }
        else -> stored.items.map { if (it.id == seen.id) next else it }
      }
    save(stored.copy(items = items))
  }

  private fun change(
    id: String,
    how: (Todo) -> Todo,
  ): TodoReceipt? =
    synchronized(this) {
      val before = stored.items.firstOrNull { it.id == id && !it.deleted } ?: return null
      val after = how(before)
      save(stored.copy(items = stored.items.map { if (it.id == id) after else it }))
      TodoReceipt(before, after)
    }

  private fun visible(): List<Todo> =
    stored.items
      .filter { !it.deleted }
      .sortedWith(compareBy<Todo> { it.done }.thenBy { if (it.done) -it.doneAt else it.due.takeIf { due -> due > 0 } ?: Long.MAX_VALUE }.thenBy { it.createdAt })

  private fun save(next: StoredTodos) {
    if (next == stored) return
    if (unreadable) throw IOException("待办读取失败。")
    val out = file.startWrite()
    try {
      out.write(json.encodeToString(StoredTodos.serializer(), next).toByteArray())
      file.finishWrite(out)
    } catch (err: IOException) {
      file.failWrite(out)
      throw err
    }
    stored = next
    _items.value = visible()
    runCatching { onChange() }
  }

  private fun read(): StoredTodos =
    try {
      json.decodeFromString(StoredTodos.serializer(), String(file.readFully()))
    } catch (_: java.io.FileNotFoundException) {
      StoredTodos()
    } catch (_: Exception) {
      unreadable = true
      StoredTodos()
    }
}
