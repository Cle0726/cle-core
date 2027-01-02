package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.timetable.DEFAULT_SCHOOL_SEARCH_HOME
import ai.openclaw.app.pinkie.timetable.ImportQuestion
import ai.openclaw.app.pinkie.timetable.LastSchool
import ai.openclaw.app.pinkie.timetable.School
import ai.openclaw.app.pinkie.timetable.SchoolAdapter
import ai.openclaw.app.pinkie.timetable.SchoolPage
import ai.openclaw.app.pinkie.timetable.SchoolScripts
import ai.openclaw.app.pinkie.timetable.SchoolVisit
import ai.openclaw.app.pinkie.timetable.TableReading
import ai.openclaw.app.pinkie.timetable.TimetableImport
import ai.openclaw.app.pinkie.timetable.fallbackAnySchool
import ai.openclaw.app.pinkie.timetable.hostOfUrl
import ai.openclaw.app.pinkie.timetable.isSearchEngineUrl
import ai.openclaw.app.pinkie.timetable.isSsoLandingUrl
import ai.openclaw.app.pinkie.timetable.looksLikeSchoolUrl
import ai.openclaw.app.pinkie.timetable.matchAdapter
import ai.openclaw.app.pinkie.timetable.matching
import ai.openclaw.app.pinkie.timetable.openSchoolPage
import ai.openclaw.app.pinkie.timetable.pageSays
import ai.openclaw.app.pinkie.timetable.portalCandidatesFor
import ai.openclaw.app.pinkie.timetable.probeFirstReachablePortal
import android.content.ActivityNotFoundException
import android.content.Intent
import android.webkit.CookieManager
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
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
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
import androidx.core.net.toUri
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonPrimitive

@Composable
internal fun SchoolsScreen(
  app: NodeApp,
  onBack: () -> Unit,
  onPick: (School, SchoolAdapter, String?) -> Unit,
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
      RoundButton(PocketGlyph.KeyboardArrowLeft, "返回", behind, onClick = onBack)
      GlassField(value = typed, onValueChange = { typed = it }, label = "学校或网址", modifier = Modifier.weight(1f))
    }
    LazyColumn(modifier = Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
      if (looksLikeSchoolUrl(typed)) {
        item(key = "open-url") {
          Column(modifier = Modifier.fillMaxWidth().clip(Radii.cell).background(colors.cell)) {
            PanelRow("打开网址：${typed.trim()}") {
              val (fallbackSchool, fallbackAdapter) = schools.fallbackAnySchool()
              onPick(fallbackSchool, fallbackAdapter, typed.trim())
            }
          }
        }
      } else if (typed.isBlank()) {
        item(key = "open-browser") {
          Column(modifier = Modifier.fillMaxWidth().clip(Radii.cell).background(colors.cell)) {
            PanelRow("浏览器登录") {
              val (fallbackSchool, fallbackAdapter) = schools.fallbackAnySchool()
              onPick(fallbackSchool, fallbackAdapter, DEFAULT_SCHOOL_SEARCH_HOME)
            }
          }
        }
      }
      items(schools.matching(typed), key = { it.id }) { school ->
        Column(modifier = Modifier.fillMaxWidth().clip(Radii.cell).background(colors.cell)) {
          PanelRow(school.name) {
            val only = school.adapters.singleOrNull()
            if (only != null) onPick(school, only, null) else open = school.id.takeIf { it != open }
          }
          if (open == school.id) {
            school.adapters.forEach { adapter ->
              GroupLine()
              Text(adapter.name, style = MaterialTheme.typography.bodyMedium, color = colors.inkSoft, modifier = Modifier.fillMaxWidth().clickable { onPick(school, adapter, null) }.padding(start = 28.dp, end = 16.dp, top = 14.dp, bottom = 14.dp))
            }
          }
        }
      }
    }
  }
}

