package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.R
import ai.openclaw.app.pinkie.PinkieCodePreview
import ai.openclaw.app.pinkie.PinkieGift
import ai.openclaw.app.pinkie.PinkieLink
import ai.openclaw.app.pinkie.PinkieMembership
import ai.openclaw.app.pinkie.PinkiePaymentMethod
import ai.openclaw.app.pinkie.PinkiePlan
import ai.openclaw.app.pinkie.PinkieSession
import android.graphics.BitmapFactory
import android.util.Base64
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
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
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.rememberHazeState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlin.math.roundToInt

/** The same italic serif the website uses; Latin only, so Chinese falls back to the system serif. */
internal val cormorant = FontFamily(Font(R.font.pinkie_cormorant_italic, FontWeight.Medium, FontStyle.Italic))

internal fun usageText(usedPercent: Int): String = if (usedPercent >= 100) "本周用量已用完" else "本周已用 $usedPercent%"

internal fun shortDate(
  atMs: Long,
  zone: ZoneId = ZoneId.systemDefault(),
): String {
  val day = Instant.ofEpochMilli(atMs).atZone(zone)
  return "${day.monthValue} 月 ${day.dayOfMonth} 日"
}

private fun dates(member: PinkieMembership): String =
  listOfNotNull(
    member.resetsAt?.let { "${shortDate(it)}重置" },
    member.expiresAt?.let { "${shortDate(it)}到期" },
  ).joinToString(" · ")

/** From four fifths on, a line above the composer says where the week stands. */
@Composable
internal fun UsageNotice(
  member: PinkieMembership,
  behind: HazeState,
  onClick: (GrowFrom) -> Unit,
) {
  Arrival(member.usedPercent.takeIf { it >= 80 }, Modifier.onPage(HomeTab.CHAT), identity = { it >= 100 }) { used ->
    Text(
      "${usageText(used)} · 查看档位",
      style = MaterialTheme.typography.labelMedium,
      color = if (used >= 100) MaterialTheme.colorScheme.error else LocalGlass.current.inkSoft,
      modifier =
        Modifier
          .glass(behind, CircleShape, Material.Veil)
          .letterEntry(onClick)
          .padding(horizontal = 16.dp, vertical = 9.dp),
    )
  }
}

@Composable
internal fun Modifier.letterEntry(open: (GrowFrom) -> Unit): Modifier {
  var rect by remember { mutableStateOf(Rect.Zero) }
  val corner = with(LocalDensity.current) { Radii.PAPER.toPx() }
  val press = remember { MutableInteractionSource() }
  return onGloballyPositioned { rect = it.boundsInWindow() }
    .jelly(press, down = 0.97f)
    .clickable(press, null, role = Role.Button) { open(GrowFrom(rect, corner)) }
}

@Composable
internal fun LetterHeader(
  title: String,
  english: String,
  pull: SheetPull?,
  onClose: () -> Unit,
) {
  val drag =
    if (pull == null) {
      Modifier
    } else {
      Modifier.draggable(rememberDraggableState { pull.drag(it) }, Orientation.Vertical, onDragStopped = { pull.settle(it) })
    }
  Row(drag.fillMaxWidth().padding(vertical = Space.S), verticalAlignment = Alignment.CenterVertically) {
    RoundButton(PocketGlyph.KeyboardArrowLeft, "返回", rememberHazeState(), onClick = onClose)
    PageTitle(title, english, Modifier.weight(1f).padding(horizontal = Space.M))
  }
}

internal fun modelHighlight(
  models: List<String>,
  previous: List<String>,
): String {
  val names = models.filterNot { it.isBlank() || it.endsWith("全部") }.distinct()
  val added = names.filterNot { it in previous }
  return when {
    previous.isNotEmpty() && added.isNotEmpty() -> "多了 " + added.take(2).joinToString("、")
    names.isNotEmpty() -> names.take(2).joinToString("、")
    else -> models.firstOrNull { it.isNotBlank() } ?: "暂无模型"
  }
}

private data class GiftLetter(
  val gift: PinkieGift,
  val owner: PinkieSession,
  val used: Int,
)

@Composable
private fun ResetEmblem(modifier: Modifier) {
  Image(
    painterResource(R.drawable.pinkie_reset_card),
    null,
    modifier.clip(CircleShape),
    colorFilter = ColorFilter.tint(Color(0xFFFBF8F1), BlendMode.Multiply),
  )
}

