package ai.openclaw.app.pinkie.timetable

import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.net.http.SslError
import android.os.Environment
import android.os.Message
import android.provider.MediaStore
import android.util.Log
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.view.drawToBitmap
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import java.io.IOException

/** What signin.js tells about the page: "form", "qr", "clear" or "signin". */
internal fun pageSays(message: String): String? = runCatching { (Json.parseToJsonElement(message).jsonObject["action"] as? JsonPrimitive)?.contentOrNull }.getOrNull()

// The system WebView provider can be unavailable, for example during its own update.
internal fun openSchoolPage(create: () -> SchoolPage): SchoolPage? =
  try {
    create()
  } catch (_: RuntimeException) {
    null
  } catch (_: LinkageError) {
    null
  }

/** The school's own site. The user signs in there; what they typed stays in this phone's encrypted store ([SchoolMemory]). */
class SchoolPage(
  context: Context,
  private val onRendererGone: () -> Unit,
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

  /** The page did not come: no network, or nobody at that address. */
  var unreachable by mutableStateOf(false)
    private set

  /** The load under way has failed; what runs in the error page is not the school. */
  var failing = false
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
      javaScriptCanOpenWindowsAutomatically = true
      setSupportMultipleWindows(true)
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

        // Pages that open a second window get the same one when it carries a real web URL.
        override fun onCreateWindow(
          view: WebView,
          isDialog: Boolean,
          isUserGesture: Boolean,
          resultMsg: Message?,
        ): Boolean {
          val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
          val popup = WebView(view.context)
          var handled = false

          fun forward(target: String): Boolean {
            if (handled) return true
            if (target.startsWith("http://") || target.startsWith("https://")) {
              handled = true
              view.loadUrl(target)
              popup.stopLoading()
              popup.destroy()
              return true
            }
            if (target.isNotEmpty() && target != "about:blank") {
              handled = true
              popup.stopLoading()
              popup.destroy()
              return true
            }
            return false
          }
          popup.webViewClient =
            object : WebViewClient() {
              override fun shouldOverrideUrlLoading(
                popupView: WebView,
                request: WebResourceRequest,
              ): Boolean = forward(request.url.toString())

              override fun onPageStarted(
                popupView: WebView,
                url: String?,
                favicon: Bitmap?,
              ) {
                forward(url.orEmpty())
              }
            }
          transport.webView = popup
          resultMsg.sendToTarget()
          return true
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

        override fun onRenderProcessGone(
          view: WebView,
          detail: RenderProcessGoneDetail,
        ): Boolean {
          failing = true
          // The owner removes and destroys this view. Never reload the dead renderer.
          onRendererGone()
          return true
        }

        override fun onPageStarted(
          view: WebView,
          url: String,
          favicon: Bitmap?,
        ) {
          failing = false
        }

        override fun onReceivedError(
          view: WebView,
          request: WebResourceRequest,
          error: WebResourceError,
        ) {
          if (!request.isForMainFrame) return
          Log.w("PinkieTimetable", "page not opened: ${error.errorCode} ${error.description}")
          failing = true
          unreachable = true
        }

        override fun onPageFinished(
          view: WebView,
          url: String,
        ) {
          // Only a finished load takes the cover off, so that the error page never shows while trying again.
          unreachable = failing
          if (!failing) afterLoad?.let { view.evaluateJavascript(it, null) }
          // The sign-in is worth keeping even if the app is closed a moment later.
          CookieManager.getInstance().flush()
        }

        override fun onReceivedSslError(
          view: WebView,
          handler: SslErrorHandler,
          error: SslError,
        ) {
          untrusted?.cancel()
          if (browserMode) {
            handler.cancel()
            if (hostOfUrl(error.url) == hostOfUrl(view.url.orEmpty())) {
              failing = true
              unreachable = true
            }
            return
          }
          untrusted = handler
        }
      }
  }

  private var afterLoad: String? = null
  private var browserMode = false

  @SuppressLint("RequiresFeature")
  fun listen(
    everyPage: String,
    browser: Boolean = false,
    onMessage: (origin: String, message: String) -> Unit,
  ) {
    browserMode = browser
    if (listens) WebViewCompat.addWebMessageListener(view, "pinkieTimetable", setOf("*")) { _, message, origin, isMainFrame, _ -> if (isMainFrame) onMessage(origin.toString(), message.data.orEmpty()) }
    if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
      WebViewCompat.addDocumentStartJavaScript(view, everyPage, setOf("*"))
    } else {
      afterLoad = everyPage
    }
  }

  fun recordSchoolEntrance(urlString: String) {
    val (normalized, _) = normalizeSchoolUrl(urlString) ?: return
    if (!isSearchEngineUrl(normalized)) entrance = normalized
  }

  fun go(typed: String) {
    val (target, _) = resolveSchoolInput(typed) ?: return
    if (!isSearchEngineUrl(target)) entrance = target
    address = target
    view.loadUrl(target)
  }

  /** The code on the page goes to the photos: a phone cannot scan its own screen. */
  suspend fun saveCode(): Boolean {
    if (view.width == 0 || view.height == 0) return false
    val picture = view.drawToBitmap()
    val photos = view.context.contentResolver
    return withContext(Dispatchers.IO) {
      val details =
        ContentValues().apply {
          put(MediaStore.Images.Media.DISPLAY_NAME, "pinkie-signin-${System.currentTimeMillis()}.png")
          put(MediaStore.Images.Media.MIME_TYPE, "image/png")
          put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/Pinkie")
        }
      try {
        val place = photos.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, details) ?: return@withContext false
        photos.openOutputStream(place)?.use { picture.compress(Bitmap.CompressFormat.PNG, 100, it) } ?: false
      } catch (_: IOException) {
        false
      }
    }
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
