package ai.openclaw.app.pinkie

import ai.openclaw.app.NodeRuntime
import ai.openclaw.app.R
import ai.openclaw.app.mainActivityPendingIntent
import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.job
import kotlinx.coroutines.launch

/**
 * Tells the user that a task finished or that the computer is waiting for a yes or no.
 * Runs inside the connection's foreground service, which is what keeps it alive in the background.
 */
class PinkieReminders(
  private val context: Context,
  private val link: PinkieLink,
  private val cards: PinkieCards,
  private val runtime: NodeRuntime,
) {
  companion object {
    private const val POLL_MS = 60_000L
    private const val APPROVAL_TAG = "approval"
    private const val CARD_TAG = "card"
    internal const val EVENT_TAG = "event"

    /** True while the connection's foreground service is looking once a minute. */
    @Volatile
    var watching = false
      private set
  }

  private val manager = context.getSystemService(NotificationManager::class.java)

  suspend fun run() =
    coroutineScope {
      watching = true
      coroutineContext.job.invokeOnCompletion { watching = false }
      launch { watchApprovals() }
      launch { watchCards() }
      while (true) {
        if (link.session.value != null) {
          // For after a restart, or after the system has closed the app.
          runCatching { ReminderCheckJob.keep(context) }
          val events =
            try {
              link.newEvents()
            } catch (e: CancellationException) {
              throw e
            } catch (_: Exception) {
              emptyList()
            }
          // On screen the conversation already shows the result.
          if (!runtime.isForeground.value) {
            val (waiting, finished) = events.partition { it.kind == "approval" }
            finished.forEach { runCatching { show(EVENT_TAG, it.seq.hashCode(), it.title, it.body) } }
            // The server only knows that something is waiting; the words come from the computer itself.
            if (waiting.isNotEmpty() && !loadCards()) waiting.last().let { runCatching { show(EVENT_TAG, it.seq.hashCode(), it.title, it.body) } }
          }
        }
        delay(POLL_MS)
      }
    }

  private suspend fun loadCards(): Boolean =
    try {
      cards.refresh()
      true
    } catch (e: CancellationException) {
      throw e
    } catch (_: Exception) {
      // Not connected to the computer right now or unexpected card payload.
      false
    }

  private suspend fun watchCards() {
    var shown = emptySet<String>()
    combine(cards.waiting, runtime.isForeground) { waiting, foreground -> if (foreground) emptyList() else waiting }
      .collect { waiting ->
        val now = waiting.map { it.id }.toSet()
        waiting.filter { it.id !in shown }.forEach { runCatching { show(CARD_TAG, it.id.hashCode(), it.reminderTitle(), it.title.ifBlank { it.body }) } }
        (shown - now).forEach { runCatching { manager.cancel(CARD_TAG, it.hashCode()) } }
        shown = now
      }
  }

  private fun PinkieCard.reminderTitle() =
    when {
      isNotice -> "Pinkie 告诉你"
      isQuestion -> "Pinkie 想问你"
      else -> "Pinkie 在等你确认"
    }

  private suspend fun watchApprovals() {
    var shown = emptySet<String>()
    combine(runtime.execApprovals, runtime.isForeground) { approvals, foreground -> if (foreground) emptyList() else approvals }
      .collect { waiting ->
        val now = waiting.map { it.id }.toSet()
        waiting.filter { it.id !in shown }.forEach { runCatching { show(APPROVAL_TAG, it.id.hashCode(), "Pinkie 在等你确认", it.commandPreview ?: it.commandText) } }
        // Answered elsewhere, expired, or the app is open: the notification has done its job.
        (shown - now).forEach { runCatching { manager.cancel(APPROVAL_TAG, it.hashCode()) } }
        shown = now
      }
  }

  private fun show(
    tag: String,
    id: Int,
    title: String,
    text: String,
  ) = showReminder(context, tag, id, title, text)
}

private const val CHANNEL_ID = "pinkie.reminders"

internal fun showReminder(
  context: Context,
  tag: String,
  id: Int,
  title: String,
  text: String,
) {
  if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED && android.os.Build.VERSION.SDK_INT >= 33) return
  val manager = context.getSystemService(NotificationManager::class.java)
  manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, "Pinkie 提醒", NotificationManager.IMPORTANCE_HIGH))
  manager.notify(
    tag,
    id,
    NotificationCompat
      .Builder(context, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_pinkie_notice)
      .setLargeIcon(BitmapFactory.decodeResource(context.resources, R.drawable.pinkie_portrait, BitmapFactory.Options().apply { inSampleSize = 4 }))
      .setContentTitle(title)
      .setContentText(text.take(120))
      .setContentIntent(mainActivityPendingIntent(context, requestCode = 3))
      .setAutoCancel(true)
      // Commands can contain private paths or names; keep them off the lock screen.
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .build(),
  )
}