@Composable
internal fun GiftLetters(
  link: PinkieLink,
  member: PinkieMembership?,
  eligible: Boolean,
  showPack: Boolean = false,
) {
  val owner by link.session.collectAsState()
  val scope = rememberCoroutineScope()
  var letter by remember(owner) { mutableStateOf<GiftLetter?>(null) }
  val gifts = member?.gifts.orEmpty()
  val unread = gifts.firstOrNull { it.unread }
  LaunchedEffect(eligible, owner, unread?.id, letter) {
    val session = owner ?: return@LaunchedEffect
    if (!eligible || letter != null || unread == null || member == null) return@LaunchedEffect
    quietly {
      if (link.ackGift(unread.id) && link.session.value == session) {
        letter = GiftLetter(unread, session, member.usedPercent)
      }
    }
  }
  if (showPack && gifts.isNotEmpty()) {
    Column(Modifier.fillMaxWidth().letterPaper().padding(Space.M), verticalArrangement = Arrangement.spacedBy(Space.S)) {
      Text("碧琪送你的重置卡（${gifts.size} 张）", color = LocalGlass.current.ink, fontFamily = songti)
      gifts.forEach { gift ->
        Row(
          Modifier
            .fillMaxWidth()
            .clickable(enabled = eligible, role = Role.Button) {
              val session = owner ?: return@clickable
              letter = GiftLetter(gift, session, member?.usedPercent ?: 0)
              if (gift.unread) scope.launch { quietly { link.ackGift(gift.id) } }
            }.padding(vertical = 6.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          ResetEmblem(Modifier.size(42.dp))
          Text((if (gift.pending) "核实结果 · " else "") + gift.title, Modifier.padding(start = 10.dp), fontFamily = songti, color = LocalGlass.current.ink)
        }
      }
    }
  }
  letter?.let { item ->
    ResetLetter(
      title = item.gift.title,
      used = item.used,
      pending = item.gift.pending,
      gift = item.gift,
      dismiss = { used ->
        letter = null
        if (!used && link.session.value == item.owner) {
          scope.launch { quietly { link.ackGift(item.gift.id, dismiss = true) } }
        }
      },
      apply = {
        if (link.session.value == item.owner) link.useGift(item.gift.id)
        link.session.value == item.owner && link.membership.value?.giftId == item.gift.id
      },
    )
  }
}

@Composable
private fun ResetLetter(
  title: String,
  used: Int,
  pending: Boolean,
  gift: PinkieGift? = null,
  dismiss: (Boolean) -> Unit,
  apply: suspend () -> Boolean,
) {
  val action = rememberAction()
  val progress = remember { Animatable(0f) }
  val arrival = remember { Animatable(0f) }
  LaunchedEffect(Unit) { arrival.animateTo(1f, tween(370)) }
  var done by remember { mutableStateOf(false) }
  val full = !pending && used == 0
  val night = isSystemInDarkTheme()
  val paper = if (night) Color(0xFF241C1F) else Color(0xFFFBF8F1)
  val ink = if (night) Color(0xFFF1E8DD) else Color(0xFF2C2321)
  val rose = Color(0xFF822744)
  val accent = if (night) Color(0xFFEFABC0) else rose
  val edge = Color(0xFFB49468)
  val close = { if (!action.busy) dismiss(done) }
  Dialog(onDismissRequest = close) {
    Column(
      Modifier
        .fillMaxWidth()
        .graphicsLayer {
          alpha = arrival.value
          scaleX = 0.97f + 0.03f * arrival.value
          scaleY = scaleX
        }.background(paper)
        .border(1.dp, edge)
        .padding(5.dp)
        .border(0.5.dp, edge)
        .verticalScroll(rememberScrollState())
        .padding(20.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
      if (gift != null && !done) {
        Text("来自 ${gift.sender}", Modifier.fillMaxWidth(), fontFamily = songti, fontSize = 13.sp, color = accent)
      }
      ResetEmblem(
        Modifier.size(96.dp).graphicsLayer {
          val p = progress.value
          rotationZ = -360f * p
          val stamp =
            when {
              p < 0.64f -> 1f + 0.16f * p / 0.64f
              p < 0.8f -> 1.16f - (p - 0.64f) * 1.75f
              p < 0.91f -> 0.88f + (p - 0.8f) * 1.55f
              else -> 1f + (1f - p) * 0.56f
            }
          scaleX = stamp
          scaleY = stamp
        },
      )
      Text(if (done) "本周额度已满血回满" else title, fontFamily = songti, fontSize = 22.sp, lineHeight = 30.sp, color = ink, textAlign = TextAlign.Center)
      val copy =
        when {
          done -> "怀表拨回了起点。碧琪陪你，慢慢把想做的事做完。"
          gift != null -> gift.message
          else -> "只清零本周用量，不改变档位、到期日和下次自然重置时间。"
        }
      Text(copy, Modifier.fillMaxWidth(), fontFamily = songti, fontSize = 16.sp, lineHeight = 26.sp, color = ink)
      if (!done) {
        if (pending || full) {
          Text(
            if (pending) "只核实上次的结果，不会再次清零。" else "本周额度还是满的，先替你收进卡包，用完随时一键重置！",
            fontFamily = songti,
            color = accent,
          )
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
          Text("本周已用", fontFamily = songti, color = ink, fontSize = 14.sp)
          val remaining by remember(used) { derivedStateOf { (used * (1f - progress.value)).roundToInt() } }
          Text("$remaining%", fontFamily = cormorant, color = accent, fontSize = 28.sp, fontStyle = FontStyle.Italic, modifier = Modifier.width(65.dp))
          Box(Modifier.weight(1f).height(3.dp).background(edge.copy(alpha = 0.4f))) {
            Box(
              Modifier
                .fillMaxSize()
                .graphicsLayer {
                  transformOrigin = TransformOrigin(0f, 0.5f)
                  scaleX = used.coerceIn(0, 100) / 100f * (1f - progress.value)
                }.background(accent),
            )
          }
        }
      }
      action.problem?.let { Text(it, color = accent, fontFamily = songti) }
      val label =
        when {
          done -> "知道了"
          action.busy -> "正在恢复…"
          full -> "开心收下"
          pending -> "核实结果"
          gift != null -> "立即使用 · 恢复本周额度"
          else -> "确认重置"
        }
      Text(
        label,
        Modifier
          .background(rose, CircleShape)
          .clickable(enabled = !action.busy, role = Role.Button) {
            if (done || full) {
              close()
            } else {
              action.run {
                if (apply()) {
                  progress.animateTo(1f, tween(1380, easing = CubicBezierEasing(0.35f, 0.04f, 0.22f, 1f)))
                  done = true
                } else {
                  dismiss(false)
                }
              }
            }
          }.padding(horizontal = 20.dp, vertical = 12.dp),
        color = Color(0xFFFFFDF7),
        fontFamily = songti,
        textAlign = TextAlign.Center,
      )
      if (!done && !full) {
        Text(
          if (gift == null) "取消" else "先收进卡包",
          Modifier.border(1.dp, edge, CircleShape).clickable(enabled = !action.busy, role = Role.Button, onClick = close).padding(horizontal = 22.dp, vertical = 11.dp),
          fontFamily = songti,
          color = ink,
        )
      }
    }
  }
}

private class ResetPrompt(
  val code: String,
  val session: PinkieSession,
  val preview: PinkieCodePreview,
)

@Composable
internal fun PlansScreen(
  member: PinkieMembership?,
  link: PinkieLink,
  pull: SheetPull,
  onClose: () -> Unit,
) {
  val colors = LocalGlass.current
  val action = rememberAction()
  var code by remember { mutableStateOf("") }
  var note by remember { mutableStateOf<String?>(null) }
  val keyboard = LocalSoftwareKeyboardController.current
  val owner by link.session.collectAsState()
  val noPlan by link.noPlan.collectAsState()
  var prompt by remember(owner) { mutableStateOf<ResetPrompt?>(null) }
  LaunchedEffect(owner) { quietly { link.refreshMembership() } }

  suspend fun applyCode(
    typed: String,
    owner: PinkieSession,
  ) {
    if (link.session.value != owner) return
    link.redeem(typed)
    if (link.session.value != owner) return
    code = ""
    val next = link.membership.value
    val restored = next?.resetApplied == true
    note = if (restored) "本周额度已恢复。" else "已开通 " + next?.name.orEmpty()
  }

  val redeem = {
    val typed = code.trim()
    note = if (typed.isEmpty()) "请填写兑换码" else null
    if (typed.isNotEmpty()) {
      keyboard?.hide()
      action.run {
        val owner = link.session.value ?: return@run
        val preview = link.previewCode(typed)
        if (link.session.value != owner) return@run
        when {
          preview == null || preview.kind == "membership" -> applyCode(typed, owner)
          preview.alreadyFull && !preview.pending -> note = "本周额度尚未使用，无需重置，卡未消耗。"
          else -> prompt = ResetPrompt(typed, owner, preview)
        }
      }
    }
  }
  prompt?.takeIf { it.session == owner }?.let { request ->
    ResetLetter(
      title = "周额度重置卡",
      used = request.preview.usedPercent,
      pending = request.preview.pending,
      dismiss = { prompt = null },
      apply = {
        applyCode(request.code, request.session)
        link.session.value == request.session && link.membership.value?.resetApplied == true
      },
    )
  }
  Backdrop {
    Column(
      Modifier
        .fillMaxSize()
        .statusBarsPadding()
        .navigationBarsPadding()
        .imePadding()
        .padding(horizontal = Space.L),
    ) {
      LetterHeader("会员", "Member", pull, onClose)
      Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(vertical = Space.M), verticalArrangement = Arrangement.spacedBy(Space.S)) {
        if (member == null) {
          if (action.busy) {
            PageSkeleton()
          } else {
            Column(Modifier.fillMaxWidth().letterPaper().padding(Space.XL), horizontalAlignment = Alignment.CenterHorizontally) {
              Postmark("?", "会籍")
              Text(if (noPlan) "还没有开通会员，请用兑换码开通。" else "没读到会员信息", Modifier.padding(Space.L), fontFamily = songti, color = colors.ink)
              if (!noPlan) QuietPill("重试", Modifier.fillMaxWidth(0.7f)) { action.run { link.refreshMembership() } }
            }
          }
        } else {
          MembershipCard(member)
          GiftLetters(link, member, eligible = prompt == null && !action.busy, showPack = true)
          Spacer(Modifier.height(Space.M))
          member.plans.forEachIndexed { index, plan ->
            PlanTicket(
              plan,
              plan.id == member.plan,
              member.plans
                .getOrNull(index - 1)
                ?.models
                .orEmpty(),
            )
          }
          if (member.plans.isEmpty()) QuietPill("刷新档位", Modifier.fillMaxWidth(), busy = action.busy) { action.run { link.refreshMembership() } }
        }
      }
      Text(
        action.problem ?: note ?: "输入会员卡或周额度重置卡兑换码",
        Modifier.fillMaxWidth().padding(vertical = Space.S),
        color = if (action.problem != null) MaterialTheme.colorScheme.error else colors.inkSoft,
        style = MaterialTheme.typography.bodySmall,
        textAlign = TextAlign.Center,
      )
      Row(Modifier.padding(bottom = Space.M).fillMaxWidth().letterPaper(), verticalAlignment = Alignment.CenterVertically) {
        Text("兑换码", Modifier.padding(horizontal = Space.M), fontFamily = songti, color = colors.ink)
        Perforation()
        BasicTextField(
          value = code,
          onValueChange = {
            code = it.take(40)
            action.clear()
            note = null
          },
          enabled = !action.busy,
          singleLine = true,
          textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.ink),
          cursorBrush = SolidColor(colors.primary),
          keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, imeAction = ImeAction.Done),
          keyboardActions = KeyboardActions(onDone = { redeem() }),
          modifier = Modifier.weight(1f).semantics { contentDescription = "输入兑换码" }.padding(Space.M),
          decorationBox = { inner ->
            Box {
              if (code.isEmpty()) Text("PINKIE-····", color = colors.inkSoft, maxLines = 1)
              inner()
            }
          },
        )
        SealButton(if (action.busy) "稍候" else "兑换", "兑换", !action.busy, onClick = redeem)
      }
      if (member != null && (member.supportAvailable || member.payment.isNotEmpty())) {
        SupportCard(member.payment, link) { keyboard?.hide() }
      }
    }
  }
}

