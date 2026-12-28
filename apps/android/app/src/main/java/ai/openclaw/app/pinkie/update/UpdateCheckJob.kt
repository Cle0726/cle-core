package ai.openclaw.app.pinkie.update

import ai.openclaw.app.BuildConfig
import ai.openclaw.app.R
import ai.openclaw.app.mainActivityPendingIntent
import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

private const val CHANNEL_ID = "pinkie.update"
private const val NOTICE_ID = 41_021

/** Looks for a new version about once a day, also while the app is closed (not after a force stop). */
class UpdateCheckJob : JobService() {
  companion object {
    private const val ID = 41_021
    private const val EVERY_MS = 24 * 60 * 60_000L

    fun keep(context: Context) {
      val jobs = context.getSystemService(JobScheduler::class.java)
      if (jobs.getPendingJob(ID) != null) return
      jobs.schedule(
        JobInfo
          .Builder(ID, ComponentName(context, UpdateCheckJob::class.java))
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
    val updater = PhoneUpdater.of(this)
    running =
      scope.launch {
        try {
          updater.check(manual = false).join()
          updater.claimNotice()?.let { notifyUpdate(this@UpdateCheckJob, it) }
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

/**
 * The system closes the app to replace it and may not reopen it, so the new version says it is there.
 */
class UpdatedReceiver : BroadcastReceiver() {
  override fun onReceive(
    context: Context,
    intent: Intent,
  ) {
    if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED || !PhoneUpdater.of(context).justUpdated()) return
    postUpdateNotice(context, "Pinkie 已更新到 ${BuildConfig.VERSION_NAME}", "点这里打开")
  }
}

internal fun notifyUpdate(
  context: Context,
  update: PhoneUpdate,
) {
  postUpdateNotice(context, "Pinkie 有新版本 ${update.version}", update.notes.firstOrNull() ?: "点开更新")
}

private fun postUpdateNotice(
  context: Context,
  title: String,
  text: String,
) {
  if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
  val manager = context.getSystemService(NotificationManager::class.java)
  manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, "应用更新", NotificationManager.IMPORTANCE_DEFAULT))
  manager.notify(
    NOTICE_ID,
    NotificationCompat
      .Builder(context, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_pinkie_notice)
      .setContentTitle(title)
      .setContentText(text)
      .setContentIntent(mainActivityPendingIntent(context, requestCode = NOTICE_ID))
      .setAutoCancel(true)
      .build(),
  )
}
