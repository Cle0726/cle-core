package ai.openclaw.app.gateway

import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import javax.net.ssl.SSLException

class GatewayReconnectTest {
  private val linked = GatewayEndpoint.linked("desktop", "test", "localhost")

  @Test
  fun briefLinkOutagesGetABoundedWindow() {
    for (status in listOf(null, 404, 502, 503, 504)) {
      val failure = linked.upgradeFailure(IOException("away"), status)
      assertEquals(595L, gatewayRetryDelayMs(1, failure))
      for (attempt in 5..10) assertTrue(gatewayRetryDelayMs(attempt, failure) in 2500L..3500L)
      assertEquals(8000L, gatewayRetryDelayMs(11, failure))
    }
  }

  @Test
  fun authRateLimitsTlsAndManualGatewaysKeepTheirPolicies() {
    val error = IOException("rejected")
    for (status in listOf(400, 401, 403, 429)) assertSame(error, linked.upgradeFailure(error, status))
    val tls = SSLException("certificate")
    assertSame(tls, linked.upgradeFailure(tls, null))
    assertSame(error, GatewayEndpoint.manual("localhost", 1234).upgradeFailure(error, 503))
    assertEquals(8000L, gatewayRetryDelayMs(7, error))
  }
}