@Composable
private fun SupportCupcake(color: Color) {
  val engraving =
    remember {
      PathParser()
        .parsePathString(
          "M26 45 32 71Q51 79 71 71L77 45M29 50Q51 58 74 50M33 49 38 72M41 51 44 74M48 53 49 74M55 53 54 74M62 51 59 74M70 49 65 72" +
            "M32 42C35 33 60 40 72 27 80 32 85 42 76 46Q71 50 65 48 59 53 52 50 45 54 38 49 22 51 23 40 23 36 30 32" +
            "M38 49C46 43 66 45 75 32M52 50Q71 45 77 36M33 39C22 34 31 23 40 22M39 36C47 32 66 33 66 23 66 20 61 18 57 17" +
            "M44 16C34 20 35 28 45 28 53 28 62 23 60 19M42 24Q50 23 54 20M50 8C41 5 41 19 50 19S60 5 50 8ZM50 9Q52 3 59 2" +
            "M18 73Q51 82 85 73M32 68Q51 75 71 68M15 22H25M20 15V30M79 17H89M84 10V24",
        ).toPath()
    }
  Canvas(Modifier.size(34.dp)) {
    scale(size.width / 103f, pivot = Offset.Zero) { drawPath(engraving, color, style = Stroke(width = 2.6f)) }
  }
}

