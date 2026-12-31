package ai.openclaw.app.gateway

import java.io.IOException
import javax.net.ssl.SSLException
import kotlin.random.Random

private class LinkUnavailable(
  cause: Throwable,
) : IOException(cause.message, cause)

// Only transport interruptions and the relay's "desktop not yet online" responses get
// the short window. Never accelerate authentication, throttling or certificate failures.
internal fun GatewayEndpoint.upgradeFailure(
  error: Throwable,
  status: Int?,
): Throwable {
  if (!isLinked || error !is IOException || error is SSLException) return error
  return when (status) {
    null, 404, 502, 503, 504 -> LinkUnavailable(error)
    else -> error
  }
}

internal fun gatewayRetryDelayMs(
  attempt: Int,
  failure: Throwable,
): Long {
  val backoff = minOf(8_000L, (350.0 * Math.pow(1.7, attempt.toDouble())).toLong())
  if (failure !is LinkUnavailable || attempt > 10 || backoff <= 3_500L) return backoff
  // Desynchronise the node and operator, then return to normal for prolonged outages.
  return Random.nextLong(2_500L, 3_501L)
}
