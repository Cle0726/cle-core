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
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

private val updateBannerTop = 66.dp
internal val LocalUpdateHeight = compositionLocalOf { 0.dp }

internal fun chatHeaderHeight(banner: Dp): Dp = maxOf(80.dp, updateBannerTop + banner)

internal fun dismissUpdate(
  liftDp: Float,
  velocityPx: Float,
): Boolean = liftDp <= -36f || (liftDp < 0f && velocityPx < -900f)

private val LocalUpdateOrigin = compositionLocalOf<(GrowFrom) -> Unit> { {} }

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

  var origin by remember { mutableStateOf(GrowFrom(Rect.Zero, 0f)) }
  var bannerHeight by remember { mutableStateOf(0.dp) }
  val density = LocalDensity.current
  CompositionLocalProvider(LocalUpdateOrigin provides { origin = it }, LocalUpdateHeight provides (if (remind) bannerHeight else 0.dp)) {
    Box(Modifier.fillMaxSize()) {
      Box(if (remind) Modifier.fillMaxSize().hazeSource(behind) else Modifier.fillMaxSize()) { content() }
      UpdateBanner(remind, state, behind, updater, Modifier.align(Alignment.TopCenter)) { height ->
        bannerHeight = with(density) { height.toDp() }
      }
      Presence(origin.takeIf { state.sheetOpen }) { from ->
        GrowingPage(from, updater::close) { pull -> UpdateSheet(state, pull, updater) }
      }
    }
  }
}

/** Slides down from the top without taking over: the page under it keeps working. */
@Composable
private fun UpdateBanner(
  shown: Boolean,
  state: UpdateState,
  behind: HazeState,
  updater: PhoneUpdater,
  modifier: Modifier,
  onHeight: (Int) -> Unit,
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
    val point = LocalUpdateOrigin.current
    var place by remember { mutableStateOf(Rect.Zero) }
    val dismissible = step == UpdateStep.Idle || step is UpdateStep.Failed
    var lifted by remember(update.versionCode, dismissible) { mutableFloatStateOf(0f) }
    Column(
      modifier =
        Modifier
          .statusBarsPadding()
          // Below the page's own top bar, whose buttons stay usable.
          .padding(start = 12.dp, end = 12.dp, top = updateBannerTop)
          .onSizeChanged { onHeight(it.height) }
          // Count displacement from the original touch through release, even when a
          // slow display coalesces the intermediate motion into the last event.
          .pointerInput(update.versionCode, dismissible) {
            coroutineScope {
              var settle: Job? = null
              awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                settle?.cancel()
                val start = lifted
                val tracker = VelocityTracker()
                tracker.addPosition(down.uptimeMillis, down.position)
                var dragging = false
                var dismissed = false
                try {
                  while (true) {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    val finger = event.changes.singleOrNull { it.id == down.id } ?: break
                    if (finger.isConsumed || event.changes.size != 1) break
                    val delta = finger.position - down.position
                    tracker.addPosition(finger.uptimeMillis, finger.position)
                    if (!dragging && abs(delta.y) > viewConfiguration.touchSlop && abs(delta.y) > abs(delta.x)) dragging = true
                    if (dragging) {
                      finger.consume()
                      lifted = (start + delta.y).coerceAtMost(0f)
                    }
                    if (!finger.pressed) {
                      if (dragging && dismissible && dismissUpdate(lifted / density, tracker.calculateVelocity().y)) {
                        dismissed = true
                        updater.later()
                      }
                      break
                    }
                  }
                } finally {
                  if (!dismissed && lifted != 0f) {
                    settle =
                      launch {
                        animate(lifted, 0f, animationSpec = spring(dampingRatio = 0.7f, stiffness = 500f)) { at, _ -> lifted = at }
                      }
                  }
                }
              }
            }
          }
          // Keep the gesture target stationary while the paper moves under the finger.
          .offset { IntOffset(0, lifted.roundToInt()) }
          .fillMaxWidth()
          .onGloballyPositioned { place = it.boundsInWindow() }
          .glass(behind, Radii.paper, Material.Hero)
          .airmail()
          .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {
            point(GrowFrom(place, 0f))
            updater.open()
          }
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
              point(GrowFrom(place, 0f))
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
  pull: SheetPull,
  updater: PhoneUpdater,
) {
  val update = state.available
  val colors = LocalGlass.current
  Backdrop {
    Column(Modifier.fillMaxSize().safeDrawingPadding().padding(horizontal = Space.L)) {
      LetterHeader("更新", "Parcel", pull, updater::close)
      Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(vertical = Space.XL),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Space.XL),
      ) {
        if (update == null) {
          Column(
            Modifier.fillMaxWidth().letterPaper().padding(Space.XL),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(Space.L),
          ) {
            Postmark("P", "版本")
            val label =
              when (val step = state.step) {
                UpdateStep.UpToDate -> BuildConfig.VERSION_NAME + " 已是最新版本"
                UpdateStep.Checking -> "正在检查…"
                is UpdateStep.CheckFailed -> step.problem.words
                else -> "当前版本 " + BuildConfig.VERSION_NAME
              }
            Text(label, color = colors.ink, fontFamily = songti, fontWeight = FontWeight.Bold)
            QuietPill("检查更新", busy = state.step == UpdateStep.Checking) { updater.check(manual = true) }
          }
        } else {
          UpdateParcel(update, state.step)
          Column(Modifier.fillMaxWidth().letterPaper().padding(20.dp), verticalArrangement = Arrangement.spacedBy(Space.S)) {
            val title =
              when (val step = state.step) {
                is UpdateStep.Downloading -> "正在下载 " + percent(step.done, update.size) + "%"
                UpdateStep.Verifying -> "正在核对"
                UpdateStep.Ready -> "下好了"
                UpdateStep.Installing -> "正在安装"
                is UpdateStep.Failed -> "更新没完成"
                else -> "新版本 " + update.version
              }
            Text(title, fontFamily = songti, fontWeight = FontWeight.Bold, color = colors.ink, fontSize = 20.sp)
            Text("当前 " + BuildConfig.VERSION_NAME + " · " + megabytes(update.size) + " MB", style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
            if (state.step == UpdateStep.Idle) {
              for (line in update.notes) Text("· " + line, fontFamily = songti, color = colors.ink)
            }
          }
          UpdateActions(state.step, update, updater)
        }
      }
    }
  }
}