// Keep oversized camera uploads from allocating a full-resolution bitmap on the UI thread.
private fun supportImage(qr: String): ImageBitmap? {
  val bytes = Base64.decode(qr.substringAfter(','), Base64.DEFAULT)
  val options = BitmapFactory.Options()
  options.inJustDecodeBounds = true
  BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
  if (options.outWidth <= 0 || options.outHeight <= 0) return null
  options.inJustDecodeBounds = false
  options.inSampleSize = 1
  while (maxOf(options.outWidth, options.outHeight) / options.inSampleSize > 1024) options.inSampleSize *= 2
  return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)?.asImageBitmap()
}

@Composable
private fun SupportCard(
  legacy: List<PinkiePaymentMethod>,
  link: PinkieLink,
  dismissKeyboard: () -> Unit,
) {
  var expanded by remember(legacy) { mutableStateOf(false) }
  var methods by remember(legacy) { mutableStateOf(legacy) }
  val load = rememberAction()

  fun fetch() {
    load.run { methods = link.accounts.support() }
  }
  val colors = LocalGlass.current
  val accent = if (isSystemInDarkTheme()) Color(0xFFEFABC0) else Color(0xFF822744)
  Column(
    Modifier
      .padding(bottom = Space.S)
      .fillMaxWidth()
      .letterPaper()
      .padding(horizontal = Space.S),
  ) {
    Row(
      Modifier
        .fillMaxWidth()
        .clickable(role = Role.Button) {
          dismissKeyboard()
          expanded = !expanded
          if (expanded && methods.isEmpty() && !load.busy) fetch()
        }.padding(vertical = Space.S),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
      SupportCupcake(accent)
      Text("支持碧琪 · 请吃块小蛋糕", Modifier.weight(1f), fontFamily = songti, fontSize = 15.sp, color = colors.ink)
      Text(if (expanded) "收起收款码 ▴" else "展开收款码 ▾", color = accent, fontSize = 12.sp)
    }
    if (expanded) {
      if (methods.isEmpty()) {
        when {
          load.busy -> Text("正在加载收款码…", color = colors.inkSoft)
          load.problem != null -> QuietPill("重试", Modifier.fillMaxWidth()) { fetch() }
          else -> Text("暂无可用的收款码", color = colors.inkSoft)
        }
      }
      val images by produceState<List<Pair<String, ImageBitmap>>>(emptyList(), methods) {
        value =
          withContext(Dispatchers.Default) {
            methods.mapNotNull { method -> runCatching { supportImage(method.qr) }.getOrNull()?.let { method.name to it } }
          }
      }
      if (images.isNotEmpty()) {
        Column(Modifier.heightIn(max = 250.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Space.S)) {
          images.chunked(2).forEach { pair ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Space.M, Alignment.CenterHorizontally)) {
              pair.forEach { (name, bitmap) ->
                Column(Modifier.weight(1f, fill = false), horizontalAlignment = Alignment.CenterHorizontally) {
                  Image(bitmap, name + "收款码", Modifier.size(136.dp).background(Color.White), contentScale = ContentScale.Fit)
                  Text(name, Modifier.padding(top = 4.dp), fontFamily = songti, color = colors.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
              }
            }
          }
          Text(
            "扫码可备注注册邮箱或昵称；如需升级会员或重置卡，核实后发兑换码",
            Modifier.fillMaxWidth().padding(bottom = Space.S),
            style = MaterialTheme.typography.bodySmall,
            color = colors.inkSoft,
            textAlign = TextAlign.Center,
          )
        }
      }
    }
  }
}

