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
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import java.util.Base64
import java.util.UUID

@RunWith(RobolectricTestRunner::class)
class PinkieLinkTest {
  private fun code(json: String) = Base64.getUrlEncoder().withoutPadding().encodeToString(json.toByteArray())

  @Test
  fun pairingCodeNamesItsComputer() {
    assertEquals(
      PinkiePairingCode("00112233445566aa", "boot"),
      PinkiePairingCode.parse(code("""{"url":"wss://api.cle0726.cv","bootstrapToken":"boot","pinkieHost":"00112233445566aa"}""")),
    )
    // Codes from other gateways, broken codes and ids that could escape into a header are refused.
    assertNull(PinkiePairingCode.parse(code("""{"url":"wss://example.com","bootstrapToken":"boot"}""")))
    assertNull(PinkiePairingCode.parse(code("""{"bootstrapToken":"boot","pinkieHost":"a\nb"}""")))
    assertNull(PinkiePairingCode.parse("not a code"))
  }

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
}