internal fun wrapFraction(
  step: UpdateStep,
  bytes: Long,
): Float =
  when (step) {
    is UpdateStep.Downloading -> (step.done.toFloat() / bytes.coerceAtLeast(1)).coerceIn(0f, 1f)
    UpdateStep.Installing -> 0f
    else -> 1f
  }

@Composable
private fun UpdateParcel(
  update: PhoneUpdate,
  step: UpdateStep,
) {
  val ribbon = LocalGlass.current.primary
  val kraft = if (isSystemInDarkTheme()) Color(0xFF705565) else Color(0xFFEBD5B8)
  val length by animateFloatAsState(wrapFraction(step, update.size), tween(460), label = "wrapping")
  val knot by animateFloatAsState(if (step is UpdateStep.Downloading || step == UpdateStep.Installing) 0f else 1f, tween(320), label = "knot")
  Box(
    Modifier
      .fillMaxWidth(0.84f)
      .aspectRatio(1.28f)
      .lift(Radii.paper)
      .background(kraft, Radii.paper),
  ) {
    Canvas(Modifier.matchParentSize()) {
      val width = 5.dp.toPx()
      val tied = ribbon.copy(alpha = 0.8f)
      val across = (length * 2f).coerceIn(0f, 1f)
      val down = (length * 2f - 1f).coerceIn(0f, 1f)
      drawLine(tied, Offset(0f, center.y), Offset(size.width * across, center.y), width)
      drawLine(tied, Offset(center.x, 0f), Offset(center.x, size.height * down), width)
      val unit = 1.dp.toPx() * knot
      for (side in listOf(-1, 1)) {
        val x = unit * side
        val loop =
          Path().apply {
            moveTo(center.x, center.y)
            relativeCubicTo(34 * x, -34 * unit, 45 * x, 20 * unit, 0f, 0f)
            relativeLineTo(13 * x, 22 * unit)
          }
        drawPath(loop, ribbon, style = Stroke(3.dp.toPx()))
      }
    }
    Column(
      Modifier
        .padding(Space.L)
        .rotate(-5f)
        .widthIn(max = 116.dp)
        .letterPaper()
        .padding(Space.S),
    ) {
      Text("SUPER PINKIE", color = LocalGlass.current.inkSoft, fontSize = 10.sp)
      Text(update.version, color = LocalGlass.current.ink, fontFamily = songti, fontWeight = FontWeight.Bold)
    }
  }
}