@Composable
private fun Perforation() {
  val gold = stationeryGold()
  Canvas(Modifier.width(1.dp).height(68.dp)) {
    val dash = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))
    drawLine(gold, Offset.Zero, Offset(0f, size.height), strokeWidth = 1.dp.toPx(), pathEffect = dash)
  }
}

@Composable
private fun MembershipCard(member: PinkieMembership) {
  val colors = LocalGlass.current
  val gold = stationeryGold()
  val out = member.usedPercent >= 100
  val reset = member.resetsAt?.let { Instant.ofEpochMilli(it).atZone(ZoneId.systemDefault()) }
  Column(
    Modifier
      .fillMaxWidth()
      .letterPaper()
      .border(1.dp, gold, Radii.paper)
      .padding(6.dp)
      .border(1.dp, gold.copy(alpha = 0.45f), Radii.paper)
      .padding(Space.L),
    verticalArrangement = Arrangement.spacedBy(Space.XS),
  ) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      Column(Modifier.weight(1f)) {
        Text(if (out) "本周用完了" else "会籍", color = colors.inkSoft, style = MaterialTheme.typography.labelLarge)
        val recovery = reset?.format(DateTimeFormatter.ofPattern("M 月 d 日 HH:mm"))
        Text(if (out && recovery != null) recovery else member.name, fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = if (out) 28.sp else 34.sp, color = if (out) colors.primary else colors.ink)
      }
      if (!out && reset != null) Postmark(reset.format(DateTimeFormatter.ofPattern("M·d")), "重置")
    }
    val caption =
      when {
        !out -> member.usedPercent.toString() + "%  本周用量"
        reset != null -> "恢复 · " + member.name
        else -> "本周用量已用完"
      }
    Text(caption, fontFamily = songti, fontSize = 20.sp, color = colors.primary)
    RibbonProgress(member.usedPercent)
    if (dates(member).isNotBlank()) Text(dates(member), color = colors.inkSoft, style = MaterialTheme.typography.bodySmall)
  }
}

