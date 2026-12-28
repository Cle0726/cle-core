package ai.openclaw.app.pinkie.timetable

import ai.openclaw.app.MainActivity
import ai.openclaw.app.NodeApp
import ai.openclaw.app.R
import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.view.View
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.time.LocalDate
import java.time.LocalTime

data class SchoolStatus(
  /** Last time the school answered, in epoch milliseconds; 0 when never. */
  val checkedAt: Long = 0L,
  val checking: Boolean = false,
  val lostSignIn: Boolean = false,
)

/**
 * Looks at the school's site by itself, signs in again when the school has forgotten the user, and tells the user
 * what changed: a class moved, called off, another room, or a message from the school.
 */
class SchoolWatch(
  private val app: NodeApp,
  private val memory: SchoolMemory,
  private val store: TimetableStore,
  private val reader: NoticeReader,
) {
  private companion object {
    const val CHANNEL_ID = "pinkie.school"
    const val TAG = "school"
    const val VISIT_MS = 90_000L
    const val FRESH_MS = 5 * 60_000L
    const val MANY = 4
  }

  private enum class Visit { Read, SignIn, Nothing }

  private val busy = Mutex()
  private val _status = MutableStateFlow(SchoolStatus(memory.checkedAt, lostSignIn = memory.lostSignIn))
  val status: StateFlow<SchoolStatus> = _status.asStateFlow()

  /** After an import by hand: everything there is known to the user, and watching begins. */
  fun begin(
    school: LastSchool,
    notices: List<String>,
  ) {
    memory.last = school
    memory.untold(notices)
    settle(read = true)
    SchoolWatchJob.keep(app)
  }

  suspend fun check(now: Boolean = false) {
    val last = memory.last ?: return
    if (!busy.tryLock()) return
    try {
      if (!now && System.currentTimeMillis() - memory.checkedAt < FRESH_MS) return
      _status.value = _status.value.copy(checking = true)
      val old = store.state.value
      val answers = last.answers.toMutableMap()
      var notices = emptyList<String>()
      val visit = withContext(Dispatchers.Main) { withTimeoutOrNull(VISIT_MS) { visit(last, old.school, answers) { notices = it } } } ?: Visit.Nothing
      when (visit) {
        Visit.Read -> {
          val changes = changesBetween(old, store.state.value, LocalDate.now())
          settle(read = true)
          tell(changes, memory.untold(notices))
        }
        Visit.SignIn -> {
          if (!memory.lostSignIn) show("signin".hashCode(), "教务系统要重新登录", "登录后课表继续自动更新")
          memory.signInLost()
          settle(read = false)
        }
        Visit.Nothing -> settle(read = false)
      }
    } finally {
      _status.value = _status.value.copy(checking = false)
      busy.unlock()
    }
  }

  private fun settle(read: Boolean) {
    if (read) memory.checked(System.currentTimeMillis())
    _status.value = SchoolStatus(memory.checkedAt, lostSignIn = memory.lostSignIn)
  }

  private suspend fun visit(
    last: LastSchool,
    school: String,
    answers: MutableMap<String, String>,
    onNotices: (List<String>) -> Unit,
  ): Visit {
    val scripts = SchoolScripts(app.assets)
    val adapter = scripts.schools().firstNotNullOfOrNull { one -> one.adapters.firstOrNull { it.script == last.script } } ?: return Visit.Nothing
    val page = SchoolPage(app)
    val signIn = SchoolVisit(memory)
    val importing = TimetableImport(school, store, answers) { page.view.evaluateJavascript(it, null) }
    val ended = CompletableDeferred<Visit>()
    // The script for any page of the system need not be at the page the user was on.
    var there = last.page.isBlank() || adapter.readsAnywhere
    try {
      if (!page.listens) return Visit.Nothing
      // Pages lay themselves out only for a window with a size.
      page.view.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(2000, View.MeasureSpec.EXACTLY))
      page.view.layout(0, 0, 1080, 2000)
      page.view.onResume()
      page.listen(scripts.signIn()) { origin, message ->
        importing.receive(message)
        signIn.receive(origin, message)?.let { page.view.evaluateJavascript(it, null) }
        when (pageSays(message)) {
          "form" -> if (signIn.stuck) ended.complete(Visit.SignIn)
          "qr" -> ended.complete(Visit.SignIn)
          "clear" ->
            if (there) {
              importing.begin(TimetableImport.Asking.Nothing)
              page.view.evaluateJavascript(scripts.runnable(adapter), null)
            } else {
              there = true
              page.go(last.page)
            }
        }
      }
      if (last.desktop) page.switchAgent()
      page.go(last.address)
      return withWatch(importing, ended)
    } finally {
      onNotices(importing.notices)
      page.trust(false)
      page.view.stopLoading()
      page.view.destroy()
    }
  }

  private suspend fun withWatch(
    importing: TimetableImport,
    ended: CompletableDeferred<Visit>,
  ): Visit {
    val scope = MainScope()
    val reading: Job =
      scope.launch {
        importing.state.first { it.finished }
        ended.complete(Visit.Read)
      }
    try {
      return ended.await()
    } finally {
      reading.cancel()
    }
  }

  private suspend fun tell(
    changes: List<LessonChange>,
    notices: List<String>,
  ) {
    if (changes.size > MANY) {
      show("changes".hashCode(), "课表有 ${changes.size} 处变动", changes.take(MANY).joinToString("\n") { "${it.title} ${it.text}" })
    } else {
      changes.forEach { show(it.hashCode(), it.title, it.text) }
    }
    // The timetable already said it.
    val rest = notices.filter { notice -> changes.none { it.course.isNotBlank() && it.course in notice } }
    if (rest.isEmpty()) return
    val table = store.state.value
    val names = table.courses.map { it.name }
    reader.read(rest, names.distinct()).forEach { show(it.hashCode(), it.title, it.text) }
  }

  private fun show(
    id: Int,
    title: String,
    text: String,
  ) {
    if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(app, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
    val manager = app.getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, "调课和学校通知", NotificationManager.IMPORTANCE_HIGH))
    manager.notify(
      TAG,
      id,
      NotificationCompat
        .Builder(app, CHANNEL_ID)
        .setSmallIcon(R.drawable.ic_pinkie_notice)
        .setContentTitle(title)
        .setContentText(text)
        .setStyle(NotificationCompat.BigTextStyle().bigText(text))
        .setCategory(NotificationCompat.CATEGORY_REMINDER)
        .setContentIntent(PendingIntent.getActivity(app, 5, openTimetable(app), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
        .setAutoCancel(true)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .build(),
    )
  }
}