@Composable
private fun UpdateActions(
  step: UpdateStep,
  update: PhoneUpdate,
  updater: PhoneUpdater,
) {
  val context = LocalContext.current
  Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
    when (step) {
      UpdateStep.NeedsPermission -> {
        Status("先允许 Pinkie 安装应用，回来后自动继续")
        MainPill("去设置", Modifier.fillMaxWidth()) { updater.askPermission() }
      }
      is UpdateStep.Downloading -> {
        Column(Modifier.fillMaxWidth().letterPaper().padding(20.dp), verticalArrangement = Arrangement.spacedBy(Space.M)) {
          Text("${megabytes(step.done)} / ${megabytes(update.size)} MB", style = MaterialTheme.typography.bodyMedium, color = LocalGlass.current.ink)
          RibbonProgress(percent(step.done, update.size))
        }
        QuietPill("取消", Modifier.fillMaxWidth()) { updater.cancel() }
      }
      UpdateStep.Verifying -> {
        Status("正在核对安装包")
        LinearProgressIndicator(Modifier.fillMaxWidth())
      }
      UpdateStep.Ready -> SealButton("安装", "安装", true, Modifier.align(Alignment.CenterHorizontally)) { updater.install() }
      UpdateStep.Installing -> {
        Status("在系统弹窗里确认更新")
        LinearProgressIndicator(Modifier.fillMaxWidth())
        QuietPill("重新打开安装", Modifier.fillMaxWidth()) { updater.install() }
      }
      is UpdateStep.Failed -> {
        Status(step.problem.words, MaterialTheme.colorScheme.error)
        // Nothing can go over what is installed: the way on is the download page, not another try.
        if (step.problem == UpdateProblem.SIGNATURE || step.problem == UpdateProblem.INSTALL_CONFLICT) {
          MainPill("打开下载页", Modifier.fillMaxWidth()) { openDownloadPage(context, update.version) }
        } else {
          SealButton("重试", "重试", true, Modifier.align(Alignment.CenterHorizontally)) {
            // A package already fetched and checked only needs handing to the system again.
            if (step.problem in INSTALL_PROBLEMS) updater.install() else updater.start()
          }
        }
      }
      else ->
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
          QuietPill("以后再说", Modifier.weight(1f)) { updater.close() }
          SealButton("更新", "更新", true) { updater.start() }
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
private fun Status(
  text: String,
  color: Color = LocalGlass.current.ink,
) {
  Text(text, Modifier.fillMaxWidth().letterPaper().padding(20.dp), style = MaterialTheme.typography.bodyMedium, color = color)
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
  val point = LocalUpdateOrigin.current
  var place by remember { mutableStateOf(Rect.Zero) }
  val detail =
    when (val step = state.step) {
      UpdateStep.Checking -> "正在检查…"
      UpdateStep.UpToDate -> "${BuildConfig.VERSION_NAME} 已是最新版本"
      is UpdateStep.CheckFailed -> step.problem.words
      is UpdateStep.Downloading -> "正在下载 ${percent(step.done, newer?.size ?: 0)}%"
      else -> newer?.let { "有新版本 ${it.version}" } ?: "当前版本 ${BuildConfig.VERSION_NAME}"
    }
  Row(
    modifier =
      modifier
        .fillMaxWidth()
        .onGloballyPositioned { place = it.boundsInWindow() }
        .jelly(source, down = 0.97f)
        .clickable(interactionSource = source, indication = LocalIndication.current) {
          point(GrowFrom(place, 0f))
          updater.open()
          if (newer == null) updater.check(manual = true)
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
