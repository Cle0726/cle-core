package ai.openclaw.app.pinkie

import ai.openclaw.app.NodeApp
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Looks for reminders every quarter of an hour when nothing else is watching: after a restart, or after the
 * system has closed the app. While the connection's foreground service runs, that looks once a minute instead.
 */
class ReminderCheckJob : JobService() {
  companion object {
    private const val ID = 41_011
    private const val EVERY_MS = 15 * 60_000L

    fun keep(context: Context) {
      val jobs = context.getSystemService(JobScheduler::class.java)
      if (jobs.getPendingJob(ID) != null) return
      jobs.schedule(
        JobInfo
          .Builder(ID, ComponentName(context, ReminderCheckJob::class.java))
          .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
          .setPeriodic(EVERY_MS)
          .setPersisted(true)
          .build(),
      )
    }
  }

  private val scope: CoroutineScope = MainScope()
  private var running: Job? = null

  override fun onStartJob(params: JobParameters): Boolean {
    if (PinkieReminders.watching) return false
    val app = application as NodeApp
    running =
      scope.launch {
        try {
          lookForReminders(app, app.pinkie)
        } finally {
          jobFinished(params, false)
        }
      }
    return true
  }

  override fun onStopJob(params: JobParameters): Boolean {
    running?.cancel()
    return false
  }

  override fun onDestroy() {
    scope.cancel()
    super.onDestroy()
  }
}

/** Shows what arrived since this phone last looked. Signed out or offline, there is nothing to show. */
internal suspend fun lookForReminders(
  context: Context,
  link: PinkieLink,
) {
  val events =
    try {
      link.newEvents()
    } catch (_: PinkieException) {
      return
    }
  events.forEach { showReminder(context, PinkieReminders.EVENT_TAG, it.seq.hashCode(), it.title, it.body) }
}
