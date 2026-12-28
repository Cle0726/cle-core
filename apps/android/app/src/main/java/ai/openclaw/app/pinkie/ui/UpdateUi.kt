package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.BuildConfig
import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.update.PhoneUpdate
import ai.openclaw.app.pinkie.update.PhoneUpdater
import ai.openclaw.app.pinkie.update.UpdateCheckJob
import ai.openclaw.app.pinkie.update.UpdateProblem
import ai.openclaw.app.pinkie.update.UpdateState
import ai.openclaw.app.pinkie.update.UpdateStep
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import java.util.Locale
import kotlin.math.roundToInt

/** Puts the new-version reminder and the update sheet above the whole app. */
@Composable
internal fun UpdateHost(content: @Composable () -> Unit) {
  if (!PhoneUpdater.supported) {
    content()
    return
  }
  val context = LocalContext.current
  val updater = remember { PhoneUpdater.of(context) }
  val state by updater.state.collectAsState()
  val behind = remember { HazeState() }
  val owner = LocalLifecycleOwner.current
  // The reminder waits for the signed-in pages, so it never covers the welcome or the sign-in form.
  val session by (context.applicationContext as NodeApp).pinkie.session.collectAsState()
  val remind = state.banner && session != null
  DisposableEffect(owner, updater) {
    val observer =
      LifecycleEventObserver { _, event ->
        if (event == Lifecycle.Event.ON_RESUME) updater.onFront(true)
        if (event == Lifecycle.Event.ON_PAUSE) updater.onFront(false)
      }
    owner.lifecycle.addObserver(observer)
    onDispose { owner.lifecycle.removeObserver(observer) }
  }
  LaunchedEffect(Unit) { if (updater.automatic) UpdateCheckJob.keep(context) }

  Box(Modifier.fillMaxSize()) {
    // Only recorded for the glass while something of ours is over it.
    Box(if (state.sheetOpen || remind) Modifier.fillMaxSize().hazeSource(behind) else Modifier.fillMaxSize()) { content() }
    UpdateBanner(remind, state, behind, updater, Modifier.align(Alignment.TopCenter))
    if (state.sheetOpen) UpdateSheet(state, behind, updater)
  }
}

/** Slides down from the top without taking over: the page under it keeps working. */
@Composable
private fun UpdateBanner(
  shown: Boolean,
  state: UpdateState,
  behind: HazeState,
  updater: PhoneUpdater,
  modifier: Modifier = Modifier,
) {
  AnimatedVisibility(
    visible = shown,
    enter = slideInVertically(spring(dampingRatio = 0.78f, stiffness = 340f)) { -it } + fadeIn(),
    exit = slideOutVertically(tween(220)) { -it } + fadeOut(tween(220)),
    modifier = modifier,
  ) {
    val update = state.available ?: return@AnimatedVisibility
    val step = state.step
    val colors = LocalGlass.current
    // Counted as the finger moves, not through an animation that catches up later: a quick swipe is only a
    // few events long, and it has to have its distance when it is let go.
    var lifted by remember { mutableFloatStateOf(0f) }
    val threshold = with(LocalDensity.current) { 36.dp.toPx() }
    Column(
      modifier =
        Modifier
          .statusBarsPadding()
          // Below the page's own top bar, whose buttons stay usable.
          .padding(start = 12.dp, end = 12.dp, top = 66.dp)
          .offset { IntOffset(0, lifted.roundToInt()) }
          // Follows the finger upwards; let go early and it comes back.
          .draggable(
            rememberDraggableState { delta -> lifted = (lifted + delta).coerceAtMost(0f) },
            Orientation.Vertical,
            onDragStopped = { velocity ->
              val dismissible = step == UpdateStep.Idle || step is UpdateStep.Failed
              if (dismissible && (lifted < -threshold || velocity < -900f)) {
                updater.later()
              } else {
                animate(lifted, 0f, velocity, spring(dampingRatio = 0.7f, stiffness = 500f)) { at, _ -> lifted = at }
              }
            },
          ).fillMaxWidth()
          .glass(behind, Radii.card, elevation = 18.dp)
          .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) { updater.open() }
          // The buttons give the offer its height; a lone line of words needs the room itself.
          .padding(horizontal = 16.dp, vertical = if (step == UpdateStep.Idle) 10.dp else 14.dp),
      verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      when (step) {
        is UpdateStep.Downloading -> {
          Text("正在下载 ${update.version} · ${percent(step.done, update.size)}%", style = MaterialTheme.typography.titleSmall, color = colors.ink)
          ProgressLine(step.done.toFloat() / update.size)
        }
        UpdateStep.Verifying -> Text("正在核对安装包", style = MaterialTheme.typography.titleSmall, color = colors.ink)
        UpdateStep.Ready -> Text("${update.version} 已下好，点这里安装", style = MaterialTheme.typography.titleSmall, color = colors.ink)
        is UpdateStep.Failed -> Text(step.problem.words, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.error)
        // One line, so the page under it stays in view; what changed is one tap further.
        else -> {
          val title: @Composable (Modifier) -> Unit = {
            Text(
              "新版本 ${update.version}",
              it,
              style = MaterialTheme.typography.titleSmall,
              fontWeight = FontWeight.SemiBold,
              color = colors.ink,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
          }
          val buttons: @Composable () -> Unit = {
            QuietPill("以后再说") { updater.later() }
            MainPill("更新") {
              updater.open()
              updater.start()
            }
          }
          // Large text or a narrow phone gets the buttons on a line of their own.
          if (LocalConfiguration.current.screenWidthDp / LocalDensity.current.fontScale >= 340) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
              title(Modifier.weight(1f))
              buttons()
            }
          } else {
            title(Modifier)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { buttons() }
          }
        }
      }
    }
  }
}

