package ai.openclaw.app.pinkie

import ai.openclaw.app.SecurePrefs
import ai.openclaw.app.gateway.GatewayEndpoint
import ai.openclaw.app.gateway.GatewayRegistryEntry
import ai.openclaw.app.gateway.GatewayRegistryEntryKind
import ai.openclaw.app.gateway.GatewayTlsParams
import ai.openclaw.app.gateway.buildGatewayTlsConfig
import ai.openclaw.app.gateway.buildGatewayWebSocketUpgradeRequest
import ai.openclaw.app.node.ConnectionManager
import android.content.Context
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.shadows.ShadowSystemClock
import java.time.Duration
import java.util.UUID

@RunWith(RobolectricTestRunner::class)
class PinkieLinkTest {
  @Test
  fun computersBehindOneHostStaySeparate() {
    val one = GatewayEndpoint.linked("00112233445566aa", "PC", "api.cle0726.cv")
    val two = GatewayEndpoint.linked("bb00112233445566", "Mac", "api.cle0726.cv")
    assertNotEquals(one.stableId, two.stableId)
    val tls = ConnectionManager.resolveTlsParamsForEndpoint(one, storedFingerprint = null, manualTlsEnabled = false)
    // No pin: the public certificate rotates, so the system trust store and host name check decide.
    assertEquals(GatewayTlsParams(required = true, expectedFingerprint = null, allowTOFU = false, stableId = one.stableId), tls)
    // A wrapping trust manager would lose the host name Android needs; the platform must validate on its own.
    assertNull(buildGatewayTlsConfig(tls))
    val headers = mapOf(one.stableId to mapOf("X-Pinkie-Link" to "token", "X-Pinkie-Host" to "00112233445566aa"))
    val request = buildGatewayWebSocketUpgradeRequest(one, tls) { headers[it].orEmpty() }
    assertEquals("00112233445566aa", request.header("X-Pinkie-Host"))
    assertTrue(request.url.isHttps)
    assertNull(buildGatewayWebSocketUpgradeRequest(two, tls?.copy(stableId = two.stableId)) { headers[it].orEmpty() }.header("X-Pinkie-Link"))
  }

  @Test
  fun aComputerCountsAsPairedOnlyAfterItReallyConnected() {
    val context = RuntimeEnvironment.getApplication()
    context
      .getSharedPreferences("openclaw.node", Context.MODE_PRIVATE)
      .edit()
      .clear()
      .commit()
    val prefs = SecurePrefs(context, context.getSharedPreferences("pinkie-${UUID.randomUUID()}", Context.MODE_PRIVATE))
    val link = PinkieLink(prefs) { error("runtime not needed") }
    val stableId = GatewayEndpoint.linkedStableId("00112233445566aa")
    prefs.gatewayRegistry.upsert(GatewayRegistryEntry(stableId = stableId, kind = GatewayRegistryEntryKind.LINKED, name = "PC", host = "api.cle0726.cv", port = 443))
    assertFalse(link.isPaired("00112233445566aa"))
    prefs.gatewayRegistry.markConnected(stableId, 5L)
    assertTrue(link.isPaired("00112233445566aa"))
    assertNull(link.session.value)
  }

  @Test
  fun passiveReadsUseShortFreshnessButExplicitRetriesStillReachTheService() {
    val context = RuntimeEnvironment.getApplication()
    val prefs = SecurePrefs(context, context.getSharedPreferences("pinkie-${UUID.randomUUID()}", Context.MODE_PRIVATE))
    val session = PinkieSession("studio", "device", "link", "model")
    prefs.putString("pinkie.session", Json.encodeToString(PinkieSession.serializer(), session))
    val server = MockWebServer()
    server.start()
    try {
      val link = PinkieLink(prefs, PinkieAccountApi(server.url("/").toString())) { error("runtime not needed") }

      fun plan(id: String) = server.enqueue(MockResponse().setBody("""{"plan":"$id","name":"$id"}"""))
      plan("plus")
      plan("free")
      server.enqueue(MockResponse().setResponseCode(503).setBody("{}"))
      plan("pro")
      runBlocking {
        val first = async(start = CoroutineStart.UNDISPATCHED) { link.refreshMembership() }
        val second = async(start = CoroutineStart.UNDISPATCHED) { link.refreshMembership() }
        first.await()
        second.await()
        link.refreshMembership(passive = true)
        assertEquals(1, server.requestCount)
        assertEquals("plus", link.membership.value?.plan)
        ShadowSystemClock.advanceBy(Duration.ofSeconds(31))
        link.refreshMembership(passive = true)
        assertEquals("free", link.membership.value?.plan)
        assertTrue(runCatching { link.refreshMembership() }.exceptionOrNull() is PinkieException)
        assertTrue(runCatching { link.refreshMembership(passive = true) }.exceptionOrNull() is PinkieException)
        assertEquals(3, server.requestCount)
        link.refreshMembership()
        assertEquals("pro", link.membership.value?.plan)
        assertEquals(4, server.requestCount)
      }
    } finally {
      server.shutdown()
    }
  }

  @Test
  fun missingPlanDoesNotKeepThePreviousTierOrSignTheUserOut() {
    val context = RuntimeEnvironment.getApplication()
    val prefs = SecurePrefs(context, context.getSharedPreferences("pinkie-${UUID.randomUUID()}", Context.MODE_PRIVATE))
    val session = PinkieSession("studio", "device", "link", "model")
    prefs.putString("pinkie.session", Json.encodeToString(PinkieSession.serializer(), session))
    val server = MockWebServer()
    server.start()
    try {
      val link = PinkieLink(prefs, PinkieAccountApi(server.url("/").toString())) { error("runtime not needed") }

      fun reply(
        status: Int,
        body: String,
      ) {
        server.enqueue(MockResponse().setResponseCode(status).setBody(body))
      }
      runBlocking {
        reply(200, """{"plan":"plus","name":"Plus"}""")
        link.refreshMembership()
        assertEquals("plus", link.membership.value?.plan)
        reply(403, """{"error":{"code":"NO_PLAN","message":"还没有开通会员，请用兑换码开通。"}}""")
        val failure = runCatching { link.refreshMembership() }.exceptionOrNull()
        assertEquals("NO_PLAN", (failure as? PinkieException)?.code)
        assertNull(link.membership.value)
        assertEquals(session, link.session.value)
        assertNull(link.uninvited.value)
        assertTrue(link.noPlan.value)
        reply(200, """{"plan":"free","name":"Free"}""")
        link.refreshMembership()
        assertEquals("free", link.membership.value?.plan)
        assertFalse(link.noPlan.value)
      }
    } finally {
      server.shutdown()
    }
  }
}
