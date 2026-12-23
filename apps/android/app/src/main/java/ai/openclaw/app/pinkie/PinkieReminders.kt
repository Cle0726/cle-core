package ai.openclaw.app.pinkie

import ai.openclaw.app.NodeRuntime
import ai.openclaw.app.R
import ai.openclaw.app.mainActivityPendingIntent
import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

/**
 * Tells the user that a task finished or that the computer is waiting for a yes or no.
 * Runs inside the connection's foreground service, which is what keeps it alive in the background.
 */
class PinkieReminders(
  private val context: Context,
  private val link: PinkieLink,
  private val runtime: NodeRuntime,
) {
  private companion object {
    const val CHANNEL_ID = "pinkie.reminders"
    const val POLL_MS = 60_000L
    const val APPROVAL_TAG = "approval"
    const val EVENT_TAG = "event"
  }

  private val manager = context.getSystemService(NotificationManager::class.java)

  suspend fun run() =
    coroutineScope {
      manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, "碧琪提醒", NotificationManager.IMPORTANCE_HIGH))
      launch { watchApprovals() }
      while (true) {
        if (link.session.value != null) {
          val events =
            try {
              link.newEvents()
            } catch (_: PinkieException) {
              emptyList()
            }
          // On screen the conversation already shows the result.
          if (!runtime.isForeground.value) events.forEach { show(EVENT_TAG, it.seq.hashCode(), it.title, it.body) }
        }
        delay(POLL_MS)
      }
    }

  private suspend fun watchApprovals() {
    var shown = emptySet<String>()
    combine(runtime.execApprovals, runtime.isForeground) { approvals, foreground -> if (foreground) emptyList() else approvals }
      .collect { waiting ->
        val now = waiting.map { it.id }.toSet()
        waiting.filter { it.id !in shown }.forEach { show(APPROVAL_TAG, it.id.hashCode(), "碧琪在等你确认", it.commandPreview ?: it.commandText) }
        // Answered elsewhere, expired, or the app is open: the notification has done its job.
        (shown - now).forEach { manager.cancel(APPROVAL_TAG, it.hashCode()) }
        shown = now
      }
  }

  private fun show(
    tag: String,
    id: Int,
    title: String,
    text: String,
  ) {
    if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED && android.os.Build.VERSION.SDK_INT >= 33) return
    manager.notify(
      tag,
      id,
      NotificationCompat
        .Builder(context, CHANNEL_ID)
        .setSmallIcon(R.mipmap.ic_launcher)
        .setContentTitle(title)
        .setContentText(text.take(120))
        .setContentIntent(mainActivityPendingIntent(context, requestCode = 3))
        .setAutoCancel(true)
        // Commands can contain private paths or names; keep them off the lock screen.
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .build(),
    )
  }
}