@Composable
private fun PlanTicket(
  plan: PinkiePlan,
  current: Boolean,
  earlier: List<String>,
) {
  var expanded by rememberSaveable(plan.id) { mutableStateOf(false) }
  val colors = LocalGlass.current
  val press = remember { MutableInteractionSource() }
  Row(
    Modifier
      .fillMaxWidth()
      .jelly(press, down = 0.97f)
      .letterPaper()
      .then(if (current) Modifier.border(1.dp, colors.primary, Radii.paper) else Modifier)
      .clickable(press, null, role = Role.Button) { expanded = !expanded }
      .animateContentSize()
      .padding(vertical = Space.XS),
    verticalAlignment = Alignment.CenterVertically,
  ) {
    Column(Modifier.width(82.dp), horizontalAlignment = Alignment.CenterHorizontally) {
      Text("×" + plan.times, color = colors.primary, fontFamily = songti, fontSize = 22.sp)
      Text("用量", color = colors.inkSoft, style = MaterialTheme.typography.bodySmall)
    }
    Perforation()
    Column(Modifier.weight(1f).padding(Space.M)) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Text(plan.name, Modifier.weight(1f), fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 18.sp, color = colors.ink)
        if (current) Text("当前", Modifier.rotate(-8f).border(1.dp, colors.primary, Radii.paper).padding(Space.XS), style = MaterialTheme.typography.bodySmall, color = colors.primary)
        Text(if (expanded) "  ⌃" else "  ›", color = colors.primary)
      }
      Text(
        if (expanded) plan.models.joinToString("、").ifBlank { "暂无模型" } else modelHighlight(plan.models, earlier),
        color = colors.inkSoft,
        style = MaterialTheme.typography.bodySmall,
        maxLines = if (expanded) Int.MAX_VALUE else 1,
        overflow = TextOverflow.Ellipsis,
      )
    }
  }
}

/** The ruler compares weekly capacity, not usage. Equal increments must have the same length. */
internal fun planShare(
  times: Int,
  most: Int,
): Float = (times.toFloat() / most.coerceAtLeast(1)).coerceIn(0f, 1f)
