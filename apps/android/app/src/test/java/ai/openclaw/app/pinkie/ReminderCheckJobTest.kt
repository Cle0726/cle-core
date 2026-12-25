package ai.openclaw.app.pinkie

import ai.openclaw.app.SecurePrefs
import android.Manifest
import android.app.NotificationManager
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.Context
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import java.util.UUID

@RunWith(RobolectricTestRunner::class)
class ReminderCheckJobTest {
  private val context = RuntimeEnvironment.getApplication()

  @Test
  fun looksEveryQuarterHourWithANetworkAlsoAfterARestart() {
    ReminderCheckJob.keep(context)
    ReminderCheckJob.keep(context)
    val jobs = context.getSystemService(JobScheduler::class.java).allPendingJobs.filter { it.service.className == ReminderCheckJob::class.java.name }
    assertEquals(1, jobs.size)
    assertTrue(jobs[0].isPersisted)
    assertEquals(15 * 60_000L, jobs[0].intervalMillis)
    assertEquals(JobInfo.NETWORK_TYPE_ANY, jobs[0].networkType)
  }

  @Test
  fun whatArrivedWhileNothingWasWatchingIsShownOnce() =
    runBlocking {
      val server = MockWebServer()
      server.dispatcher =
        object : Dispatcher() {
          override fun dispatch(request: RecordedRequest): MockResponse {
            val after = request.requestUrl?.queryParameter("after")?.toLong() ?: 0L
            val events = if (after < 7) """{"seq":7,"host_id":"pc","kind":"done","title":"任务做完了"}""" else ""
            return MockResponse().setBody("""{"events":[$events],"seq":7}""")
          }
        }
      server.start()
      try {
        shadowOf(context).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        val prefs = SecurePrefs(context, context.getSharedPreferences("pinkie-${UUID.randomUUID()}", Context.MODE_PRIVATE))
        prefs.putString("pinkie.session", """{"username":"studio","deviceId":"phone","linkToken":"link","modelKey":"key"}""")
        prefs.putString("pinkie.events.after", "2")
        val link = PinkieLink(prefs, PinkieAccountApi(server.url("/").toString())) { error("runtime not needed") }
        val manager = context.getSystemService(NotificationManager::class.java)

        lookForReminders(context, link)

        val shown = shadowOf(manager).allNotifications
        assertEquals(1, shown.size)
        assertEquals("任务做完了", shown[0].extras.getCharSequence("android.title").toString())
        assertNotNull(shown[0].contentIntent)

        manager.cancelAll()
        lookForReminders(context, link)
        assertEquals(0, shadowOf(manager).allNotifications.size)
      } finally {
        server.shutdown()
      }
    }
}
