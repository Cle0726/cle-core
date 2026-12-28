package ai.openclaw.app.pinkie.update

import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resumeWithException

internal const val MANIFEST_NAME = "phone-latest.json"
private const val RELEASES = "https://github.com/Cle0726/super-pinkie/releases"

/** The same public download accelerators the computer version already uses, tried after GitHub itself. */
private val ACCELERATORS = listOf("https://ghfast.top/", "https://gh-proxy.com/", "https://ghproxy.net/")

/** Where GitHub really serves release files from. */
private val GITHUB_HOSTS = setOf("github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com")

/** One way of reaching the releases page. */
internal data class UpdateRoute(
  val base: String,
  val prefix: String = "",
) {
  fun manifestUrl(): String = "$prefix$base/latest/download/$MANIFEST_NAME"

  fun assetUrl(
    version: String,
    file: String,
  ): String = "$prefix$base/download/v$version/$file"
}

/** The routes to try, and the only addresses a redirect may lead to. */
internal class UpdateRoutes(
  val routes: List<UpdateRoute>,
  private val hosts: Set<String>,
  private val plainHttpHost: String? = null,
) {
  fun allows(url: HttpUrl): Boolean = url.host in hosts && (url.isHttps || url.host == plainHttpHost)

  companion object {
    /** [override] points a test build at a local stand-in; released builds pass an empty string. */
    fun from(override: String): UpdateRoutes {
      val stand = override.trim().trimEnd('/')
      val local = stand.toHttpUrlOrNull()
      if (local != null) {
        return UpdateRoutes(
          listOf(UpdateRoute(stand)),
          setOf(local.host),
          plainHttpHost = local.host.takeUnless { local.isHttps },
        )
      }
      val routes = listOf(UpdateRoute(RELEASES)) + ACCELERATORS.map { UpdateRoute(RELEASES, it) }
      return UpdateRoutes(routes, GITHUB_HOSTS + ACCELERATORS.mapNotNull { it.toHttpUrlOrNull()?.host })
    }
  }
}

internal fun updateHttpClient(): OkHttpClient =
  OkHttpClient
    .Builder()
    .connectTimeout(8, TimeUnit.SECONDS)
    .readTimeout(20, TimeUnit.SECONDS)
    // Every hop is checked by hand, so the address can never wander off unnoticed.
    .followRedirects(false)
    .followSslRedirects(false)
    .build()

internal class ForeignRedirect : IOException("redirected to an unexpected address")

/** GET with redirects followed one checked hop at a time. The caller closes the response. */
internal suspend fun OkHttpClient.getChecked(
  routes: UpdateRoutes,
  url: String,
  headers: Map<String, String> = emptyMap(),
  onCall: (Call) -> Unit = {},
): Response {
  var next = url.toHttpUrlOrNull() ?: throw ForeignRedirect()
  repeat(6) {
    if (!routes.allows(next)) throw ForeignRedirect()
    val request = Request.Builder().url(next).header("User-Agent", "SuperPinkie-Android")
    headers.forEach { (name, value) -> request.header(name, value) }
    val call = newCall(request.build())
    onCall(call)
    val response = call.await()
    if (response.code !in setOf(301, 302, 303, 307, 308)) return response
    val location = response.header("Location")
    response.close()
    next = location?.let(next::resolve) ?: throw ForeignRedirect()
  }
  throw ForeignRedirect()
}

private suspend fun Call.await(): Response =
  suspendCancellableCoroutine { waiting ->
    waiting.invokeOnCancellation { cancel() }
    enqueue(
      object : Callback {
        override fun onFailure(
          call: Call,
          e: IOException,
        ) {
          if (waiting.isActive) waiting.resumeWithException(e)
        }

        override fun onResponse(
          call: Call,
          response: Response,
        ) {
          waiting.resume(response) { _, unused, _ -> unused.close() }
        }
      },
    )
  }