@Composable
private fun UpdateSheet(
  state: UpdateState,
  behind: HazeState,
  updater: PhoneUpdater,
) {
  val update = state.available
  if (update == null) {
    LaunchedEffect(Unit) { updater.close() }
    return
  }
  val colors = LocalGlass.current
  GlassSheet(behind = behind, onClose = updater::close, title = "新版本 ${update.version}") {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
      if (update.notes.isNotEmpty()) {
        GlassGroup {
          Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            update.notes.forEach { Text(it, style = MaterialTheme.typography.bodyMedium, color = colors.ink) }
          }
        }
      }
      Text("当前 ${BuildConfig.VERSION_NAME} · ${megabytes(update.size)} MB", style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
      AnimatedContent(
        targetState = state.step,
        contentKey = { it.javaClass },
        transitionSpec = { (slideInVertically { it / 3 } + fadeIn()) togetherWith fadeOut(tween(120)) },
        label = "update step",
      ) { step -> UpdateActions(step, update, updater) }
    }
  }
}

@Composable
private fun UpdateActions(
  step: UpdateStep,
  update: PhoneUpdate,
  updater: PhoneUpdater,
) {
  val colors = LocalGlass.current
  val context = LocalContext.current
  Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
    when (step) {
      UpdateStep.NeedsPermission -> {
        Status("先允许 Pinkie 安装应用，回来后自动继续")
        MainPill("去设置", Modifier.fillMaxWidth()) { updater.askPermission() }
      }
      is UpdateStep.Downloading -> {
        Status("${percent(step.done, update.size)}% · ${megabytes(step.done)} / ${megabytes(update.size)} MB")
        ProgressLine(step.done.toFloat() / update.size)
        QuietPill("取消", Modifier.fillMaxWidth()) { updater.cancel() }
      }
      UpdateStep.Verifying -> {
        Status("正在核对安装包")
        LinearProgressIndicator(Modifier.fillMaxWidth())
      }
      UpdateStep.Ready -> MainPill("安装", Modifier.fillMaxWidth()) { updater.install() }
      UpdateStep.Installing -> {
        Status("在系统弹窗里确认更新")
        LinearProgressIndicator(Modifier.fillMaxWidth())
        QuietPill("重新打开安装", Modifier.fillMaxWidth()) { updater.install() }
      }
      is UpdateStep.Failed -> {
        Text(step.problem.words, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
        // Nothing can go over what is installed: the way on is the download page, not another try.
        if (step.problem == UpdateProblem.SIGNATURE || step.problem == UpdateProblem.INSTALL_CONFLICT) {
          MainPill("打开下载页", Modifier.fillMaxWidth()) { openDownloadPage(context, update.version) }
        } else {
          MainPill("重试", Modifier.fillMaxWidth()) {
            // A package already fetched and checked only needs handing to the system again.
            if (step.problem in INSTALL_PROBLEMS) updater.install() else updater.start()
          }
        }
      }
      else ->
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
          QuietPill("以后再说", Modifier.weight(1f)) { updater.close() }
          MainPill("更新", Modifier.weight(1f)) { updater.start() }
        }
    }
  }
}

