package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.timetable.ImportQuestion
import ai.openclaw.app.pinkie.timetable.LastSchool
import ai.openclaw.app.pinkie.timetable.School
import ai.openclaw.app.pinkie.timetable.SchoolAdapter
import ai.openclaw.app.pinkie.timetable.SchoolScripts
import ai.openclaw.app.pinkie.timetable.SchoolVisit
import ai.openclaw.app.pinkie.timetable.TimetableImport
import ai.openclaw.app.pinkie.timetable.matching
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
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.DesktopWindows
import androidx.compose.material.icons.filled.PhoneAndroid
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonPrimitive

@Composable
internal fun SchoolsScreen(
  app: NodeApp,
  onBack: () -> Unit,
  onPick: (School, SchoolAdapter) -> Unit,
) {
  val schools by produceState<List<School>>(emptyList()) {
    // The user's own school first.
    value = withContext(Dispatchers.IO) { SchoolScripts(app.assets).schools().sortedByDescending { it.id == app.schools.last?.id } }
  }
  var typed by rememberSaveable { mutableStateOf("") }
  // A school with several systems asks which one.
  var open by remember { mutableStateOf<String?>(null) }
  val behind = rememberHazeState()
  val colors = LocalGlass.current
  BackHandler(onBack = onBack)
  Backdrop(modifier = Modifier.hazeSource(behind))
  Column(modifier = Modifier.fillMaxSize().safeDrawingPadding().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
    Row(modifier = Modifier.fillMaxWidth().height(64.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
      RoundButton(Icons.AutoMirrored.Filled.ArrowBack, "返回", behind, onClick = onBack)
      GlassField(value = typed, onValueChange = { typed = it }, label = "搜学校", modifier = Modifier.weight(1f))
    }
    LazyColumn(modifier = Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
      items(schools.matching(typed), key = { it.id }) { school ->
        Column(modifier = Modifier.fillMaxWidth().clip(Radii.cell).background(colors.cell)) {
          PanelRow(school.name) {
            val only = school.adapters.singleOrNull()
            if (only != null) onPick(school, only) else open = school.id.takeIf { it != open }
          }
          if (open == school.id) {
            school.adapters.forEach { adapter ->
              GroupLine()
              Text(adapter.name, style = MaterialTheme.typography.bodyMedium, color = colors.inkSoft, modifier = Modifier.fillMaxWidth().clickable { onPick(school, adapter) }.padding(start = 28.dp, end = 16.dp, top = 14.dp, bottom = 14.dp))
            }
          }
        }
      }
    }
  }
}

/** The school's own site. The user signs in there; what they typed stays in this phone's encrypted store (SchoolMemory). */
private class SchoolPage(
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

@Composable
internal fun TimetableImportScreen(
  app: NodeApp,
  school: School,
  adapter: SchoolAdapter,
  onBack: () -> Unit,
  onDone: (needsSetup: Boolean) -> Unit,
) {
  val context = LocalContext.current
  val page = remember { SchoolPage(context) }
  val importing = remember { TimetableImport(school.name, app.timetable) { script -> page.view.evaluateJavascript(script, null) } }
  val state by importing.state.collectAsState()
  val focus = LocalFocusManager.current
  val behind = rememberHazeState()

  val visit = remember { SchoolVisit(app.schools) }
  var keep by remember { mutableStateOf(app.schools.keep) }

  LaunchedEffect(Unit) {
    page.listen(SchoolScripts(app.assets).signIn()) { origin, message ->
      importing.receive(message)
      visit.receive(origin, message)?.let { page.view.evaluateJavascript(it, null) }
    }
    val last = app.schools.last
    val start = if (last?.id == school.id && last.script == adapter.script) last.address else adapter.url
    page.address = start
    page.go(start)
  }
  LaunchedEffect(state.finished) {
    if (state.finished) {
      app.schools.last = LastSchool(school.id, adapter.script, page.entrance)
      onDone(state.needsSetup)
    }
  }
  BackHandler { if (page.canGoBack) page.view.goBack() else onBack() }

  Box(modifier = Modifier.fillMaxSize()) {
    Backdrop(modifier = Modifier.hazeSource(behind))
    Column(modifier = Modifier.fillMaxSize().safeDrawingPadding()) {
      Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).height(64.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        RoundButton(Icons.AutoMirrored.Filled.ArrowBack, "返回", behind, onClick = onBack)
        GlassField(
          value = page.address,
          onValueChange = { page.address = it },
          label = "教务网址",
          keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
          keyboardActions =
            KeyboardActions(
              onGo = {
                focus.clearFocus()
                page.go(page.address)
              },
            ),
          modifier = Modifier.weight(1f),
        )
        RoundButton(if (page.desktop) Icons.Default.PhoneAndroid else Icons.Default.DesktopWindows, if (page.desktop) "手机版网页" else "电脑版网页", behind, onClick = page::switchAgent)
      }
      Box(modifier = Modifier.fillMaxWidth().height(3.dp)) {
        if (page.progress < 100) LinearProgressIndicator(progress = { page.progress / 100f }, modifier = Modifier.fillMaxWidth())
      }
      // Without the clip a page's first frame paints over the bar above it.
      AndroidView(factory = { page.view }, onRelease = { it.destroy() }, modifier = Modifier.fillMaxWidth().weight(1f).clipToBounds())
      Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val line = if (page.listens) state.message ?: "登录后打开课表那一页" else "请先更新手机的系统网页组件（WebView）"
        Text(line, style = MaterialTheme.typography.bodyMedium, color = LocalGlass.current.inkSoft, maxLines = 2)
        Column(modifier = Modifier.fillMaxWidth().clip(Radii.cell).background(LocalGlass.current.cell)) {
          SwitchRow("保持登录", on = keep, enabled = true) {
            keep = it
            app.schools.keep = it
          }
        }
        MainPill(text = "导入课表", enabled = page.listens && page.progress == 100, modifier = Modifier.fillMaxWidth()) {
          importing.begin()
          page.view.evaluateJavascript(SchoolScripts(app.assets).runnable(adapter), null)
        }
      }
    }
    state.question?.let { question ->
      QuestionSheet(question, behind, onDismiss = { importing.dismiss(question) }) { answer -> importing.reply(question, answer) }
    }
    if (page.untrusted != null) {
      GlassSheet(behind = behind, onClose = { page.trust(false) }, title = "这个网站的安全证书有问题") {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          QuietPill("仍然打开", modifier = Modifier.weight(1f)) { page.trust(true) }
          MainPill("不打开", modifier = Modifier.weight(1f)) { page.trust(false) }
        }
      }
    }
  }
}

