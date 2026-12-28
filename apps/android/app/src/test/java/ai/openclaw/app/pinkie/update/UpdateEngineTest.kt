package ai.openclaw.app.pinkie.update

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.concurrent.TimeUnit
import kotlin.system.measureTimeMillis

internal val CERT = "ab".repeat(32)

internal fun manifest(
  apk: ByteArray,
  version: String = "2.5.60",
  code: Long = 2_032_005_060,
  sha256: String = sha256Hex(apk),
) = """
  {"schema":1,"version":"$version","notes":["换了新的首页","课表会自己刷新"],
   "android":{"versionCode":$code,"file":"super-pinkie-android-$version.apk","size":${apk.size},"sha256":"$sha256","certs":["$CERT"]}}
  """.trimIndent()

class UpdateEngineTest {
  @get:Rule val folder = TemporaryFolder()

  private val server = MockWebServer()
  private val apk = ByteArray(300_000) { (it % 251).toByte() }
  private var served = apk
  private var manifestReply: () -> MockResponse = { MockResponse().setBody(manifest(apk)) }
  private var cutAfter = -1
  private var honourRange = true
  private var stall = false
  private val ranges = mutableListOf<String?>()

  private lateinit var routes: UpdateRoutes
  private lateinit var engine: UpdateEngine

  @Before
  fun start() {
    server.dispatcher =
      object : Dispatcher() {
        override fun dispatch(request: RecordedRequest): MockResponse {
          val path = request.path.orEmpty()
          if (path.endsWith(MANIFEST_NAME)) return manifestReply()
          val range = request.getHeader("Range")
          ranges += range
          val from = if (honourRange) range?.removePrefix("bytes=")?.removeSuffix("-")?.toInt() ?: 0 else 0
          val part = served.copyOfRange(from, served.size)
          val body = if (cutAfter in 0 until part.size) part.copyOfRange(0, cutAfter) else part
          return MockResponse()
            .setResponseCode(if (from > 0) 206 else 200)
            .apply { if (from > 0) setHeader("Content-Range", "bytes $from-${served.size - 1}/${served.size}") }
            .setBody(Buffer().write(body))
            // The first piece at once, then nothing for a while: a network that stops.
            .apply { if (stall) throttleBody(64L * 1024, 4, TimeUnit.SECONDS) }
        }
      }
    server.start()
    routes = UpdateRoutes.from(server.url("/releases").toString())
    engine = UpdateEngine(updateHttpClient(), routes)
  }

  @After
  fun stop() = server.shutdown()

  private fun update() = parsePhoneManifest(manifest(apk))!!

  private fun download(dir: File = folder.root): File = runBlocking { engine.download(update(), dir, null) {} }

  private fun failure(dir: File = folder.root): UpdateProblem = assertThrows(UpdateFailure::class.java) { download(dir) }.problem

  @Test
  fun readsTheManifestAndNeverTakesAnAddressFromIt() {
    val update = update()
    assertEquals("2.5.60", update.version)
    assertEquals(2_032_005_060, update.versionCode)
    assertEquals(listOf("换了新的首页", "课表会自己刷新"), update.notes)
    assertEquals(listOf(CERT), update.certs)
    assertNull(parsePhoneManifest("""{"schema":1,"version":"2.5.60","ios":{}}"""))
  }

  @Test
  fun brokenManifestsAreRefused() {
    val good = manifest(apk)
    for (bad in listOf(
      "<html>blocked</html>",
      "[]",
      "",
      good.replace("\"schema\":1", "\"schema\":2"),
      good.replace("super-pinkie-android-2.5.60.apk", "../../evil.apk"),
      good.replace("\"versionCode\":2032005060", "\"versionCode\":\"2032005060\""),
      good.replace("\"size\":300000", "\"size\":-1"),
      good.replace(sha256Hex(apk), "1234"),
      good.replace(CERT, "none"),
      good.replace("\"2.5.60\",\"notes\"", "\"2.5.60/../..\",\"notes\""),
    )) {
      assertThrows(bad, ManifestException::class.java) { parsePhoneManifest(bad) }
    }
  }

