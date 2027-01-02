package ai.openclaw.app.pinkie.timetable

import ai.openclaw.app.NodeApp
import ai.openclaw.app.R
import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import java.time.Duration
import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.concurrent.thread

internal const val ACTION_OPEN_TIMETABLE = "ai.openclaw.app.pinkie.OPEN_TIMETABLE"

/** Says which room to go to before each class. One alarm at a time: each reminder sets the next. */
class ClassReminders(
  private val context: Context,
  private val timetable: () -> Timetable,
) {
  private companion object {
    const val CHANNEL_ID = "pinkie.classes"
    const val TAG = "class"
    const val MORNING_TAG = "morning"
    const val LAST = "last"
    const val LAST_MORNING = "last_morning"
  }

  private val alarms = context.getSystemService(AlarmManager::class.java)
  private val notifications = context.getSystemService(NotificationManager::class.java)
  private val seen = context.getSharedPreferences("pinkie.classes", Context.MODE_PRIVATE)

  /** Shows what is due, then waits for the next class. */
  @Synchronized
  fun run(now: LocalDateTime = LocalDateTime.now()) {
    val table = timetable()
    val last = seen.getString(LAST, null)?.let { runCatching { LocalDateTime.parse(it) }.getOrNull() }
    // A clock set back would otherwise silence everything until the old time returns.
    table.due(last?.takeIf { !it.isAfter(now) }, now).forEach { show(it, now) }
    val today = now.toLocalDate()
    val morning = table.morningClass(today)
    val lastMorning = seen.getString(LAST_MORNING, "").orEmpty()
    val firstStart = table.lessonsOn(today).firstOrNull { it.startsAt != null }?.startsAt
    if (morning != null && morning.due(now, lastMorning) && firstStart?.isAfter(now) == true) {
      showMorning(morning, firstStart, now)
      seen.edit { putString(LAST_MORNING, morning.date) }
    }
    seen.edit { putString(LAST, now.toString()) }
    schedule(now)
    (context.applicationContext as? NodeApp)?.schoolWatch?.catchUp()
  }

  fun schedule(now: LocalDateTime = LocalDateTime.now()) {
    val table = timetable()
    val intent = PendingIntent.getBroadcast(context, 0, Intent(context, ClassReminderReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val hasSchool = (context.applicationContext as? NodeApp)?.schools?.last != null
    // Also wakes at morning wake-up, daily 07:00/20:00 school checks, end-of-week summary, and next-week pre-fetch.
    val morning = table.nextMorning(now)?.at
    val week = table.weekAhead(now.toLocalDate())?.at?.takeIf { it.isAfter(now) }
    val daily = if (hasSchool) table.nextDailyCheck(now) else null
    val prefetch = if (hasSchool) table.nextWeekPrefetch(now) else null
    val next = listOfNotNull(table.nextReminder(now), morning, week, daily, prefetch).minOrNull()
    if (next == null) {
      runCatching { alarms.cancel(intent) }
      return
    }
    val at = next.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
    runCatching {
      if (alarms.canScheduleExactAlarms()) {
        alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
      } else {
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
      }
    }
  }

  private fun showMorning(
    morning: MorningClass,
    firstStart: LocalDateTime,
    now: LocalDateTime,
  ) {
    if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
    notifications.createNotificationChannel(NotificationChannel(CHANNEL_ID, "上课提醒", NotificationManager.IMPORTANCE_HIGH))
    notifications.notify(
      MORNING_TAG,
      morning.date.hashCode(),
      NotificationCompat
        .Builder(context, CHANNEL_ID)
        .setSmallIcon(R.drawable.ic_pinkie_notice)
        .setContentTitle(morning.title)
        .setContentText(morning.text)
        .setStyle(NotificationCompat.BigTextStyle().bigText(morning.text))
        .setCategory(NotificationCompat.CATEGORY_REMINDER)
        .setContentIntent(PendingIntent.getActivity(context, 6, openTimetable(context), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
        .setAutoCancel(true)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setTimeoutAfter(Duration.between(now, firstStart).toMillis().coerceAtLeast(60_000))
        .build(),
    )
  }

  private fun show(
    lesson: Lesson,
    now: LocalDateTime,
  ) {
    if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
    notifications.createNotificationChannel(NotificationChannel(CHANNEL_ID, "上课提醒", NotificationManager.IMPORTANCE_HIGH))
    notifications.notify(
      TAG,
      lesson.key.hashCode(),
      NotificationCompat
        .Builder(context, CHANNEL_ID)
        .setSmallIcon(R.drawable.ic_pinkie_notice)
        .setContentTitle(lesson.reminderTitle())
        .setContentText(lesson.reminderText())
        .setCategory(NotificationCompat.CATEGORY_REMINDER)
        .setContentIntent(PendingIntent.getActivity(context, 4, openTimetable(context), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
        .setAutoCancel(true)
        // A class and its room are worth reading on the way, without unlocking.
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setTimeoutAfter(Duration.between(now, lesson.endsAt ?: lesson.startsAt ?: now).toMillis().coerceAtLeast(60_000))
        .build(),
    )
  }
}

internal fun Lesson.reminderTitle(): String = listOfNotNull(start?.toString(), room.takeIf { it.isNotBlank() }).joinToString(" · ")

internal fun Lesson.reminderText(): String = listOf(course.name, course.teacher).filter { it.isNotBlank() }.joinToString(" · ")

/** The alarm itself, and everything that loses or shifts alarms: a restart, an update, a changed clock. */
class ClassReminderReceiver : BroadcastReceiver() {
  override fun onReceive(
    context: Context,
    intent: Intent,
  ) {
    val pending = goAsync()
    val app = context.applicationContext as NodeApp
    thread {
      try {
        app.classReminders.run()
        if (app.schools.last != null) {
          SchoolWatchJob.keep(app)
          // The alarm for a class: the room may have changed since the last look.
          if (intent.action == null) SchoolWatchJob.now(app)
        } else {
          app.schoolWatch.weekAhead()
        }
      } finally {
        pending.finish()
      }
    }
  }
}