private val INSTALL_PROBLEMS =
  setOf(
    UpdateProblem.INSTALL_ABORTED,
    UpdateProblem.INSTALL_BLOCKED,
    UpdateProblem.INSTALL_FAILED,
    UpdateProblem.NO_SPACE,
  )

@Composable
private fun Status(text: String) {
  Text(text, style = MaterialTheme.typography.bodyMedium, color = LocalGlass.current.ink)
}

@Composable
private fun ProgressLine(fraction: Float) {
  val shown by animateFloatAsState(fraction.coerceIn(0f, 1f), tween(240, easing = LinearEasing), label = "update progress")
  val track = LocalGlass.current.fill
  val round =
    Modifier
      .fillMaxWidth()
      .height(8.dp)
      .clip(CircleShape)
  Box(round.background(track)) {
    Box(Modifier.fillMaxWidth(shown).fillMaxHeight().background(MaterialTheme.colorScheme.primary, CircleShape))
  }
}

/** The settings line: the current version, a dot when there is a newer one, and a check on tap. */
@Composable
internal fun UpdateRow(modifier: Modifier = Modifier) {
  if (!PhoneUpdater.supported) return
  val context = LocalContext.current
  val updater = remember { PhoneUpdater.of(context) }
  val state by updater.state.collectAsState()
  val colors = LocalGlass.current
  val source = remember { MutableInteractionSource() }
  val newer = state.available
  var asked by remember { mutableStateOf(false) }
  val detail =
    when (val step = state.step) {
      UpdateStep.Checking -> "正在检查…"
      UpdateStep.UpToDate -> "${BuildConfig.VERSION_NAME} 已是最新版本"
      is UpdateStep.CheckFailed -> step.problem.words
      is UpdateStep.Downloading -> "正在下载 ${percent(step.done, newer?.size ?: 0)}%"
      else -> newer?.let { "有新版本 ${it.version}" } ?: "当前版本 ${BuildConfig.VERSION_NAME}"
    }
  // A manual check that finds something opens it straight away.
  LaunchedEffect(asked, state.step, newer) {
    if (asked && state.step != UpdateStep.Checking) {
      asked = false
      if (newer != null) updater.open()
    }
  }
  Row(
    modifier =
      modifier
        .fillMaxWidth()
        .jelly(source, down = 0.97f)
        .clickable(interactionSource = source, indication = LocalIndication.current) {
          if (newer != null) {
            updater.open()
          } else {
            asked = true
            updater.check(manual = true)
          }
        }.padding(16.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
      Text("检查更新", style = MaterialTheme.typography.bodyLarge)
      Text(detail, style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
    }
    if (newer != null) Box(Modifier.size(9.dp).background(MaterialTheme.colorScheme.error, CircleShape))
    Icon(PocketGlyph.KeyboardArrowRight, null, Modifier.size(16.dp), tint = colors.inkSoft)
  }
}

private fun percent(
  done: Long,
  size: Long,
): Int = if (size <= 0) 0 else (done * 100 / size).toInt().coerceIn(0, 100)

private fun megabytes(bytes: Long): String = String.format(Locale.ROOT, "%.1f", bytes / 1_048_576.0)

private fun openDownloadPage(
  context: Context,
  version: String,
) {
  val page = "https://github.com/Cle0726/super-pinkie/releases/tag/v$version".toUri()
  try {
    context.startActivity(Intent(Intent.ACTION_VIEW, page).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  } catch (_: ActivityNotFoundException) {
    // No browser on this phone; nothing to open the page with.
  }
}
