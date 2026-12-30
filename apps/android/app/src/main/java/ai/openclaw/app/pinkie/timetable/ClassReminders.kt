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
    const val LAST = "last"
  }

  private val alarms = context.getSystemService(AlarmManager::class.java)
  private val notifications = context.getSystemService(NotificationManager::class.java)
  private val seen = context.getSharedPreferences("pinkie.classes", Context.MODE_PRIVATE)

  /** Shows what is due, then waits for the next class. */
  @Synchronized
  fun run(now: LocalDateTime = LocalDateTime.now()) {
    val last = seen.getString(LAST, null)?.let { runCatching { LocalDateTime.parse(it) }.getOrNull() }
    // A clock set back would otherwise silence everything until the old time returns.
    timetable().due(last?.takeIf { !it.isAfter(now) }, now).forEach { show(it, now) }
    seen.edit { putString(LAST, now.toString()) }
    schedule(now)
    (context.applicationContext as? NodeApp)?.schoolWatch?.catchUp()
  }

  fun schedule(now: LocalDateTime = LocalDateTime.now()) {
    val intent = PendingIntent.getBroadcast(context, 0, Intent(context, ClassReminderReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    // Also wakes when this week's classes are over, to look at next week.
    val week = timetable().weekAhead(now.toLocalDate())?.at?.takeIf { it.isAfter(now) }
    val next = listOfNotNull(timetable().nextReminder(now), week).minOrNull()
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
