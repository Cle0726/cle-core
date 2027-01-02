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
import java.io.IOException
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime

data class SchoolStatus(
  /** Last time the school answered, in epoch milliseconds; 0 when never. */
  val checkedAt: Long = 0L,
  val checking: Boolean = false,
  val lostSignIn: Boolean = false,
  /** The school's page reads differently now and waits for the user to look. */
  val changed: Boolean = false,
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

    /** A page the model reads takes longer. */
    const val MODEL_VISIT_MS = 150_000L
    const val FRESH_MS = 5 * 60_000L
    const val MANY = 4

    /** After the model did not answer, a look by itself leaves it alone this long. */
    const val REST_MS = 6 * 60 * 60_000L
    const val STALE_MS = 30 * 60_000L
  }

  private enum class Visit { Read, Same, SignIn, Nothing }

  private val busy = Mutex()

  @Volatile private var abortVisit: (() -> Unit)? = null

  private val _status = MutableStateFlow(SchoolStatus(memory.checkedAt, lostSignIn = memory.lostSignIn, changed = memory.changed))
  val status: StateFlow<SchoolStatus> = _status.asStateFlow()

  /** Records a school platform right after sign-in so scheduled background updates still work. */
  fun rememberSignedInSite(school: LastSchool) {
    if (!memory.keep || !school.address.startsWith("http")) return
    if (isSearchEngineUrl(school.address) || (school.page.isNotBlank() && isSearchEngineUrl(school.page))) return
    if (memory.last != school) {
      memory.last = school
      SchoolWatchJob.keep(app)
      app.classReminders.schedule()
    }
  }

  /** Saves the logged-in school site and immediately triggers background model discovery. */
  fun startBackgroundDiscovery(school: LastSchool) {
    if (!school.address.startsWith("http") || isSearchEngineUrl(school.address)) return
    memory.keep = true
    memory.last = school
    SchoolWatchJob.keep(app)
    SchoolWatchJob.now(app)
    app.classReminders.schedule()
  }

  /** After an import by hand: everything there is known to the user, and watching begins. */
  fun begin(
    school: LastSchool,
    notices: List<String>,
    table: String? = null,
  ) {
    memory.last = school
    abortVisit?.invoke()
    memory.untold(notices)
    table?.let(memory::read)
    app.getSystemService(NotificationManager::class.java).cancel(TAG, "changed".hashCode())
    settle(read = true)
    SchoolWatchJob.keep(app)
    app.classReminders.schedule()
  }

  /** The user looked at the change and kept the old classes. */
  fun dismissChange() {
    memory.forgetChange()
    settle(read = false)
  }

  /** Opening the app looks at once when the last look is old. */
  fun catchUp() {
    if (memory.last != null && System.currentTimeMillis() - memory.checkedAt > STALE_MS) SchoolWatchJob.now(app)
  }

  /** When this week's classes are over: what next week brings, once a week. */
  fun weekAhead(now: LocalDateTime = LocalDateTime.now()) {
    val ahead = store.state.value.weekAhead(now.toLocalDate(), memory.moves, memory.exams) ?: return
    if (!ahead.due(now, memory.weekSent)) return
    if (show("week".hashCode(), ahead.title, ahead.text)) memory.told(ahead.week)
  }

  suspend fun check(now: Boolean = false) {
    val last = memory.last ?: return weekAhead()
    if (!busy.tryLock()) return
    try {
      if (!now && System.currentTimeMillis() - memory.checkedAt < FRESH_MS) return weekAhead()
      _status.value = _status.value.copy(checking = true)
      val old = store.state.value
      val answers = last.answers.toMutableMap()
      var notices = emptyList<String>()
      val visit = withContext(Dispatchers.Main) { withTimeoutOrNull(if (last.script == "PINKIE-any.js") MODEL_VISIT_MS else VISIT_MS) { visit(last, old.school, answers) { notices = it } } } ?: Visit.Nothing
      when (visit) {
        Visit.Read -> {
          val changes = changesBetween(old, store.state.value, LocalDate.now())
          remember(changes)
          settle(read = true)
          tell(changes, memory.untold(notices))
        }
        Visit.Same -> {
          settle(read = true)
          tell(emptyList(), memory.untold(notices))
        }
        Visit.SignIn -> {
          if (memory.signInLost()) show("signin".hashCode(), "教务系统要重新登录", "登录后课表继续自动更新")
          settle(read = false)
        }
        Visit.Nothing -> settle(read = false)
      }
      weekAhead()
    } finally {
      _status.value = _status.value.copy(checking = false)
      busy.unlock()
    }
  }

  private fun settle(read: Boolean) {
    if (read) memory.checked(System.currentTimeMillis())
    _status.value = SchoolStatus(memory.checkedAt, lostSignIn = memory.lostSignIn, changed = memory.changed)
  }

  private fun remember(changes: List<LessonChange>) =
    memory.moved(
      changes.mapNotNull { change -> (change.after ?: change.before)?.let { Move(it.date.toString(), "${change.title} ${change.text}") } },
      LocalDate.now().toString(),
    )

  /** The model read a page that changed; the saved classes stay until the user has looked. */
  private fun consider(
    old: Timetable,
    print: String,
    proposed: Timetable,
  ) {
    fun classes(table: Timetable): Set<List<Any?>> {
      val school = table.courses.filterNot { it.mine }
      return school
        .map { listOf(it.name, it.day, it.from, it.to, it.start, it.weeks, it.room) }
        .toSet()
    }
    if (classes(old) == classes(proposed)) {
      if (old.semesterStart != proposed.semesterStart || old.slots != proposed.slots) {
        store.update { it.copy(semesterStart = proposed.semesterStart, slots = proposed.slots) }
      }
      return memory.read(print)
    }
    if (classes(old).isEmpty() && classes(proposed).isNotEmpty()) {
      store.update { proposed }
      memory.read(print)
      settle(read = true)
      weekAhead()
      show("imported".hashCode(), "课表已自动找到", "已导入 ${proposed.courses.size} 门课程，以后会按周自动更新")
      return
    }
    // Upgrade previously week-less imports automatically once exact per-week schedules are available.
    val oldSchool = old.courses.filterNot { it.mine }
    val proposedSchool = proposed.courses.filterNot { it.mine }
    if (oldSchool.isNotEmpty() && oldSchool.all { it.weeks.isEmpty() } && proposedSchool.any { it.weeks.isNotEmpty() }) {
      store.update { proposed }
      memory.read(print)
      settle(read = true)
      weekAhead()
      show("weekly-repaired".hashCode(), "课表已按周更新", "已补全每周周次、教室和上课时间")
      return
    }
    // Week-by-week portals: when current week or next week has no classes yet and the school published them, merge automatically.
    val today = LocalDate.now()
    val currentWeek = old.weekOf(today)
    if (currentWeek != null) {
      val maxWeeks = maxOf(old.totalWeeks, proposed.totalWeeks)
      val syncWeek =
        listOf(currentWeek, currentWeek + 1).firstOrNull { candidate ->
          if (candidate !in 1..maxWeeks) return@firstOrNull false
          val dates = old.datesOf(candidate) ?: return@firstOrNull false
          dates.all { old.lessonsOn(it).isEmpty() } && dates.any { proposed.lessonsOn(it).isNotEmpty() }
        }
      if (syncWeek != null) {
        val mergedWeek =
          proposed.copy(
            courses = (proposed.courses + old.courses).distinctBy { it.id },
            changes = old.changes,
            totalWeeks = maxWeeks,
          )
        store.update { mergedWeek }
        memory.read(print)
        settle(read = true)
        weekAhead()
        val isNext = syncWeek > currentWeek
        show(
          "week-sync-$syncWeek".hashCode(),
          if (isNext) "第 $syncWeek 周课表已提前同步" else "第 $syncWeek 周课表已自动更新",
          if (isNext) "下周课程和起床提醒已安排好" else "本周课程和起床提醒已安排好",
        )
        return
      }
    }
    val proposedWeeks = proposedSchool.flatMap { it.weeks }.toSet()
    val updated =
      if (proposedWeeks.size == 1 && proposedSchool.all { it.weeks.isNotEmpty() }) {
        val keepOtherWeeks = oldSchool.filter { it.weeks.isNotEmpty() && it.weeks.none { w -> w in proposedWeeks } }
        proposed.copy(
          courses = (proposed.courses + keepOtherWeeks).distinctBy { it.id },
          changes = old.changes,
          totalWeeks = maxOf(old.totalWeeks, proposed.totalWeeks),
        )
      } else {
        proposed
      }
    val changes = changesBetween(old, updated, today)
    store.update { updated }
    memory.read(print)
    settle(read = true)
    remember(changes)
    weekAhead()
    val what = changes.take(MANY).joinToString("\n") { "${it.title} ${it.text}" }
    show("changed".hashCode(), "课表已自动更新", what.ifBlank { "最新课表和提醒已为你同步好" })
  }

  private suspend fun visit(
    last: LastSchool,
    school: String,
    answers: MutableMap<String, String>,
    onNotices: (List<String>) -> Unit,
  ): Visit {
    val scripts = SchoolScripts(app.assets)
    val source = scripts.schools().firstOrNull { it.id == last.id } ?: return Visit.Nothing
    val adapter = source.adapters.firstOrNull { it.script == last.script } ?: return Visit.Nothing
    val browser = adapter.readsByModel
    if (browser && (!memory.keep || last.address.isEmpty())) return Visit.Nothing
    val ended = CompletableDeferred<Visit>()
    val page = openSchoolPage { SchoolPage(app) { ended.complete(Visit.Nothing) } } ?: return Visit.Nothing
    val signIn = SchoolVisit(memory)
    val reading = MainScope()
    val old = store.state.value
    val watch =
      object : TableWatch {
        override fun skip(table: String): Boolean {
          if (old.courses.any { !it.mine } && memory.knows(table)) return ended.complete(Visit.Same).let { true }
          if (System.currentTimeMillis() - memory.failedAt < REST_MS) return ended.complete(Visit.Nothing).let { true }
          return false
        }

        override fun failed() {
          memory.failed(System.currentTimeMillis())
          ended.complete(Visit.Nothing)
        }

        override fun proposed(
          table: String,
          timetable: Timetable,
        ) {
          if (ended.isCompleted || memory.last != last || store.state.value != old || !memory.keep) {
            ended.complete(Visit.Nothing)
            return
          }
          try {
            consider(old, table, timetable)
            val target = schoolRoute(page.view.url.orEmpty())
            if (target.isNotBlank()) memory.last = last.copy(page = target, answers = answers.toMap())
            ended.complete(Visit.Same)
          } catch (_: IOException) {
            ended.complete(Visit.Nothing)
          }
        }
      }
    val model = if (adapter.readsByModel) TableReading.model(app, reading) else null
    val importing = TimetableImport(school.ifBlank { source.name }, store, answers, model, watch) { page.view.evaluateJavascript(it, null) }
    val targetPrefix = old.weeklyRefreshTarget(LocalDateTime.now())?.let { "window.pinkieTargetWeek=$it;" }.orEmpty()
    // The script for any page of the system need not be at the page the user was on; a page read by the model does.
    var there = last.page.isBlank() || (adapter.readsAnywhere && !adapter.readsByModel)
    var redirectedSso = false
    var probedPortal = false
    var triedSsoReentry = false
    val allowedHosts = setOfNotNull(hostOfUrl(last.page), hostOfUrl(last.address))
    abortVisit = { ended.complete(Visit.Nothing) }
    try {
      if (!page.listens) return Visit.Nothing
      // Pages lay themselves out only for a window with a size.
      page.view.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(2000, View.MeasureSpec.EXACTLY))
      page.view.layout(0, 0, 1080, 2000)
      page.view.onResume()
      page.listen(scripts.signIn(browser), browser = browser) { origin, message ->
        if (browser) {
          if (ended.isCompleted || page.failing) return@listen
          if (!memory.keep || memory.last != last) {
            ended.complete(Visit.Nothing)
            return@listen
          }
          val action = pageSays(message)
          signIn.receive(origin, message)?.let { page.view.evaluateJavascript(it, null) }
          if (action == "form" || action == "qr") {
            if (action == "form" && !signIn.stuck) return@listen
            if (!triedSsoReentry && last.page.isNotBlank() && last.address.isNotBlank() && last.address != last.page) {
              triedSsoReentry = true
              page.go(last.address)
              return@listen
            }
            ended.complete(Visit.SignIn)
            return@listen
          }
          val host = hostOfUrl(origin) ?: return@listen
          if (host != hostOfUrl(page.view.url.orEmpty())) return@listen
          if (host !in allowedHosts) {
            if ((action == "clear" || action == "portal") && !redirectedSso && last.address.isNotBlank()) {
              redirectedSso = true
              page.go(last.address)
            }
            return@listen
          }
          if (action == "clear" || action == "portal") {
            importing.begin(TimetableImport.Asking.Nothing)
            page.view.evaluateJavascript(targetPrefix + scripts.runnable(adapter), null)
          } else {
            importing.receive(message)
          }
          return@listen
        }
        importing.receive(message)
        signIn.receive(origin, message)?.let { page.view.evaluateJavascript(it, null) }
        val currentAddress = page.address
        val ssoTarget =
          when {
            last.page.isNotBlank() && !isSsoLandingUrl(last.page) -> last.page
            adapter.url.isNotBlank() && !isSsoLandingUrl(adapter.url) -> adapter.url
            else -> ""
          }
        when (pageSays(message)) {
          "form" -> if (signIn.stuck) ended.complete(Visit.SignIn)
          "qr" -> ended.complete(Visit.SignIn)
          "clear" ->
            if (!redirectedSso && isSsoLandingUrl(currentAddress) && ssoTarget.isNotBlank() && hostOfUrl(ssoTarget) != hostOfUrl(currentAddress)) {
              redirectedSso = true
              there = true
              page.go(ssoTarget)
            } else if (there) {
              importing.begin(TimetableImport.Asking.Nothing)
              page.view.evaluateJavascript(scripts.runnable(adapter), null)
            } else {
              there = true
              page.go(last.page)
            }
          "needPortal" ->
            if (!redirectedSso && ssoTarget.isNotBlank() && hostOfUrl(ssoTarget) != hostOfUrl(currentAddress)) {
              redirectedSso = true
              there = true
              page.go(ssoTarget)
            } else if (!probedPortal) {
              probedPortal = true
              val candidates = portalCandidatesFor(currentAddress)
              if (candidates.isNotEmpty()) {
                reading.launch {
                  val reachable = probeFirstReachablePortal(candidates)
                  if (reachable != null) {
                    there = true
                    page.go(reachable)
                  }
                }
              }
            }
        }
      }
      if (last.desktop) page.switchAgent()
      page.go(if (browser) last.page.ifBlank { last.address } else last.address)
      return withWatch(importing, ended)
    } finally {
      abortVisit = null
      reading.cancel()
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
  ): Boolean {
    if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(app, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false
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
    return true
  }
}

/** Every half hour while people are awake, with a network, also after a restart. */
class SchoolWatchJob : JobService() {
  companion object {
    private const val REGULAR = 41_001
    private const val ONCE = 41_002
    private const val EVERY_MS = 30 * 60_000L
    private const val FLEX_MS = 5 * 60_000L

    fun keep(context: Context) {
      val jobs = context.getSystemService(JobScheduler::class.java)
      if (jobs.getPendingJob(REGULAR) != null) return
      jobs.schedule(job(context, REGULAR).setPeriodic(EVERY_MS, FLEX_MS).setPersisted(true).build())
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
