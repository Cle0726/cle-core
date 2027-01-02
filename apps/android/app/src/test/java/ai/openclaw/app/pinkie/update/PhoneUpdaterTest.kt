package ai.openclaw.app.pinkie.update

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.io.File
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList

private const val PACKAGE = "cv.cle0726.pinkie"
private const val OLD = 2_032_005_059L
private const val NEW = 2_032_005_060L

@RunWith(RobolectricTestRunner::class)
class PhoneUpdaterTest {
  @get:Rule val folder = TemporaryFolder()

  private val server = MockWebServer()
  private val apk = ByteArray(200_000) { (it % 13).toByte() }
  private var served = apk
  private var manifestRequests = 0
  private var apkRequests = 0
  private val prefs =
    RuntimeEnvironment.getApplication().getSharedPreferences("update-${UUID.randomUUID()}", Context.MODE_PRIVATE)

  private var installedCode = OLD
  private var installedCert = CERT
  private var candidate: ApkIdentity? = ApkIdentity(PACKAGE, NEW, setOf(CERT), setOf(CERT))
  private var allowed = true
  private var asked = 0
  private val handed = CopyOnWriteArrayList<File>()

  @Volatile private var result: ((UpdateProblem?) -> Unit)? = null
  private var clock = 10_000_000_000L

  private val installer =
    object : Installer {
      override fun permitted() = allowed

      override fun askPermission() {
        asked++
      }

      override suspend fun install(
        apk: File,
        onResult: (UpdateProblem?) -> Unit,
      ) {
        result = onResult
        handed += apk
      }
    }

  @Before
  fun start() {
    server.dispatcher =
      object : Dispatcher() {
        override fun dispatch(request: RecordedRequest): MockResponse {
          if (request.path.orEmpty().endsWith(MANIFEST_NAME)) {
            manifestRequests++
            return MockResponse().setBody(manifest(apk))
          }
          apkRequests++
          return MockResponse().setBody(Buffer().write(served))
        }
      }
    server.start()
  }

  @After
  fun stop() = server.shutdown()