  @Test
  fun onlyTheReleaseHostsAndTheirAcceleratorsAreAllowed() {
    val real = UpdateRoutes.from("")
    val first = real.routes.first()
    assertEquals(
      "https://github.com/Cle0726/super-pinkie/releases/latest/download/phone-latest.json",
      first.manifestUrl(),
    )
    assertEquals(
      "https://github.com/Cle0726/super-pinkie/releases/download/v2.5.60/a.apk",
      first.assetUrl("2.5.60", "a.apk"),
    )
    assertTrue(real.routes.size > 1)

    fun allows(url: String) = real.allows(url.toHttpUrl())
    assertTrue(allows("https://release-assets.githubusercontent.com/x"))
    assertFalse(allows("http://github.com/x"))
    assertFalse(allows("https://github.com.evil.example/x"))
    assertFalse(allows("https://api.cle0726.cv/x"))
  }

  @Test
  fun checkAnswersForEachKindOfReply() {
    fun check() = runBlocking { engine.check() }
    assertEquals("2.5.60", (check() as CheckResult.Read).update?.version)
    manifestReply = { MockResponse().setResponseCode(404) }
    assertEquals(CheckResult.Failed(UpdateProblem.MISSING), check())
    manifestReply = { MockResponse().setResponseCode(429) }
    assertEquals(CheckResult.Failed(UpdateProblem.BUSY), check())
    manifestReply = { MockResponse().setBody("<html>nope</html>") }
    assertEquals(CheckResult.Failed(UpdateProblem.UNREADABLE), check())
    manifestReply = { MockResponse().setResponseCode(302).setHeader("Location", "https://evil.example/m.json") }
    assertEquals(CheckResult.Failed(UpdateProblem.FOREIGN), check())
    manifestReply = { MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST) }
    assertEquals(CheckResult.Failed(UpdateProblem.OFFLINE), check())
  }

  @Test
  fun downloadsAndKeepsTheCheckedPackage() {
    val file = download()
    assertArrayEquals(apk, file.readBytes())
    val asked = ranges.size
    assertEquals(file, download())
    assertEquals("a finished package is not fetched twice", asked, ranges.size)
  }

  @Test
  fun anInterruptedDownloadGoesOnFromWhereItStopped() {
    cutAfter = 100_000
    assertEquals(UpdateProblem.INTERRUPTED, failure())
    cutAfter = -1
    assertArrayEquals(apk, download().readBytes())
    assertEquals("bytes=100000-", ranges.last())
  }

  @Test
  fun cancellingAStalledDownloadStopsAtOnceAndKeepsWhatArrived() =
    runBlocking {
      stall = true
      var arrived = 0L
      val job = launch(Dispatchers.Default) { engine.download(update(), folder.root, null) { arrived = it } }
      withTimeout(10_000) {
        while (arrived < 64 * 1024) delay(10)
      }
      val took = measureTimeMillis { job.cancelAndJoin() }
      assertTrue("waited $took ms for the stalled read", took < 2_000)
      assertTrue(
        folder.root
          .listFiles()
          .orEmpty()
          .single()
          .length() >= 64 * 1024,
      )
    }

  @Test
  fun aServerIgnoringTheRangeStartsOverCleanly() {
    cutAfter = 100_000
    failure()
    cutAfter = -1
    honourRange = false
    assertArrayEquals(apk, download().readBytes())
  }

  @Test
  fun aTamperedPackageIsThrownAway() {
    served = apk.copyOf().also { it[1234] = 99 }
    assertEquals(UpdateProblem.DAMAGED, failure())
    assertTrue(folder.root.list().isNullOrEmpty())
  }

  @Test
  fun aLongerFileThanAnnouncedIsThrownAway() {
    served = apk + ByteArray(10)
    assertEquals(UpdateProblem.DAMAGED, failure())
    assertTrue(folder.root.list().isNullOrEmpty())
  }
}