@Composable
private fun QuestionSheet(
  question: ImportQuestion,
  behind: HazeState,
  onDismiss: () -> Unit,
  onAnswer: (JsonPrimitive) -> Unit,
) {
  GlassSheet(behind = behind, onClose = onDismiss, title = question.title) {
    when (question) {
      is ImportQuestion.Say -> {
        Text(question.text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState()))
        MainPill(question.confirm, modifier = Modifier.fillMaxWidth().padding(top = 16.dp)) { onAnswer(JsonPrimitive(true)) }
      }
      is ImportQuestion.Type -> {
        var typed by remember(question.id) { mutableStateOf(question.value) }
        if (question.text.isNotBlank()) Text(question.text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.padding(bottom = 10.dp))
        GlassField(value = typed, onValueChange = { typed = it }, label = "")
        Problem(question.problem.ifBlank { null }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
        MainPill("确定", modifier = Modifier.fillMaxWidth().padding(top = 14.dp)) { onAnswer(JsonPrimitive(typed)) }
      }
      is ImportQuestion.Pick ->
        LazyColumn(modifier = Modifier.fillMaxWidth().heightIn(max = 420.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
          itemsIndexed(question.items) { index, item ->
            Text(
              item,
              style = MaterialTheme.typography.bodyLarge,
              fontWeight = if (index == question.selected) FontWeight.SemiBold else FontWeight.Normal,
              modifier =
                Modifier
                  .fillMaxWidth()
                  .clip(Radii.cell)
                  .background(if (index == question.selected) LocalGlass.current.mine else LocalGlass.current.cell)
                  .clickable { onAnswer(JsonPrimitive(index)) }
                  .padding(16.dp),
            )
          }
        }
    }
  }
}
