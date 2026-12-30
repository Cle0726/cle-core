package ai.openclaw.app

import ai.openclaw.app.pinkie.PinkieReminders
import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

/** Foreground service that keeps the Android node connection and voice capture visible to the OS. */
class NodeForegroundService : Service() {
  private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
  private var notificationJob: Job? = null
  private var voiceCaptureMode = VoiceCaptureMode.Off
  private var foregroundStartedTypes: Int? = null

  override fun onCreate() {
    super.onCreate()
    ensureChannel()
    val initial = buildNotification(title = "Pinkie", text = "正在连接电脑")
    if (!startForegroundWithTypes(notification = initial)) {
      stopSelf()
      return
    }

    val runtime = (application as NodeApp).peekRuntime()
    if (runtime == null) {
      stopSelf()
      return
    }
    scope.launch {
      try {
        PinkieReminders(this@NodeForegroundService, (application as NodeApp).pinkie, (application as NodeApp).pinkieCards, runtime).run()
      } catch (e: CancellationException) {
        throw e
      } catch (e: Exception) {
        Log.w("NodeForegroundService", "PinkieReminders stopped: ${e.javaClass.simpleName}: ${e.message}")
      }
    }
    // Keep the connection tuple atomic, then split connection and capture work so notification text
    // can update without restarting runtime-owned connection work.
    notificationJob =
      scope.launch {
        combine(
          combine(
            runtime.gatewayConnectionDisplay,
            runtime.serverName,
            runtime.voiceCaptureMode,
            runtime.locationMode,
          ) { connection, server, mode, _ ->
            VoiceNotificationBase(
              status = connection.statusText,
              server = server,
              connected = connection.isConnected,
              mode = mode,
            )
          },
          combine(
            runtime.micEnabled,
            runtime.micIsListening,
            runtime.talkModeListening,
            runtime.talkModeSpeaking,
          ) { micEnabled, micListening, talkListening, talkSpeaking ->
            VoiceNotificationCapture(
              micEnabled = micEnabled,
              micListening = micListening,
              talkListening = talkListening,
              talkSpeaking = talkSpeaking,
            )
          },
        ) { base, capture ->
          VoiceNotificationState(base = base, capture = capture)
        }.collect { state ->
          voiceCaptureMode = state.mode
          val title =
            when {
              state.connected && state.mode == VoiceCaptureMode.TalkMode -> "Pinkie · 正在通话"
              else -> "Pinkie"
            }
          val text =
            (if (state.connected) "已连上电脑" else "正在连接电脑") +
              voiceNotificationSuffix(
                mode = state.mode,
                manualMicEnabled = state.capture.micEnabled,
                manualMicListening = state.capture.micListening,
                talkListening = state.capture.talkListening,
                talkSpeaking = state.capture.talkSpeaking,
              )

          startForegroundWithTypes(
            notification = buildNotification(title = title, text = text),
          )
        }
      }
  }

  override fun onStartCommand(
    intent: Intent?,
    flags: Int,
    startId: Int,
  ): Int {
    when (intent?.action) {
      ACTION_STOP -> {
        (application as NodeApp).peekRuntime()?.disconnect()
        stopSelf()
        return START_NOT_STICKY
      }
      ACTION_SET_VOICE_CAPTURE_MODE -> {
        voiceCaptureMode = intent.getStringExtra(EXTRA_VOICE_CAPTURE_MODE).toVoiceCaptureMode()
        startForegroundWithTypes(
          notification =
            buildNotification(
              title = "Pinkie",
              text = if (voiceCaptureMode == VoiceCaptureMode.TalkMode) "正在通话" else "已连上电脑",
            ),
        )
      }
    }
    // Keep running; connection is managed by NodeRuntime (auto-reconnect + manual).
    return START_STICKY
  }

  override fun onDestroy() {
    notificationJob?.cancel()
    scope.cancel()
    super.onDestroy()
  }

  override fun onBind(intent: Intent?) = null

  private fun ensureChannel() {
    val mgr = getSystemService(NotificationManager::class.java)
    val channel =
      NotificationChannel(
        CHANNEL_ID,
        "连接状态",
        NotificationManager.IMPORTANCE_LOW,
      ).apply {
        setShowBadge(false)
      }
    mgr.createNotificationChannel(channel)
  }

  private fun buildNotification(
    title: String,
    text: String,
  ): Notification {
    val launchPending = mainActivityPendingIntent(this, requestCode = 1)
    val visibleText = text + backgroundLocationNotificationSuffix(isBackgroundLocationActive())

    val stopIntent = Intent(this, NodeForegroundService::class.java).setAction(ACTION_STOP)
    val stopPending =
      PendingIntent.getService(
        this,
        2,
        stopIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

    return NotificationCompat
      .Builder(this, CHANNEL_ID)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle(title)
      .setContentText(visibleText)
      .setContentIntent(launchPending)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .addAction(0, "断开", stopPending)
      .build()
  }

  private fun startForegroundWithTypes(notification: Notification): Boolean {
    val serviceTypes =
      foregroundServiceTypes(
        voiceMode = voiceCaptureMode,
        backgroundLocationActive = isBackgroundLocationActive(),
      )
    if (foregroundStartedTypes == serviceTypes) {
      runCatching { getSystemService(NotificationManager::class.java)?.notify(NOTIFICATION_ID, notification) }
      return true
    }
    return try {
      ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, serviceTypes)
      foregroundStartedTypes = serviceTypes
      true
    } catch (err: RuntimeException) {
      Log.w("NodeForegroundService", "startForeground failed (types=$serviceTypes): ${err.javaClass.simpleName}: ${err.message}")
      false
    }
  }

