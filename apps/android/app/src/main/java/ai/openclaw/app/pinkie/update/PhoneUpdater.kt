package ai.openclaw.app.pinkie.update

import ai.openclaw.app.BuildConfig
import android.annotation.SuppressLint
import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

private const val CHECK_EVERY_MS = 6 * 60 * 60_000L
private const val RETRY_AFTER_MS = 15 * 60_000L

internal sealed interface UpdateStep {
  data object Idle : UpdateStep

  data object Checking : UpdateStep

  data object UpToDate : UpdateStep

  data class CheckFailed(
    val problem: UpdateProblem,
  ) : UpdateStep

  data object NeedsPermission : UpdateStep

  data class Downloading(
    val done: Long,
  ) : UpdateStep

  data object Verifying : UpdateStep

  /** Fetched and checked; the system dialog opens as soon as the app is in front. */
  data object Ready : UpdateStep

  data object Installing : UpdateStep

  data class Failed(
    val problem: UpdateProblem,
  ) : UpdateStep
}

internal data class UpdateState(
  val available: PhoneUpdate? = null,
  val step: UpdateStep = UpdateStep.Idle,
  val laterCode: Long = 0,
  val sheetOpen: Boolean = false,
) {
  /** The reminder stays for a download under way or gone wrong, and for a new version not yet put off. */
  val banner: Boolean
    get() =
      available != null &&
        !sheetOpen &&
        when (step) {
          UpdateStep.Idle -> available.versionCode != laterCode
          is UpdateStep.Downloading, UpdateStep.Verifying, UpdateStep.Ready, is UpdateStep.Failed -> true
          else -> false
        }
}

/** The parts of installing that only a real phone can do. */
internal interface Installer {
  fun permitted(): Boolean

  fun askPermission()

  /** Hands [apk] to the system; [onResult] gets null when it went in. */
  suspend fun install(
    apk: File,
    onResult: (UpdateProblem?) -> Unit,
  )
}

