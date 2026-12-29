package ai.openclaw.app.pinkie.update

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.os.Build
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException

private const val ACTION_STATUS = "cv.cle0726.pinkie.INSTALL_STATUS"

/** Installs through the system's installer; the user confirms in the system's own dialog. */
internal class SystemInstaller(
  private val context: Context,
) : Installer {
  private var waiting: ((UpdateProblem?) -> Unit)? = null

  /** The session being waited for. Dropping an older one answers too, and that answer is not about this one. */
  @Volatile
  private var current = 0

  /** The system's question about the session being waited for, so it can be shown again. */
  private var asking: Intent? = null

  private val receiver =
    object : BroadcastReceiver() {
      override fun onReceive(
        context: Context,
        intent: Intent,
      ) {
        if (intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, current) != current) return
        when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
          PackageInstaller.STATUS_PENDING_USER_ACTION -> confirm(intent)
          else -> finish(problemOf(status))
        }
      }
    }

  private var listening = false

  override fun permitted(): Boolean = context.packageManager.canRequestPackageInstalls()

  override fun askPermission() {
    context.startActivity(
      Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, "package:${context.packageName}".toUri())
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
  }

  override suspend fun install(
    apk: File,
    onResult: (UpdateProblem?) -> Unit,
  ) {
    waiting = onResult
    if (!listening) {
      ContextCompat.registerReceiver(context, receiver, IntentFilter(ACTION_STATUS), ContextCompat.RECEIVER_NOT_EXPORTED)
      listening = true
    }
    // Asked again while the system is still waiting: show the same question. A second session would leave
    // the old dialog in front, where neither button does anything any more.
    val question = asking
    if (question != null && context.packageManager.packageInstaller.getSessionInfo(current) != null) {
      context.startActivity(question)
      return
    }
    asking = null
    try {
      withContext(Dispatchers.IO) { commit(apk) }
    } catch (_: IOException) {
      finish(if (apk.parentFile?.usableSpace?.let { it < apk.length() } == true) UpdateProblem.NO_SPACE else UpdateProblem.INSTALL_FAILED)
    } catch (_: SecurityException) {
      finish(UpdateProblem.INSTALL_BLOCKED)
    }
  }

  private fun commit(apk: File) {
    val installer = context.packageManager.packageInstaller
    // A dialog the user walked away from leaves its session behind.
    current = 0
    installer.mySessions.forEach { runCatching { installer.abandonSession(it.sessionId) } }
    val params =
      PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
        setAppPackageName(context.packageName)
        setSize(apk.length())
        setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
      }
    val id = installer.createSession(params)
    current = id
    installer.openSession(id).use { session ->
      session.openWrite("base.apk", 0, apk.length()).use { out ->
        apk.inputStream().use { it.copyTo(out) }
        session.fsync(out)
      }
      // Mutable so the system can fill in the result; it names this package, so nobody else receives it.
      val answer =
        PendingIntent.getBroadcast(
          context,
          id,
          Intent(ACTION_STATUS).setPackage(context.packageName),
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
        )
      session.commit(answer.intentSender)
    }
  }

  private fun confirm(result: Intent) {
    val dialog =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        result.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
      } else {
        @Suppress("DEPRECATION")
        result.getParcelableExtra(Intent.EXTRA_INTENT)
      }
    if (dialog == null) {
      finish(UpdateProblem.INSTALL_FAILED)
      return
    }
    dialog.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    // One left over from before the app was restarted looks the same to the system, which would only bring
    // that one forward instead of asking about this session.
    dialog.identifier = "session-$current"
    asking = dialog
    context.startActivity(dialog)
  }

  private fun finish(problem: UpdateProblem?) {
    asking = null
    waiting?.invoke(problem)
  }
}

internal fun problemOf(status: Int): UpdateProblem? =
  when (status) {
    PackageInstaller.STATUS_SUCCESS -> null
    PackageInstaller.STATUS_FAILURE_ABORTED -> UpdateProblem.INSTALL_ABORTED
    PackageInstaller.STATUS_FAILURE_BLOCKED -> UpdateProblem.INSTALL_BLOCKED
    PackageInstaller.STATUS_FAILURE_CONFLICT -> UpdateProblem.INSTALL_CONFLICT
    PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> UpdateProblem.INSTALL_UNSUPPORTED
    PackageInstaller.STATUS_FAILURE_INVALID -> UpdateProblem.INSTALL_INVALID
    PackageInstaller.STATUS_FAILURE_STORAGE -> UpdateProblem.NO_SPACE
    else -> UpdateProblem.INSTALL_FAILED
  }