  private fun isBackgroundLocationActive(): Boolean {
    if (!SensitiveFeatureConfig.backgroundLocationEnabled) return false
    if ((application as NodeApp).prefs.locationMode.value != LocationMode.Always) return false
    val fineGranted =
      ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) ==
        PackageManager.PERMISSION_GRANTED
    val coarseGranted =
      ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) ==
        PackageManager.PERMISSION_GRANTED
    val backgroundGranted =
      ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_BACKGROUND_LOCATION) ==
        PackageManager.PERMISSION_GRANTED
    return (fineGranted || coarseGranted) && backgroundGranted
  }

  companion object {
    private const val CHANNEL_ID = "connection"
    private const val NOTIFICATION_ID = 1

    private const val ACTION_STOP = "ai.openclaw.app.action.STOP"
    private const val ACTION_SET_VOICE_CAPTURE_MODE = "ai.openclaw.app.action.SET_VOICE_CAPTURE_MODE"
    private const val EXTRA_VOICE_CAPTURE_MODE = "ai.openclaw.app.extra.VOICE_CAPTURE_MODE"

    fun start(context: Context) {
      val intent = Intent(context, NodeForegroundService::class.java)
      try {
        context.startForegroundService(intent)
      } catch (err: RuntimeException) {
        Log.w("NodeForegroundService", "startForegroundService failed: ${err.javaClass.simpleName}: ${err.message}")
      }
    }

    fun stop(context: Context) {
      val intent = Intent(context, NodeForegroundService::class.java).setAction(ACTION_STOP)
      try {
        context.startService(intent)
      } catch (err: RuntimeException) {
        Log.w("NodeForegroundService", "stopService failed: ${err.javaClass.simpleName}: ${err.message}")
      }
    }

    fun setVoiceCaptureMode(
      context: Context,
      mode: VoiceCaptureMode,
    ) {
      val intent =
        Intent(context, NodeForegroundService::class.java)
          .setAction(ACTION_SET_VOICE_CAPTURE_MODE)
          .putExtra(EXTRA_VOICE_CAPTURE_MODE, mode.name)
      try {
        if (mode == VoiceCaptureMode.TalkMode) {
          // Microphone foreground service type must be declared before Talk capture starts.
          ContextCompat.startForegroundService(context, intent)
        } else {
          context.startService(intent)
        }
      } catch (err: RuntimeException) {
        Log.w("NodeForegroundService", "setVoiceCaptureMode failed: ${err.javaClass.simpleName}: ${err.message}")
      }
    }
  }
}

internal fun foregroundServiceTypes(
  voiceMode: VoiceCaptureMode,
  backgroundLocationActive: Boolean,
): Int {
  val base = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
  val voiceTypes =
    when (voiceMode) {
      VoiceCaptureMode.Off -> base
      VoiceCaptureMode.ManualMic,
      VoiceCaptureMode.TalkMode,
      -> base or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
    }
  return if (backgroundLocationActive) {
    voiceTypes or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
  } else {
    voiceTypes
  }
}

internal fun backgroundLocationNotificationSuffix(active: Boolean): String =
  if (active) {
    " · Location: Always"
  } else {
    ""
  }

internal fun voiceNotificationSuffix(
  mode: VoiceCaptureMode,
  manualMicEnabled: Boolean,
  manualMicListening: Boolean,
  talkListening: Boolean,
  talkSpeaking: Boolean,
): String =
  when (mode) {
    VoiceCaptureMode.TalkMode ->
      when {
        talkSpeaking -> " · Talk: Speaking"
        talkListening -> " · Talk: Listening"
        else -> " · Talk: On"
      }
    VoiceCaptureMode.ManualMic ->
      if (manualMicEnabled) {
        if (manualMicListening) " · Mic: Listening" else " · Mic: Pending"
      } else {
        ""
      }
    VoiceCaptureMode.Off -> ""
  }

private fun String?.toVoiceCaptureMode(): VoiceCaptureMode =
  VoiceCaptureMode.entries.firstOrNull {
    it.name == this
  } ?: VoiceCaptureMode.Off

/** Connection fields that drive foreground notification title/body text. */
private data class VoiceNotificationBase(
  val status: String,
  val server: String?,
  val connected: Boolean,
  val mode: VoiceCaptureMode,
)

/** Voice capture fields that affect foreground-service type and suffix. */
private data class VoiceNotificationCapture(
  val micEnabled: Boolean,
  val micListening: Boolean,
  val talkListening: Boolean,
  val talkSpeaking: Boolean,
)

/** Aggregated notification state from runtime flows. */
private data class VoiceNotificationState(
  val base: VoiceNotificationBase,
  val capture: VoiceNotificationCapture,
) {
  val status: String
    get() = base.status
  val server: String?
    get() = base.server
  val connected: Boolean
    get() = base.connected
  val mode: VoiceCaptureMode
    get() = base.mode
}
