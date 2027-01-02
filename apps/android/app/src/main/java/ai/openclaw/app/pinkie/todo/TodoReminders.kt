package ai.openclaw.app.pinkie.todo

import ai.openclaw.app.MainActivity
import ai.openclaw.app.NodeApp
import ai.openclaw.app.R
import ai.openclaw.app.pinkie.PinkieCard
import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import kotlin.concurrent.thread

private const val CHANNEL_ID = "pinkie.todos"
private const val STALE_MS = 7 * 24 * 60 * 60_000L

/** The open things whose moment to speak up lies in ([after], [until]]; long overdue ones are left alone. */
internal fun ringing(
  todos: List<Todo>,
  after: Long,
  until: Long,
): List<Todo> = todos.filter { todo -> !todo.deleted && !todo.done && todo.remind.any { it > after && it <= until } && (todo.due == 0L || until - todo.due < STALE_MS) }

internal fun nextRing(
  todos: List<Todo>,
  now: Long,
): Long? =
  todos
    .filter { !it.deleted && !it.done }
    .flatMap { it.remind }
    .filter { it > now }
    .minOrNull()

/** Reminds of things to do, with or without the computer. One alarm at a time: each sets the next. */
class TodoReminders(
  private val context: Context,
  private val todos: () -> List<Todo>,
) {
  private val alarms = context.getSystemService(AlarmManager::class.java)
  private val notifications = context.getSystemService(NotificationManager::class.java)
  private val seen = context.getSharedPreferences(CHANNEL_ID, Context.MODE_PRIVATE)

  /** Shows what is due, then waits for the next one. */
  @Synchronized
  fun run(now: Long = System.currentTimeMillis()) {
    // A clock set back would otherwise silence everything until the old time returns.
    val last = seen.getLong("last", now).coerceAtMost(now)
    ringing(todos(), last, now).forEach(::show)
    seen.edit { putLong("last", now) }
    schedule(now)
  }

  fun schedule(now: Long = System.currentTimeMillis()) {
    // The first change on a new phone: whatever comes after now is still to be said.
    if (!seen.contains("last")) seen.edit { putLong("last", now) }
    val intent = PendingIntent.getBroadcast(context, 1, Intent(context, TodoReminderReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val at = nextRing(todos(), now)
    if (at == null) {
      runCatching { alarms.cancel(intent) }
      return
    }
    runCatching {
      if (alarms.canScheduleExactAlarms()) {
        alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
      } else {
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
      }
    }
  }

  fun dismiss() {
    runCatching {
      notifications.activeNotifications.filter { it.tag == CHANNEL_ID }.forEach { notifications.cancel(CHANNEL_ID, it.id) }
    }
  }

  fun filter(card: PinkieCard): PinkieCard? = filterRung(card, todos()) { seen.getLong("rang.$it", 0) }

  private fun show(todo: Todo) {
    if (!notifications.areNotificationsEnabled()) return
    if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
    notifications.createNotificationChannel(NotificationChannel(CHANNEL_ID, "待办提醒", NotificationManager.IMPORTANCE_HIGH))
    if (notifications.getNotificationChannel(CHANNEL_ID)?.importance == NotificationManager.IMPORTANCE_NONE) return
    val open = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
    notifications.notify(
      CHANNEL_ID,
      todo.id.hashCode(),
      NotificationCompat
        .Builder(context, CHANNEL_ID)
        .setSmallIcon(R.drawable.ic_pinkie_notice)
        .setLargeIcon(BitmapFactory.decodeResource(context.resources, R.drawable.pinkie_portrait, BitmapFactory.Options().apply { inSampleSize = 4 }))
        .setContentTitle(todo.title)
        .setContentText(listOf(formatDue(todo.due, todo.timed), todo.note).filter { it.isNotBlank() }.joinToString(" · "))
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .setCategory(NotificationCompat.CATEGORY_REMINDER)
        .setContentIntent(PendingIntent.getActivity(context, 5, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
        .setAutoCancel(true)
        .build(),
    )
    seen.edit(commit = true) { putLong("rang.${todo.id}", System.currentTimeMillis()) }
  }
}

/** The alarm itself, and everything that loses or shifts alarms: a restart, an update, a changed clock. */
class TodoReminderReceiver : BroadcastReceiver() {
  override fun onReceive(
    context: Context,
    intent: Intent,
  ) {
    val pending = goAsync()
    val app = context.applicationContext as NodeApp
    thread {
      try {
        app.todoReminders.run()
      } finally {
        pending.finish()
      }
    }
  }
}

// A notice has no todo id. Only remove lines matching the desktop's reminder format and a local delivery.
internal fun filterRung(
  card: PinkieCard,
  todos: List<Todo>,
  rang: (String) -> Long,
): PinkieCard? {
  if (!card.isNotice || card.at <= 0) return card
  val lines = card.body.lines()
  val kept =
    lines.filterNot { line ->
      todos.any { item ->
        val last = rang(item.id)
        val scheduled = item.remind.lastOrNull { it <= card.at }
        scheduled != null && last >= scheduled && line == desktopReminder(item, card.at)
      }
    }
  if (kept.isEmpty()) return null
  if (kept.size == lines.size) return card
  return card.copy(title = "${kept.size} 件事快到时间了", body = kept.joinToString("\n"))
}

private fun desktopReminder(
  item: Todo,
  at: Long,
): String {
  val note = if (item.note.isBlank()) "" else "（${item.note}）"
  if (item.due <= 0) return item.title + note
  val zone = ZoneId.systemDefault()
  val today = Instant.ofEpochMilli(at).atZone(zone).toLocalDate()
  val due = Instant.ofEpochMilli(item.due).atZone(zone).toLocalDate()
  val day =
    when (ChronoUnit.DAYS.between(today, due)) {
      -1L -> "昨天"
      0L -> "今天"
      1L -> "明天"
      2L -> "后天"
      else -> "${due.monthValue}月${due.dayOfMonth}日"
    }
  val time = if (item.timed) " " + formatDue(item.due, true, zone).takeLast(5) else ""
  return item.title + "：" + day + time + (if (item.due < at) "已经截止" else "截止") + note
}
