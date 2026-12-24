package ai.openclaw.app.pinkie.timetable

import android.annotation.SuppressLint
import android.content.Context
import android.net.http.SslError
import android.webkit.CookieManager
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject

/** What signin.js tells about the page: "form", "clear" or "signin". */
internal fun pageSays(message: String): String? = runCatching { (Json.parseToJsonElement(message).jsonObject["action"] as? JsonPrimitive)?.contentOrNull }.getOrNull()

/** The school's own site. The user signs in there; what they typed stays in this phone's encrypted store ([SchoolMemory]). */
class SchoolPage(
  context: Context,
) {
  /** Desktop pages carry the table some phone pages leave out. */
  private val desktopAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"
  var address by mutableStateOf("")

  /** Where the user went in, before the school sent them on. */
  var entrance = ""
    private set
  var progress by mutableStateOf(100)
    private set
  var canGoBack by mutableStateOf(false)
    private set
  var untrusted by mutableStateOf<SslErrorHandler?>(null)
    private set
  var desktop by mutableStateOf(false)
    private set
  val view = WebView(context)
  private val phoneAgent = view.settings.userAgentString

  /** False on a phone whose system web component is years old. */
  val listens = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)

  init {
    setUp()
  }

  @SuppressLint("SetJavaScriptEnabled")
  private fun setUp() {
    view.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      useWideViewPort = true
      loadWithOverviewMode = true
      builtInZoomControls = true
      displayZoomControls = false
      allowFileAccess = false
      allowContentAccess = false
      mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
    }
    CookieManager.getInstance().setAcceptThirdPartyCookies(view, true)
    view.webChromeClient =
      object : WebChromeClient() {
        override fun onProgressChanged(
          view: WebView,
          newProgress: Int,
        ) {
          progress = newProgress
        }
      }
    view.webViewClient =
      object : WebViewClient() {
        // Links into other apps stay out; school sites live in the web page.
        override fun shouldOverrideUrlLoading(
          view: WebView,
          request: WebResourceRequest,
        ): Boolean = request.url.scheme !in setOf("http", "https", "about", "data", "blob")

        override fun doUpdateVisitedHistory(
          view: WebView,
          url: String,
          isReload: Boolean,
        ) {
          address = url
          canGoBack = view.canGoBack()
        }

        override fun onPageFinished(
          view: WebView,
          url: String,
        ) {
          // The sign-in is worth keeping even if the app is closed a moment later.
          CookieManager.getInstance().flush()
        }

        override fun onReceivedSslError(
          view: WebView,
          handler: SslErrorHandler,
          error: SslError,
        ) {
          untrusted?.cancel()
          untrusted = handler
        }
      }
  }

  @SuppressLint("RequiresFeature")
  fun listen(
    everyPage: String,
    onMessage: (origin: String, message: String) -> Unit,
  ) {
    if (listens) WebViewCompat.addWebMessageListener(view, "pinkieTimetable", setOf("*")) { _, message, origin, isMainFrame, _ -> if (isMainFrame) onMessage(origin.toString(), message.data.orEmpty()) }
    if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) WebViewCompat.addDocumentStartJavaScript(view, everyPage, setOf("*"))
  }

  fun go(typed: String) {
    val wanted = typed.trim()
    if (wanted.isEmpty()) return
    entrance = if (wanted.startsWith("http://") || wanted.startsWith("https://")) wanted else "https://$wanted"
    view.loadUrl(entrance)
  }

  fun switchAgent() {
    desktop = !desktop
    view.settings.userAgentString = if (desktop) desktopAgent else phoneAgent
    view.reload()
  }

  fun trust(yes: Boolean) {
    val handler = untrusted ?: return
    untrusted = null
    if (yes) handler.proceed() else handler.cancel()
  }
}
