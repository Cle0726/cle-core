package ai.openclaw.app.pinkie

import ai.openclaw.app.pinkie.todo.PhoneTodos
import ai.openclaw.app.pinkie.todo.TodoReceipt
import ai.openclaw.app.pinkie.todo.defaultReminders
import ai.openclaw.app.pinkie.todo.parseDue
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.UUID
import ai.openclaw.app.pinkie.todo.Todo as Stored

/** The phone's own to-dos in the words the page reads. Works with no computer; syncing is separate. */
internal class PhoneTodoBook(
  private val store: PhoneTodos,
  private val now: () -> Long = System::currentTimeMillis,
  private val zone: ZoneId = ZoneId.systemDefault(),
) : TodoBook {
  private val receipts = mutableMapOf<String, TodoReceipt>()

  override suspend fun list(): TodoList {
    val (done, open) = store.items.value.partition { it.done }
    return TodoList(open.map(::page), done.map(::page))
  }

  override suspend fun add(draft: TodoDraft): TodoChange {
    val (due, timed) = due(draft)
    return keep(store.add(draft.title, due, timed, draft.note, if (draft.remind) null else emptyList()))
  }

  override suspend fun edit(
    id: String,
    before: TodoDraft,
    after: TodoDraft,
  ): TodoChange {
    val kept = store.items.value.firstOrNull { it.id == id } ?: throw PinkieException("这条待办已删除。")
    val moved = after.due != before.due
    val (due, timed) = if (moved) due(after) else kept.due to kept.timed
    val remind =
      when {
        !after.remind -> emptyList()
        !before.remind && !moved -> defaultReminders(due, timed, now(), zone)
        else -> null
      }
    return keep(store.edit(id, after.title, due, timed, after.note, remind))
  }

  override suspend fun act(
    id: String,
    action: String,
  ): TodoChange = keep(if (action == "remove") store.remove(id) else store.setDone(id, action == "done"))

  override suspend fun undo(receipt: String) {
    val taken = receipts.remove(receipt) ?: return
    if (!store.undo(taken)) throw PinkieException("这条改过了，撤不回。")
  }

  private fun due(draft: TodoDraft): Pair<Long, Boolean> = parseDue(draft.due, zone) ?: throw PinkieException("请核对日期。")

  private fun keep(receipt: TodoReceipt?): TodoChange {
    if (receipt == null) return TodoChange()
    val id = UUID.randomUUID().toString()
    receipts[id] = receipt
    return TodoChange(id)
  }

  private fun page(item: Stored): Todo =
    Todo(
      id = item.id,
      title = item.title,
      note = item.note,
      due = item.due,
      timed = item.timed,
      remind = item.remind,
      doneAt = item.doneAt,
      whenText = todoWhen(item.due, item.timed, now(), zone),
      overdue = !item.done && item.due in 1 until now(),
    )
}

/** 今天, 明天 18:00, 周三, 1月3日: the day as a person would say it. */
internal fun todoWhen(
  due: Long,
  timed: Boolean,
  now: Long,
  zone: ZoneId = ZoneId.systemDefault(),
): String {
  if (due <= 0) return ""
  val at = Instant.ofEpochMilli(due).atZone(zone)
  val day = at.toLocalDate()
  val today: LocalDate = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
  val name =
    when {
      day == today -> "今天"
      day == today.plusDays(1) -> "明天"
      day == today.minusDays(1) -> "昨天"
      day > today && day < today.plusDays(7) -> "周" + "一二三四五六日"[day.dayOfWeek.value - 1]
      else -> "${day.monthValue}月${day.dayOfMonth}日"
    }
  return if (timed) name + " " + at.format(DateTimeFormatter.ofPattern("HH:mm")) else name
}
