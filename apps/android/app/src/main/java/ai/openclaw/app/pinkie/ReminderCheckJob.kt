package ai.openclaw.app.pinkie

import android.app.job.JobParameters
import android.app.job.JobService
import android.content.Context

class ReminderCheckJob : JobService() {
  companion object {
    fun keep(context: Context) = Unit
  }

  override fun onStartJob(params: JobParameters): Boolean = false

  override fun onStopJob(params: JobParameters): Boolean = false
}

internal suspend fun lookForReminders(
  context: Context,
  link: PinkieLink,
) = Unit