@Composable
internal fun TimetableImportScreen(
  app: NodeApp,
  school: School,
  adapter: SchoolAdapter,
  initialUrl: String? = null,
  onBack: () -> Unit,
  onDone: (needsSetup: Boolean) -> Unit,
) {
  val context = LocalContext.current
  var attempt by remember { mutableStateOf(0) }
  var lost by remember(attempt) { mutableStateOf(false) }
  val page = remember(context, attempt) { openSchoolPage { SchoolPage(context) { lost = true } } }
  if (page == null || lost) {
    BackHandler(onBack = onBack)
    Column(
      modifier = Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp),
      verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
    ) {
      Text(if (lost) "教务网页已关闭，请重试。" else "无法打开教务网页，请先启用或更新系统网页组件（WebView）。")
      MainPill("重试", modifier = Modifier.fillMaxWidth()) { attempt++ }
      QuietPill("返回", modifier = Modifier.fillMaxWidth(), onClick = onBack)
    }
    return
  }
  SchoolBrowser(app, school, adapter, initialUrl, onBack, onDone, page)
}

@Composable
private fun SchoolBrowser(
  app: NodeApp,
  school: School,
  adapter: SchoolAdapter,
  initialUrl: String?,
  onBack: () -> Unit,
  onDone: (needsSetup: Boolean) -> Unit,
  page: SchoolPage,
) {
  val context = LocalContext.current
  val answers = remember { mutableMapOf<String, String>() }
  val scope = rememberCoroutineScope()
  val importing =
    remember {
      val model = TableReading.model(app, scope)
      TimetableImport(school.name, app.timetable, answers, model) { script -> page.view.evaluateJavascript(script, null) }
    }
  val state by importing.state.collectAsState()
  val focus = LocalFocusManager.current
  val behind = rememberHazeState()

  val visit = remember { SchoolVisit(app.schools) }
  var allSchools by remember { mutableStateOf<List<School>>(emptyList()) }
  var activeSchool by remember { mutableStateOf(school) }
  var activeAdapter by remember { mutableStateOf(adapter) }
  var keep by remember { mutableStateOf(app.schools.keep) }
  var signedIn by remember { mutableStateOf(false) }
  var scanning by remember { mutableStateOf(false) }
  var trouble by remember { mutableStateOf<String?>(null) }
  var statusNote by remember { mutableStateOf<String?>(null) }
  val autoNavigatedUrls = remember { mutableSetOf<String>() }
  var portalProbeJob by remember { mutableStateOf<Job?>(null) }

  fun syncMatchedSchool(address: String) {
    if (adapter.readsByModel || adapter.url.isNotBlank() || allSchools.isEmpty()) return
    val matched = allSchools.matchAdapter(address)
    if (matched != null) {
      if (activeSchool.id != matched.first.id || activeAdapter != matched.second) {
        activeSchool = matched.first
        activeAdapter = matched.second
      }
    } else if (activeSchool.id != school.id || activeAdapter != adapter) {
      activeSchool = school
      activeAdapter = adapter
    }
  }

  fun rememberedEntrance(): String {
    if (adapter.readsByModel) {
      return adapter.url.ifBlank {
        page.entrance.takeIf { it.isNotBlank() && !isSearchEngineUrl(it) } ?: page.view.url.orEmpty()
      }
    }
    if (activeAdapter.url.isNotBlank() && !isSsoLandingUrl(activeAdapter.url) && isSsoLandingUrl(page.address)) {
      return activeAdapter.url
    }
    if (page.entrance.isNotBlank() && !isSearchEngineUrl(page.entrance)) return page.entrance
    return page.address
  }

  fun redirectKnownPortalIfNeeded(currentAddress: String): Boolean {
    val target = activeAdapter.url.trim()
    if (target.isEmpty() || isSsoLandingUrl(target)) return false
    if (hostOfUrl(target) == hostOfUrl(currentAddress)) return false
    if (!autoNavigatedUrls.add(target)) return false
    statusNote = "已登录，正在自动进入教务系统…"
    page.go(target)
    return true
  }

  fun handleNeedPortal(currentAddress: String) {
    syncMatchedSchool(currentAddress)
    if (redirectKnownPortalIfNeeded(currentAddress)) return
    if (portalProbeJob?.isActive == true) return
    val candidates = portalCandidatesFor(currentAddress).filter { it !in autoNavigatedUrls }
    if (candidates.isEmpty()) {
      statusNote = "已登录，请从页面菜单打开教务系统或输入教务网址"
      return
    }
    autoNavigatedUrls.addAll(candidates)
    statusNote = "已登录，正在自动寻找教务系统…"
    portalProbeJob =
      scope.launch {
        val reachable = probeFirstReachablePortal(candidates)
        portalProbeJob = null
        if (reachable != null) {
          statusNote = "找到教务入口，正在进入…"
          page.go(reachable)
        } else {
          statusNote = "已登录，请从页面菜单打开教务系统或输入教务网址"
        }
      }
  }

  fun read(asking: TimetableImport.Asking) {
    syncMatchedSchool(page.address)
    importing.begin(asking, school = activeSchool.name, usesModel = activeAdapter.readsByModel)
    page.view.evaluateJavascript(SchoolScripts(app.assets).runnable(activeAdapter), null)
  }

  fun finishLoginInBackground() {
    syncMatchedSchool(page.address)
    val currentUrl = page.address
    if (!currentUrl.startsWith("http") || isSearchEngineUrl(currentUrl)) return
    if (adapter.readsByModel) {
      page.view.evaluateJavascript("window.pinkieFindSchedule?.()", null)
      return
    }
    keep = true
    app.schools.keep = true
    val useDedicated = activeAdapter.url.isNotBlank() && !activeAdapter.readsByModel
    val fallback = allSchools.fallbackAnySchool()
    val chosenSchool = if (useDedicated) activeSchool else fallback.first
    val chosenAdapter = if (useDedicated) activeAdapter else fallback.second
    app.schoolWatch.startBackgroundDiscovery(
      LastSchool(
        id = chosenSchool.id,
        script = chosenAdapter.script,
        address = rememberedEntrance(),
        page = currentUrl,
        desktop = page.desktop,
        answers = answers.toMap(),
      ),
    )
    onDone(false)
  }

  DisposableEffect(Unit) {
    onDispose { portalProbeJob?.cancel() }
  }

  LaunchedEffect(Unit) {
    allSchools = withContext(Dispatchers.IO) { runCatching { SchoolScripts(app.assets).schools() }.getOrDefault(emptyList()) }
    page.listen(SchoolScripts(app.assets).signIn(browser = adapter.readsByModel), browser = adapter.readsByModel) { origin, message ->
      if (page.failing) return@listen
      if (adapter.readsByModel) {
        val action = pageSays(message)
        if (action == "signin") {
          if (!isSearchEngineUrl(origin)) visit.receive(origin, message)
          return@listen
        }
        val current = page.view.url ?: return@listen
        if (isSearchEngineUrl(current) || hostOfUrl(origin) != hostOfUrl(current)) return@listen
        visit.receive(origin, message)?.let { page.view.evaluateJavascript(it, null) }
        when (action) {
          "form", "qr" -> {
            if (page.entrance.isBlank()) page.recordSchoolEntrance(current)
            importing.cancel()
            signedIn = false
            scanning = action == "qr"
            statusNote = null
          }
          "clear", "portal" -> {
            if (action == "portal" && !signedIn) return@listen
            if (page.entrance.isBlank()) page.recordSchoolEntrance(current)
            signedIn = true
            scanning = false
            trouble = null
            CookieManager.getInstance().flush()
            app.schoolWatch.rememberSignedInSite(
              LastSchool(
                id = activeSchool.id,
                script = activeAdapter.script,
                address = rememberedEntrance(),
                page = current,
                desktop = page.desktop,
                answers = answers.toMap(),
              ),
            )
            if (!importing.state.value.finished) read(TimetableImport.Asking.OnlyNew)
          }
          else -> if (signedIn) importing.receive(message)
        }
        return@listen
      }
      importing.receive(message)
      visit.receive(origin, message)?.let { page.view.evaluateJavascript(it, null) }
      when (pageSays(message)) {
        "form" -> {
          signedIn = false
          scanning = false
          statusNote = null
          page.recordSchoolEntrance(page.address)
        }
        "qr" -> {
          signedIn = false
          scanning = true
          statusNote = null
          page.recordSchoolEntrance(page.address)
        }
        "clear" -> {
          if (isSearchEngineUrl(page.address)) {
            signedIn = false
            scanning = false
            statusNote = null
            return@listen
          }
          signedIn = true
          scanning = false
          trouble = null
          syncMatchedSchool(page.address)
          if (activeAdapter.url.isNotBlank()) {
            app.schoolWatch.rememberSignedInSite(
              LastSchool(
                id = activeSchool.id,
                script = activeAdapter.script,
                address = rememberedEntrance(),
                page = page.address,
                desktop = page.desktop,
                answers = answers.toMap(),
              ),
            )
          }
          if (isSsoLandingUrl(page.address) && redirectKnownPortalIfNeeded(page.address)) return@listen
          statusNote = null
          if (!importing.state.value.finished) read(TimetableImport.Asking.OnlyNew)
        }
        "needPortal" -> handleNeedPortal(page.address)
      }
    }
    val last = app.schools.last
    val hasCourses =
      app.timetable.state.value.courses
        .isNotEmpty()
    // A school shortcut opens its public homepage. Automatic revisits use the saved page instead.
    val start =
      initialUrl
        ?: adapter.url.takeIf { adapter.readsByModel && it.isNotBlank() }
        ?: if (last?.id == school.id && last.script == adapter.script && (adapter.url.isNotBlank() || hasCourses)) {
          last.page.takeIf { adapter.readsByModel && it.isNotBlank() } ?: last.address
        } else {
          adapter.url
        }
    page.address = start
    syncMatchedSchool(start)
    page.go(start)
  }
  LaunchedEffect(state.finished) {
    if (state.finished) {
      if (!adapter.readsByModel || keep) {
        val current = if (adapter.readsByModel) page.view.url.orEmpty() else page.address
        app.schoolWatch.begin(LastSchool(activeSchool.id, activeAdapter.script, rememberedEntrance(), page = current, desktop = page.desktop, answers = answers.toMap()), importing.notices, importing.table)
      } else {
        app.schools.last = null
      }
      onDone(state.needsSetup)
    }
  }
  BackHandler { if (page.canGoBack) page.view.goBack() else onBack() }

  Box(modifier = Modifier.fillMaxSize()) {
    Backdrop(modifier = Modifier.hazeSource(behind))
    Column(modifier = Modifier.fillMaxSize().safeDrawingPadding()) {
      Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).height(64.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        RoundButton(PocketGlyph.KeyboardArrowLeft, "返回", behind, onClick = onBack)
        GlassField(
          value = page.address,
          onValueChange = { page.address = it },
          label = "教务网址",
          keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
          keyboardActions =
            KeyboardActions(
              onGo = {
                focus.clearFocus()
                portalProbeJob?.cancel()
                portalProbeJob = null
                statusNote = null
                page.go(page.address)
              },
            ),
          modifier = Modifier.weight(1f),
        )
        RoundButton(if (page.desktop) PocketGlyph.PhoneAndroid else PocketGlyph.DesktopWindows, if (page.desktop) "手机版网页" else "电脑版网页", behind, onClick = page::switchAgent)
      }
      Box(modifier = Modifier.fillMaxWidth().height(3.dp)) {
        if (page.progress < 100) LinearProgressIndicator(progress = { page.progress / 100f }, modifier = Modifier.fillMaxWidth())
      }
      // Without the clip a page's first frame paints over the bar above it.
      Box(modifier = Modifier.fillMaxWidth().weight(1f).clipToBounds()) {
        AndroidView(factory = { page.view }, onRelease = { it.destroy() }, modifier = Modifier.fillMaxSize())
        // The browser's own error page is in English; the line below says it instead.
        if (page.unreachable) Box(Modifier.matchParentSize().background(LocalGlass.current.base))
      }
      Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val line =
          when {
            !page.listens -> "请先更新手机的系统网页组件（WebView）"
            page.unreachable -> "网页打不开"
            state.reading -> state.message ?: "正在读课表…"
            state.trouble != null -> state.trouble.orEmpty()
            // Saved, and about to leave this page: nothing left to read or to press.
            state.finished -> "已导入"
            isSearchEngineUrl(page.address) -> "搜索学校官网"
            statusNote != null -> statusNote.orEmpty()
            signedIn -> state.message ?: "正在找课表…"
            trouble != null -> trouble.orEmpty()
            scanning -> if (adapter.readsByModel) "等待扫码" else "微信扫码登录后自动导入"
            else -> "在学校页面登录"
          }
        Text(line, style = MaterialTheme.typography.bodyMedium, color = if (state.trouble != null || page.unreachable) MaterialTheme.colorScheme.error else LocalGlass.current.inkSoft, maxLines = 2)
        if (state.reading) {
          LinearProgressIndicator(modifier = Modifier.fillMaxWidth().clip(Radii.cell))
          QuietPill("取消", modifier = Modifier.fillMaxWidth()) { importing.cancel("已取消") }
        }
        if (state.trouble != null || page.unreachable) {
          MainPill("重试", enabled = page.progress == 100, modifier = Modifier.fillMaxWidth()) { page.view.reload() }
          if (page.unreachable && page.address == adapter.url && adapter.portal.startsWith("https://")) {
            QuietPill("教务管理系统（师生）", modifier = Modifier.fillMaxWidth()) { page.go(adapter.portal) }
          }
        }
        Column(modifier = Modifier.fillMaxWidth().clip(Radii.cell).background(LocalGlass.current.cell)) {
          SwitchRow(if (adapter.readsByModel) "自动更新" else "保持登录", on = keep, enabled = true) {
            keep = it
            app.schools.keep = it
          }
        }
        if (scanning && !page.unreachable) {
          MainPill(text = "存二维码，去微信扫", enabled = page.progress == 100, modifier = Modifier.fillMaxWidth()) {
            scope.launch {
              trouble =
                if (!page.saveCode()) {
                  "二维码没有存成功，请截屏后用微信扫"
                } else {
                  try {
                    context.startActivity(Intent(Intent.ACTION_VIEW, "weixin://".toUri()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    "在微信「扫一扫」里从相册选二维码"
                  } catch (_: ActivityNotFoundException) {
                    "没有找到微信，二维码已存到相册"
                  }
                }
            }
          }
        }
        if ((!adapter.readsByModel || !signedIn) && page.address.startsWith("http") && !isSearchEngineUrl(page.address) && !page.unreachable && !state.finished && !state.reading && !scanning && state.trouble == null) {
          MainPill(text = if (adapter.readsByModel) "找课表" else "登录完成，后台找课表", enabled = page.progress == 100, modifier = Modifier.fillMaxWidth()) { finishLoginInBackground() }
        }
      }
    }
    state.question?.let { question ->
      // The callbacks name the question themselves: one kept from the sheet before would answer nothing.
      QuestionSheet(
        question,
        behind,
        onDismiss = {
          importing.dismiss(question)
          // Looked at and turned down: the saved classes stay, and this page is not brought up again.
          if (question is ImportQuestion.Review) app.schoolWatch.dismissChange()
        },
        onAnswer = { answer ->
          importing.reply(question, answer)
          if (question is ImportQuestion.Review && answer.content == "false") app.schoolWatch.dismissChange()
        },
      )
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
      is ImportQuestion.Review -> {
        Column(
          modifier = Modifier.fillMaxWidth().heightIn(max = 360.dp).verticalScroll(rememberScrollState()),
          verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
          question.text.split('\n').filter { it.isNotBlank() }.forEach { line ->
            val cell =
              Modifier
                .fillMaxWidth()
                .clip(Radii.cell)
                .background(LocalGlass.current.cell)
                .padding(horizontal = 14.dp, vertical = 10.dp)
            Text(line, style = MaterialTheme.typography.bodyMedium, modifier = cell)
          }
        }
        MainPill(question.confirm, modifier = Modifier.fillMaxWidth().padding(top = 16.dp)) { onAnswer(JsonPrimitive(true)) }
        QuietPill("不对，不存", modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) { onAnswer(JsonPrimitive(false)) }
      }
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
                  .background(if (index == question.selected) LocalGlass.current.picked else LocalGlass.current.cell)
                  .clickable { onAnswer(JsonPrimitive(index)) }
                  .padding(16.dp),
            )
          }
        }
    }
  }
}