/** Every half hour while people are awake, with a network, also after a restart. */
class SchoolWatchJob : JobService() {
  companion object {
    private const val REGULAR = 41_001
    private const val ONCE = 41_002
    private const val EVERY_MS = 30 * 60_000L

    fun keep(context: Context) {
      val jobs = context.getSystemService(JobScheduler::class.java)
      if (jobs.getPendingJob(REGULAR) != null) return
      jobs.schedule(job(context, REGULAR).setPeriodic(EVERY_MS).setPersisted(true).build())
    }

    fun now(context: Context) {
      context.getSystemService(JobScheduler::class.java).schedule(job(context, ONCE).setExpedited(true).build())
    }

    private fun job(
      context: Context,
      id: Int,
    ) = JobInfo.Builder(id, ComponentName(context, SchoolWatchJob::class.java)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
  }

  private val scope: CoroutineScope = MainScope()
  private val running = mutableMapOf<Int, Job>()

  override fun onStartJob(params: JobParameters): Boolean {
    if (params.jobId == REGULAR && LocalTime.now().hour !in 6..22) return false
    val app = application as NodeApp
    running[params.jobId] =
      scope.launch {
        try {
          app.schoolWatch.check(now = params.jobId == ONCE)
        } finally {
          jobFinished(params, false)
        }
      }
    return true
  }

  override fun onStopJob(params: JobParameters): Boolean {
    running.remove(params.jobId)?.cancel()
    return false
  }

  override fun onDestroy() {
    scope.cancel()
    super.onDestroy()
  }
}

internal fun openTimetable(context: Context): Intent =
  Intent(context, MainActivity::class.java).apply {
    action = ACTION_OPEN_TIMETABLE
    flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
  }