/** One per process, so a download outlives the screen that started it. */
internal class PhoneUpdater(
  private val engine: UpdateEngine,
  private val prefs: SharedPreferences,
  private val dir: File,
  private val installed: () -> ApkIdentity,
  private val inspect: (File) -> ApkIdentity?,
  private val installer: Installer,
  private val scope: CoroutineScope,
  val automatic: Boolean,
  private val io: CoroutineDispatcher = Dispatchers.IO,
  private val now: () -> Long = System::currentTimeMillis,
) {
  private val mutable = MutableStateFlow(restored())
  val state: StateFlow<UpdateState> = mutable.asStateFlow()

  private var route: UpdateRoute? = null
  private var checking: Job? = null
  private var work: Job? = null
  private var fetched: File? = null
  private var front = false

  private fun restored(): UpdateState {
    val saved =
      prefs.getString(KEY_MANIFEST, null)?.let {
        try {
          parsePhoneManifest(it)
        } catch (_: ManifestException) {
          null
        }
      }
    val code = installed().versionCode
    // Once the new version runs, what was fetched for it is only taking up room.
    if (saved == null || saved.versionCode <= code) dir.deleteRecursively()
    return UpdateState(available = saved?.takeIf { it.versionCode > code }, laterCode = prefs.getLong(KEY_LATER, 0))
  }

  fun checkIfDue() {
    if (!automatic) return
    val time = now()
    if (time - prefs.getLong(KEY_CHECKED, 0) < CHECK_EVERY_MS) return
    if (time - prefs.getLong(KEY_TRIED, 0) < RETRY_AFTER_MS) return
    check(manual = false)
  }

  /** Automatic checks stay silent whatever happens; a manual one always answers. */
  fun check(manual: Boolean): Job {
    checking?.takeIf { it.isActive }?.let {
      if (manual) mutable.update { state -> state.copy(step = UpdateStep.Checking) }
      return it
    }
    val job =
      scope.launch {
        if (!settled()) return@launch
        if (manual) mutable.update { it.copy(step = UpdateStep.Checking) }
        prefs.edit { putLong(KEY_TRIED, now()) }
        val result = engine.check()
        // Asked for by hand while it was already on the way counts as manual.
        val asked = mutable.value.step == UpdateStep.Checking
        when (result) {
          is CheckResult.Read -> {
            val found = result.update?.takeIf { it.versionCode > installed().versionCode }
            route = result.route
            prefs.edit {
              putLong(KEY_CHECKED, now())
              if (found == null) remove(KEY_MANIFEST) else putString(KEY_MANIFEST, result.text)
            }
            val step = if (found == null && asked) UpdateStep.UpToDate else UpdateStep.Idle
            mutable.update { it.copy(available = found, step = step) }
          }
          is CheckResult.Failed ->
            mutable.update { it.copy(step = if (asked) UpdateStep.CheckFailed(result.problem) else UpdateStep.Idle) }
        }
      }
    checking = job
    return job
  }

  private fun settled(): Boolean =
    when (mutable.value.step) {
      UpdateStep.Idle, UpdateStep.UpToDate, UpdateStep.Checking -> true
      is UpdateStep.CheckFailed, is UpdateStep.Failed -> true
      else -> false
    }

  fun open() {
    mutable.update { it.copy(sheetOpen = true) }
  }

  /** Closing the sheet is "later"; a download carries on behind it. */
  fun close() {
    val step = mutable.value.step
    if (step == UpdateStep.Idle || step is UpdateStep.Failed || step == UpdateStep.NeedsPermission) later()
    mutable.update { it.copy(sheetOpen = false) }
  }

  fun later() {
    val code = mutable.value.available?.versionCode ?: return
    prefs.edit { putLong(KEY_LATER, code) }
    mutable.update {
      val step = if (it.step is UpdateStep.Failed || it.step == UpdateStep.NeedsPermission) UpdateStep.Idle else it.step
      it.copy(laterCode = code, step = step)
    }
  }

  /** The "update" button, also used to try again. */
  fun start() {
    val update = mutable.value.available ?: return
    if (work?.isActive == true && mutable.value.step !is UpdateStep.Failed) return
    // A package signed with another key can never replace this one; say so before fetching anything.
    if (installed().signers.none { it in update.certs }) {
      step(UpdateStep.Failed(UpdateProblem.SIGNATURE))
      return
    }
    if (!installer.permitted()) {
      step(UpdateStep.NeedsPermission)
      return
    }
    val previous = work
    step(UpdateStep.Downloading(0))
    work =
      scope.launch {
        previous?.join()
        try {
          var shown = -1L
          val apk =
            engine.download(update, dir, route) { done ->
              // A redraw for each percent is enough; one for each piece would never let the page rest.
              val percent = done * 100 / update.size
              if (percent != shown) {
                shown = percent
                mutable.update { if (it.step is UpdateStep.Downloading) it.copy(step = UpdateStep.Downloading(done)) else it }
              }
            }
          step(UpdateStep.Verifying)
          val problem = withContext(io) { judgeApk(installed(), inspect(apk), update) }
          if (problem != null) {
            apk.delete()
            step(UpdateStep.Failed(problem))
          } else {
            fetched = apk
            step(UpdateStep.Ready)
            if (front) install()
          }
        } catch (failure: UpdateFailure) {
          step(UpdateStep.Failed(failure.problem))
        }
      }
  }

  fun cancel() {
    work?.cancel()
    step(UpdateStep.Idle)
  }

  fun askPermission() {
    installer.askPermission()
  }

  fun install() {
    val apk = fetched?.takeIf { it.isFile } ?: return start()
    if (!installer.permitted()) {
      step(UpdateStep.NeedsPermission)
      return
    }
    step(UpdateStep.Installing)
    mutable.value.available?.let { prefs.edit { putLong(KEY_INSTALLING, it.versionCode) } }
    scope.launch {
      installer.install(apk) { problem ->
        step(if (problem == null) UpdateStep.Idle else UpdateStep.Failed(problem))
      }
    }
  }

  fun onFront(shown: Boolean) {
    front = shown
    if (!shown) return
    when {
      mutable.value.step == UpdateStep.NeedsPermission && installer.permitted() -> start()
      mutable.value.step == UpdateStep.Ready -> install()
      else -> checkIfDue()
    }
  }

  /** True once per version, for the notification sent while the app is closed. */
  fun claimNotice(): PhoneUpdate? {
    val update = mutable.value.available ?: return null
    if (update.versionCode == prefs.getLong(KEY_NOTIFIED, 0) || update.versionCode == mutable.value.laterCode) return null
    prefs.edit { putLong(KEY_NOTIFIED, update.versionCode) }
    return update
  }

  /** True when the version now running is the one this app was installing. */
  fun justUpdated(): Boolean {
    val wanted = prefs.getLong(KEY_INSTALLING, 0)
    if (wanted == 0L || wanted != installed().versionCode) return false
    prefs.edit { remove(KEY_INSTALLING) }
    return true
  }

  private fun step(step: UpdateStep) {
    mutable.update { it.copy(step = step) }
  }

  companion object {
    private const val KEY_MANIFEST = "manifest"
    private const val KEY_CHECKED = "checkedAt"
    private const val KEY_TRIED = "triedAt"
    private const val KEY_LATER = "later"
    private const val KEY_NOTIFIED = "notified"
    private const val KEY_INSTALLING = "installing"

    /** Google Play forbids an app updating itself, so only the directly installed build does. */
    val supported: Boolean = BuildConfig.FLAVOR == "thirdParty"

    // Holds only the application context, which lives as long as the process.
    @SuppressLint("StaticFieldLeak")
    @Volatile
    private var shared: PhoneUpdater? = null

    fun of(context: Context): PhoneUpdater =
      shared ?: synchronized(this) {
        shared ?: create(context.applicationContext).also { shared = it }
      }

    private fun create(context: Context): PhoneUpdater {
      val manager = context.packageManager
      return PhoneUpdater(
        engine = UpdateEngine(updateHttpClient(), UpdateRoutes.from(BuildConfig.PINKIE_UPDATE_URL)),
        prefs = context.getSharedPreferences("pinkie.update", Context.MODE_PRIVATE),
        dir = File(context.cacheDir, "updates"),
        installed = { manager.installedIdentity(context.packageName) },
        inspect = manager::archiveIdentity,
        installer = SystemInstaller(context),
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate),
        // Test builds only look by themselves when pointed at a stand-in, so they never get in another test's way.
        automatic = !BuildConfig.DEBUG || BuildConfig.PINKIE_UPDATE_URL.isNotEmpty(),
      )
    }
  }
}