  private fun updater(
    automatic: Boolean = true,
    scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Default),
  ) = PhoneUpdater(
    engine = UpdateEngine(updateHttpClient(), UpdateRoutes.from(server.url("/releases").toString())),
    prefs = prefs,
    dir = File(folder.root, "updates"),
    installed = { ApkIdentity(PACKAGE, installedCode, setOf(installedCert), setOf(installedCert)) },
    inspect = { candidate },
    installer = installer,
    scope = scope,
    automatic = automatic,
    now = { clock },
  )

  private fun PhoneUpdater.checked() = apply { runBlocking { check(manual = true).join() } }

  private fun PhoneUpdater.await(wanted: (UpdateState) -> Boolean): UpdateState = runBlocking { withTimeout(10_000) { state.first(wanted) } }

  private inline fun <reified T : UpdateStep> PhoneUpdater.awaitStep(): T = await { it.step is T }.step as T

  private fun eventually(wanted: () -> Boolean) {
    val until = System.currentTimeMillis() + 10_000
    while (!wanted() && System.currentTimeMillis() < until) Thread.sleep(10)
    assertTrue(wanted())
  }

  @Test
  fun aNewVersionShowsOnceAndStaysPutOffAfterARestart() {
    val first = updater().checked()
    val offered = first.state.value
    assertEquals("2.5.60", offered.available?.version)
    assertTrue(offered.banner)
    first.later()
    assertFalse(first.state.value.banner)

    val again = updater()
    assertNotNull("still offered in settings", again.state.value.available)
    assertFalse(again.state.value.banner)
  }

  @Test
  fun automaticChecksAreSpacedOutAndSilent() {
    installedCode = NEW
    val updater = updater()
    updater.checkIfDue()
    eventually { prefs.getLong("checkedAt", 0) == clock }
    assertEquals(UpdateStep.Idle, updater.state.value.step)
    updater.checkIfDue()
    clock += 5 * 60 * 60_000L
    updater.checkIfDue()
    Thread.sleep(200)
    assertEquals(1, manifestRequests)
    clock += 2 * 60 * 60_000L
    updater.checkIfDue()
    eventually { manifestRequests == 2 }
  }

  @Test
  fun aBuildThatDoesNotCheckByItselfStaysQuiet() {
    updater(automatic = false).onFront(true)
    Thread.sleep(200)
    assertEquals(0, manifestRequests)
  }

  @Test
  fun aManualCheckSaysWhenThereIsNothingNewer() {
    installedCode = NEW
    val updater = updater().checked()
    assertEquals(UpdateStep.UpToDate, updater.state.value.step)
    assertNull(updater.state.value.available)
  }

  @Test
  fun anotherSigningKeyIsSaidBeforeAnythingIsFetched() {
    installedCert = "cd".repeat(32)
    val updater = updater().checked()
    updater.start()
    assertEquals(UpdateStep.Failed(UpdateProblem.SIGNATURE), updater.state.value.step)
    assertEquals(0, apkRequests)
  }

  @Test
  fun downloadsChecksAndHandsOverOnceAllowed() {
    allowed = false
    val updater = updater().checked()
    updater.onFront(true)
    updater.start()
    assertEquals(UpdateStep.NeedsPermission, updater.state.value.step)
    updater.askPermission()
    assertEquals(1, asked)

    allowed = true
    updater.onFront(true)
    updater.awaitStep<UpdateStep.Installing>()
    eventually { handed.size == 1 }
    assertEquals(sha256Hex(apk), sha256Of(handed.single()))

    result!!.invoke(UpdateProblem.INSTALL_ABORTED)
    assertEquals(UpdateStep.Failed(UpdateProblem.INSTALL_ABORTED), updater.state.value.step)
    updater.install()
    eventually { handed.size == 2 }
    assertEquals("not fetched again", 1, apkRequests)
  }

  @Test
  fun aDownloadFinishingInTheBackgroundWaitsForTheAppToComeBack() {
    // Production handles Ready and onFront on the same main thread. A second dispatcher
    // could call onFront between publishing Ready and the downloader checking front.
    runBlocking {
      val updater = updater(scope = this)
      updater.check(manual = true).join()
      updater.start()
      withTimeout(10_000) { updater.state.first { it.step == UpdateStep.Ready } }
      assertTrue(handed.isEmpty())
      updater.onFront(true)
    }
    // Join all installer calls, not just the first one to reach the fake installer.
    assertEquals(1, handed.size)
  }

  @Test
  fun aTamperedDownloadIsRefused() {
    served = apk.copyOf().also { it[0] = 7 }
    val updater = updater().checked()
    updater.onFront(true)
    updater.start()
    assertEquals(UpdateProblem.DAMAGED, updater.awaitStep<UpdateStep.Failed>().problem)
    assertTrue(handed.isEmpty())
    assertTrue("a failure nobody was looking at is still said", updater.state.value.banner)
    updater.later()
    assertFalse(updater.state.value.banner)
  }

  @Test
  fun aPackageSignedDifferentlyFromWhatItClaimsIsDeleted() {
    candidate = ApkIdentity(PACKAGE, NEW, setOf("ef".repeat(32)), setOf("ef".repeat(32)))
    val updater = updater().checked()
    updater.onFront(true)
    updater.start()
    assertEquals(UpdateProblem.WRONG_KEY, updater.awaitStep<UpdateStep.Failed>().problem)
    assertTrue(handed.isEmpty())
    assertTrue(File(folder.root, "updates").listFiles().orEmpty().isEmpty())
  }

  @Test
  fun theClosedAppNotifiesOncePerVersionAndOldFilesGoAfterUpdating() {
    val updater = updater().checked()
    assertEquals(NEW, updater.claimNotice()?.versionCode)
    assertNull(updater.claimNotice())
    updater.start()
    updater.awaitStep<UpdateStep.Ready>()

    installedCode = NEW
    val after = updater()
    assertNull(after.state.value.available)
    assertFalse(File(folder.root, "updates").exists())
  }

  @Test
  fun onlyTheSamePackageNewerAndSameKeyMayReplaceThisOne() {
    val update = parsePhoneManifest(manifest(apk))!!
    val installed = ApkIdentity(PACKAGE, OLD, setOf(CERT), setOf(CERT))

    fun judge(candidate: ApkIdentity?) = judgeApk(installed, candidate, update)
    val good = ApkIdentity(PACKAGE, NEW, setOf(CERT), setOf(CERT))
    assertNull(judge(good))
    assertNull("a rotated key proving its past", judge(good.copy(signers = setOf("new"), lineage = setOf("new", CERT))))
    assertEquals(UpdateProblem.INSTALL_INVALID, judge(null))
    assertEquals(UpdateProblem.WRONG_PACKAGE, judge(good.copy(packageName = "other.app")))
    assertEquals(UpdateProblem.OLDER, judge(good.copy(versionCode = OLD)))
    assertEquals(UpdateProblem.DAMAGED, judge(good.copy(versionCode = NEW + 1)))
    assertEquals(UpdateProblem.WRONG_KEY, judge(good.copy(signers = setOf("new"), lineage = setOf("new"))))
  }
}
