package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.MainViewModel
import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.DesktopProfile
import ai.openclaw.app.pinkie.PhoneUsage
import ai.openclaw.app.pinkie.caption
import ai.openclaw.app.pinkie.formatTokenUsage
import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.graphics.Paint
import android.net.Uri
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.FileProvider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.time.LocalDate
import java.time.format.DateTimeFormatter

private const val MAX_AVATAR_B64_CHARS = 196_608
private val HEX_COLOR_RE = Regex("^#[0-9a-f]{6}$")

internal data class ProfilePreset(
  val id: String,
  val label: String,
  val icon: ImageVector,
)

internal val PROFILE_PRESETS: List<ProfilePreset> by lazy {
  listOf(
    ProfilePreset("pinkie", "派对气球", PocketGlyph.PresetPinkie),
    ProfilePreset("star", "星辰封蜡", PocketGlyph.PresetStar),
    ProfilePreset("cupcake", "纸杯蛋糕", PocketGlyph.PresetCupcake),
    ProfilePreset("cat", "黑猫守花", PocketGlyph.PresetCat),
    ProfilePreset("leaf", "松雨枝叶", PocketGlyph.PresetLeaf),
    ProfilePreset("wave", "海风浪花", PocketGlyph.PresetWave),
    ProfilePreset("ribbon", "丝带蝴蝶结", PocketGlyph.PresetRibbon),
    ProfilePreset("spark", "灵感星芒", PocketGlyph.PresetSpark),
  )
}

internal data class ProfileAccent(
  val id: String,
  val label: String,
  val hex: String,
)

internal val PROFILE_ACCENTS: List<ProfileAccent> =
  listOf(
    ProfileAccent("rose", "玫瑰封蜡", "#822744"),
    ProfileAccent("sakura", "丝带柔粉", "#c95484"),
    ProfileAccent("cobalt", "晴空钴蓝", "#2f4bb0"),
    ProfileAccent("sage", "松雨青绿", "#2f6f55"),
    ProfileAccent("amber", "暖纸琥珀", "#a66321"),
    ProfileAccent("plum", "暮色鸢尾", "#6b4596"),
  )

internal fun profileAccentHex(value: String?): String? {
  val clean = value.orEmpty().trim().lowercase()
  PROFILE_ACCENTS.firstOrNull { it.id == clean }?.let { return it.hex }
  return if (HEX_COLOR_RE.matches(clean)) clean else null
}

internal fun profileAccentColor(
  value: String?,
  fallback: Color,
): Color {
  val clean = value.orEmpty().trim().lowercase()
  if (clean.isEmpty() || clean == "rose") return fallback
  val hex = profileAccentHex(clean) ?: return fallback
  val rgb = hex.substring(1).toLongOrNull(16) ?: return fallback
  return Color(0xFF000000L or rgb)
}

/** First letter or Han character used in the Folio typographic crest; never uses a cartoon avatar. */
internal fun profileMonogram(username: String?): String {
  val clean = username.orEmpty().trim()
  if (clean.isEmpty()) return "P"
  return String(Character.toChars(clean.codePointAt(0))).uppercase()
}

internal fun shortDeviceTag(deviceId: String?): String {
  val clean = deviceId.orEmpty().trim()
  return if (clean.length <= 6) clean else clean.takeLast(6)
}

@Composable
internal fun ProfileCrest(
  monogram: String,
  avatar: String = "",
  size: Dp = 46.dp,
  accent: String = "rose",
) {
  val tint = profileAccentColor(accent, MaterialTheme.colorScheme.primary)
  val paper = if (isSystemInDarkTheme()) lerp(sheetPaper(), Color.White, 0.14f) else sheetPaper()
  val preset =
    remember(avatar) {
      if (avatar.startsWith("preset:")) PROFILE_PRESETS.firstOrNull { it.id == avatar.removePrefix("preset:") } else null
    }
  Box(
    modifier =
      Modifier
        .size(width = size, height = size * 1.17f)
        .stamp(paper)
        .padding(size * 0.12f)
        .background(tint.copy(alpha = 0.11f))
        .border(1.dp, stationeryGold().copy(alpha = 0.5f)),
    contentAlignment = Alignment.Center,
  ) {
    if (preset != null) {
      Icon(preset.icon, preset.label, Modifier.size(size * 0.46f), tint = tint)
    } else {
      val photo =
        remember(avatar) {
          if (avatar.isBlank() || avatar.length > MAX_AVATAR_B64_CHARS || avatar.startsWith("preset:")) {
            null
          } else {
            runCatching {
              val bytes = Base64.decode(avatar, Base64.DEFAULT)
              val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
              BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
              if (bounds.outWidth == bounds.outHeight && bounds.outWidth in 64..512) {
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
              } else {
                null
              }
            }.getOrNull()
          }
        }
      if (photo != null) {
        Image(photo, "我的头像", Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
      } else {
        Text(
          monogram,
          fontFamily = cormorant,
          fontSize = (size.value * 0.56f).sp,
          fontWeight = FontWeight.Medium,
          color = tint,
        )
      }
    }
  }
}

private fun decodeCropBitmap(
  context: android.content.Context,
  uri: Uri,
): Bitmap {
  val source = ImageDecoder.createSource(context.contentResolver, uri)
  return ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
    decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
    val maxDim = maxOf(info.size.width, info.size.height)
    if (maxDim > 1024) {
      val scale = 1024.0 / maxDim
      decoder.setTargetSize(maxOf(1, (info.size.width * scale).toInt()), maxOf(1, (info.size.height * scale).toInt()))
    }
  }
}

private fun renderCroppedAvatar(
  bitmap: Bitmap,
  zoom: Float,
  offsetX: Float,
  offsetY: Float,
  rotateDegrees: Int,
  stagePx: Float,
): String {
  val outSize = 256
  val swapped = (rotateDegrees % 180) != 0
  val srcW = if (swapped) bitmap.height else bitmap.width
  val srcH = if (swapped) bitmap.width else bitmap.height
  check(srcW > 0 && srcH > 0 && stagePx > 0f)
  val totalScale = (outSize.toFloat() / minOf(srcW, srcH).coerceAtLeast(1)) * zoom
  val ratio = outSize.toFloat() / stagePx
  val out = Bitmap.createBitmap(outSize, outSize, Bitmap.Config.ARGB_8888)
  val canvas = Canvas(out)
  canvas.drawColor(android.graphics.Color.rgb(251, 248, 241))
  val matrix =
    Matrix().apply {
      postTranslate(-bitmap.width / 2f, -bitmap.height / 2f)
      postScale(totalScale, totalScale)
      postRotate(rotateDegrees.toFloat())
      postTranslate(outSize / 2f + offsetX * ratio, outSize / 2f + offsetY * ratio)
    }
  val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
  canvas.drawBitmap(bitmap, matrix, paint)
  for (quality in listOf(86, 78, 70, 60)) {
    val stream = ByteArrayOutputStream()
    if (out.compress(Bitmap.CompressFormat.JPEG, quality, stream)) {
      val encoded = Base64.encodeToString(stream.toByteArray(), Base64.NO_WRAP)
      if (encoded.length <= MAX_AVATAR_B64_CHARS) return encoded
    }
  }
  throw IllegalStateException("avatar too large")
}

@Composable
private fun AvatarCropDialog(
  bitmap: Bitmap,
  onApply: (String) -> Unit,
  onCancel: () -> Unit,
) {
  val colors = LocalGlass.current
  val density = LocalDensity.current
  val stageDp = 260.dp
  val stagePx = with(density) { stageDp.toPx() }
  val imageBitmap = remember(bitmap) { bitmap.asImageBitmap() }
  var zoom by remember { mutableFloatStateOf(1f) }
  var offsetX by remember { mutableFloatStateOf(0f) }
  var offsetY by remember { mutableFloatStateOf(0f) }
  var rotateDegrees by remember { mutableIntStateOf(0) }
  var errorNote by remember { mutableStateOf("") }
  val scope = rememberCoroutineScope()

  fun clampOffset(
    x: Float,
    y: Float,
    z: Float,
    rot: Int,
  ): Pair<Float, Float> {
    val swapped = (rot % 180) != 0
    val srcW = if (swapped) bitmap.height else bitmap.width
    val srcH = if (swapped) bitmap.width else bitmap.height
    val baseScale = stagePx / minOf(srcW, srcH).coerceAtLeast(1)
    val maxX = ((srcW * baseScale * z - stagePx) / 2f).coerceAtLeast(0f)
    val maxY = ((srcH * baseScale * z - stagePx) / 2f).coerceAtLeast(0f)
    return x.coerceIn(-maxX, maxX) to y.coerceIn(-maxY, maxY)
  }

  val swapped = (rotateDegrees % 180) != 0
  val srcW = if (swapped) bitmap.height else bitmap.width
  val srcH = if (swapped) bitmap.width else bitmap.height
  val baseScale = stagePx / minOf(srcW, srcH).coerceAtLeast(1)
  val dispW = with(density) { (bitmap.width * baseScale).toDp() }
  val dispH = with(density) { (bitmap.height * baseScale).toDp() }

  Dialog(
    onDismissRequest = onCancel,
    properties = DialogProperties(usePlatformDefaultWidth = false),
  ) {
    Column(
      modifier =
        Modifier
          .fillMaxWidth()
          .padding(horizontal = Space.L)
          .letterPaper()
          .padding(Space.L),
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.spacedBy(Space.M),
    ) {
      Text("裁剪头像", fontFamily = songti, fontWeight = FontWeight.Bold, fontSize = 18.sp, color = colors.ink)
      Text("拖动调整位置，双指或滑块缩放", style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
      Box(
        modifier =
          Modifier
            .size(stageDp)
            .clip(RoundedCornerShape(Radii.PAPER))
            .background(Color.Black.copy(alpha = 0.08f))
            .clipToBounds()
            .pointerInput(bitmap) {
              detectTransformGestures { _, pan, gestureZoom, _ ->
                val nextZoom = (zoom * gestureZoom).coerceIn(1f, 3.5f)
                val (cx, cy) = clampOffset(offsetX + pan.x, offsetY + pan.y, nextZoom, rotateDegrees)
                zoom = nextZoom
                offsetX = cx
                offsetY = cy
              }
            },
        contentAlignment = Alignment.Center,
      ) {
        Image(
          bitmap = imageBitmap,
          contentDescription = "待裁剪照片",
          contentScale = ContentScale.FillBounds,
          modifier =
            Modifier
              .requiredSize(dispW, dispH)
              .graphicsLayer {
                translationX = offsetX
                translationY = offsetY
                rotationZ = rotateDegrees.toFloat()
                scaleX = zoom
                scaleY = zoom
              },
        )
        Box(
          Modifier
            .fillMaxSize()
            .padding(3.dp)
            .border(1.5.dp, Color.White.copy(alpha = 0.85f), CircleShape),
        )
        Box(
          Modifier
            .fillMaxSize()
            .border(1.5.dp, stationeryGold(), RoundedCornerShape(Radii.PAPER)),
        )
      }
      Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.S)) {
        Text("缩放", style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
        Slider(
          value = zoom,
          onValueChange = { next ->
            zoom = next
            val (cx, cy) = clampOffset(offsetX, offsetY, next, rotateDegrees)
            offsetX = cx
            offsetY = cy
          },
          valueRange = 1f..3.5f,
          modifier = Modifier.weight(1f),
          colors = SliderDefaults.colors(thumbColor = colors.primary, activeTrackColor = colors.primary),
        )
      }
      Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Space.S)) {
        QuietPill("旋转 90°", Modifier.weight(1f)) {
          val nextRot = (rotateDegrees + 90) % 360
          rotateDegrees = nextRot
          val (cx, cy) = clampOffset(offsetX, offsetY, zoom, nextRot)
          offsetX = cx
          offsetY = cy
        }
        QuietPill("居中重置", Modifier.weight(1f)) {
          zoom = 1f
          offsetX = 0f
          offsetY = 0f
          rotateDegrees = 0
        }
      }
      if (errorNote.isNotEmpty()) {
        Text(errorNote, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
      }
      Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Space.M), verticalAlignment = Alignment.CenterVertically) {
        QuietPill("取消", Modifier.weight(1f), onClick = onCancel)
        MainPill(text = "使用头像", modifier = Modifier.weight(1f)) {
          scope.launch {
            val result =
              runCatching {
                withContext(Dispatchers.Default) {
                  renderCroppedAvatar(bitmap, zoom, offsetX, offsetY, rotateDegrees, stagePx)
                }
              }
            result
              .onSuccess(onApply)
              .onFailure { errorNote = "照片压缩失败，请换一张试试" }
          }
        }
      }
    }
  }
}

/** Who the user is: cloud-synced profile editable anywhere, plus computer connection & usage telemetry. */
@Composable
internal fun ProfileSheet(
  app: NodeApp,
  viewModel: MainViewModel,
  connected: Boolean,
  pull: SheetPull,
  onConnect: () -> Unit,
  onClose: () -> Unit,
) {
  val session by app.pinkie.session.collectAsState()
  val computer by viewModel.serverName.collectAsState()
  val profile by app.pinkieMemory.profile.collectAsState()
  val username = session?.username.orEmpty().ifBlank { "我的账号" }
  val canSync = session != null
  val colors = LocalGlass.current
  Backdrop {
    Column(
      Modifier
        .fillMaxSize()
        .safeDrawingPadding()
        .imePadding()
        .padding(horizontal = Space.L),
    ) {
      LetterHeader("资料", "Profile", pull, onClose)
      Column(Modifier.verticalScroll(rememberScrollState()).padding(vertical = Space.M), verticalArrangement = Arrangement.spacedBy(Space.L)) {
        key(session?.deviceId) {
          ProfileEditor(app, if (canSync) profile else null, username, connected, canSync) {
            Column(Modifier.fillMaxWidth().letterPaper().padding(Space.L), verticalArrangement = Arrangement.spacedBy(Space.M)) {
              Row(horizontalArrangement = Arrangement.spacedBy(Space.M)) {
                Text("登录账号", fontFamily = songti, color = colors.ink)
                Text(username, Modifier.weight(1f), color = colors.inkSoft, textAlign = TextAlign.End)
              }
              session?.deviceId?.takeIf { it.isNotBlank() }?.let { id ->
                Row(horizontalArrangement = Arrangement.spacedBy(Space.M)) {
                  Text("本机设备", fontFamily = songti, color = colors.inkSoft)
                  Text("#${shortDeviceTag(id)}", Modifier.weight(1f), color = colors.inkSoft, textAlign = TextAlign.End)
                }
              }
              StitchLine()
              if (connected) {
                Text("已连接 · " + computer.orEmpty().ifBlank { "当前电脑" }, color = colors.inkSoft)
              } else {
                QuietPill("电脑未连接 · 去连接", Modifier.fillMaxWidth(), onClick = onConnect)
              }
              if (connected) {
                profile?.latestUsage?.let { usage ->
                  var more by remember { mutableStateOf(false) }
                  StitchLine()
                  Text(
                    if (more) "收起详情" else "上次回复用了多少 ›",
                    Modifier.fillMaxWidth().clickable { more = !more }.padding(vertical = Space.S),
                    color = colors.primary,
                    fontFamily = songti,
                  )
                  AnimatedVisibility(more) { UsageCell(usage) }
                }
              }
            }
          }
        }
      }
    }
  }
}

internal fun canSaveProfile(
  draft: DesktopProfile?,
  current: DesktopProfile?,
): Boolean {
  if (current == null || draft == null || draft == current) return false
  val cleanName = draft.displayName.trim()
  if (cleanName.isEmpty() || cleanName.length > 40) return false
  if (draft.callName.trim().length > 24) return false
  if (draft.bio.trim().length > 120) return false
  return true
}

@Composable
private fun ProfileEditor(
  app: NodeApp,
  current: DesktopProfile?,
  username: String,
  connected: Boolean,
  canSync: Boolean,
  account: @Composable () -> Unit,
) {
  val scope = rememberCoroutineScope()
  val context = LocalContext.current
  var draft by remember { mutableStateOf<DesktopProfile?>(null) }
  var cropBitmap by remember { mutableStateOf<Bitmap?>(null) }
  var progress by remember { mutableStateOf("") }
  var note by remember { mutableStateOf("") }
  var shot by rememberSaveable { mutableStateOf("") }
  var showHexInput by remember { mutableStateOf(false) }
  var hexText by remember { mutableStateOf("") }
  val busy = progress.isNotEmpty()

  suspend fun sync(change: DesktopProfile?) {
    if (busy || !canSync) return
    progress = if (change == null) "正在读取云端资料…" else "正在保存并同步资料…"
    note = ""
    try {
      app.pinkieMemory.syncCloudProfile(
        change = change,
        connected = connected,
        fetchCloud = { app.pinkie.profile() },
        saveCloud = { app.pinkie.saveProfile(it) },
      )
      if (change != null) draft = null
      note =
        when {
          change == null -> ""
          connected -> "已保存到云端与这台电脑"
          else -> "资料已保存并同步到云端"
        }
    } catch (e: CancellationException) {
      throw e
    } catch (_: Exception) {
      note = if (change == null) "没读到资料" else "没存上"
    } finally {
      progress = ""
    }
  }
  LaunchedEffect(canSync, connected) { if (canSync) sync(null) }
  val record = draft ?: current

  fun openCropFromUri(uri: Uri) {
    if (record == null || busy) return
    scope.launch {
      progress = "正在打开照片…"
      note = ""
      try {
        cropBitmap = withContext(Dispatchers.IO) { decodeCropBitmap(context, uri) }
      } catch (e: CancellationException) {
        throw e
      } catch (_: Exception) {
        note = "照片无法读取，请换一张"
      } finally {
        progress = ""
      }
    }
  }

  val pick =
    rememberLauncherForActivityResult(PickVisualMedia()) { uri ->
      if (uri != null) openCropFromUri(uri)
    }
  val camera =
    rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
      val uri = shot.takeIf { it.isNotEmpty() }?.let(Uri::parse)
      if (taken && uri != null) openCropFromUri(uri)
    }
  val shoot = {
    val folder = File(context.cacheDir, "workspace-files/camera").apply { mkdirs() }
    val uri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", File(folder, "avatar-${System.currentTimeMillis()}.jpg"))
    shot = uri.toString()
    camera.launch(uri)
  }
  val askCamera = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted -> if (granted) shoot() }

  val colors = LocalGlass.current
  val canEdit = canSync && !busy
  val activeTint = profileAccentColor(record?.accent, colors.primary)

  cropBitmap?.let { bmp ->
    AvatarCropDialog(
      bitmap = bmp,
      onApply = { encoded ->
        record?.let {
          draft = it.copy(avatar = encoded)
          note = ""
        }
        cropBitmap = null
      },
      onCancel = { cropBitmap = null },
    )
  }

  Column(Modifier.fillMaxWidth().letterPaper().padding(Space.L), verticalArrangement = Arrangement.spacedBy(Space.M)) {
    Row(horizontalArrangement = Arrangement.spacedBy(Space.M), verticalAlignment = Alignment.CenterVertically) {
      ProfileCrest(
        monogram = profileMonogram(record?.displayName ?: username),
        avatar = record?.avatar.orEmpty(),
        size = 86.dp,
        accent = record?.accent ?: "rose",
      )
      Column(Modifier.weight(1f)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
          Text("显示昵称", color = colors.inkSoft, style = MaterialTheme.typography.bodySmall)
          Text("${(record?.displayName ?: username).length}/40", color = colors.inkSoft, style = MaterialTheme.typography.bodySmall)
        }
        BasicTextField(
          value = record?.displayName ?: username,
          onValueChange = { raw ->
            val clean = raw.replace("\n", "").replace("\r", "")
            if (record != null && clean.length <= 40) {
              draft = record.copy(displayName = clean)
              note = ""
            }
          },
          enabled = record != null && canEdit,
          modifier = Modifier.fillMaxWidth().semantics { contentDescription = "昵称" }.padding(vertical = Space.S),
          textStyle = MaterialTheme.typography.titleLarge.copy(fontFamily = songti, fontWeight = FontWeight.Bold, color = colors.ink),
          cursorBrush = SolidColor(activeTint),
          maxLines = 2,
        )
        Box(Modifier.fillMaxWidth().height(1.dp).background(stationeryGold()))
        if (record != null && canSync) {
          Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            TextButton(enabled = canEdit, onClick = { pick.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) }) {
              Text("相册选图", color = activeTint)
            }
            TextButton(
              enabled = canEdit,
              onClick = {
                if (context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                  shoot()
                } else {
                  askCamera.launch(Manifest.permission.CAMERA)
                }
              },
            ) { Text("拍照", color = activeTint) }
            if (record.avatar.isNotEmpty()) {
              TextButton(enabled = canEdit, onClick = { draft = record.copy(avatar = "") }) {
                Text("用首字", color = colors.inkSoft)
              }
            }
          }
        }
      }
    }

    if (record != null && canSync) {
      StitchLine()
      Column(verticalArrangement = Arrangement.spacedBy(Space.S)) {
        Text("官方印章头像", color = colors.inkSoft, style = MaterialTheme.typography.bodySmall)
        for (rowItems in PROFILE_PRESETS.chunked(4)) {
          Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (preset in rowItems) {
              val selected = record.avatar == "preset:${preset.id}"
              Column(
                modifier =
                  Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(10.dp))
                    .background(if (selected) activeTint.copy(alpha = 0.12f) else colors.cell)
                    .border(
                      if (selected) 1.5.dp else 1.dp,
                      if (selected) activeTint else stationeryGold().copy(alpha = 0.35f),
                      RoundedCornerShape(10.dp),
                    ).clickable(enabled = canEdit) {
                      draft = record.copy(avatar = "preset:${preset.id}")
                      note = ""
                    }.padding(vertical = 8.dp, horizontal = 4.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(3.dp),
              ) {
                Icon(preset.icon, preset.label, Modifier.size(18.dp), tint = if (selected) activeTint else colors.ink)
                Text(
                  preset.label,
                  fontSize = 10.sp,
                  color = if (selected) activeTint else colors.inkSoft,
                  maxLines = 1,
                  overflow = TextOverflow.Ellipsis,
                )
              }
            }
          }
        }
      }

      Column(verticalArrangement = Arrangement.spacedBy(Space.S)) {
        Text("印章配色", color = colors.inkSoft, style = MaterialTheme.typography.bodySmall)
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
          for (item in PROFILE_ACCENTS) {
            val selected = record.accent == item.id
            val swatchColor = profileAccentColor(item.id, colors.primary)
            Box(
              modifier =
                Modifier
                  .size(26.dp)
                  .clip(CircleShape)
                  .background(swatchColor)
                  .then(
                    if (selected) {
                      Modifier.border(2.dp, colors.ink, CircleShape).padding(2.dp).border(2.dp, sheetPaper(), CircleShape)
                    } else {
                      Modifier
                    },
                  ).clickable(enabled = canEdit) {
                    draft = record.copy(accent = item.id)
                    showHexInput = false
                    note = ""
                  }.semantics { contentDescription = item.label },
            )
          }
          Spacer(Modifier.weight(1f))
          TextButton(
            enabled = canEdit,
            onClick = {
              showHexInput = !showHexInput
              hexText = profileAccentHex(record.accent) ?: "#822744"
            },
          ) { Text("自选色", color = activeTint) }
        }
        if (showHexInput) {
          Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Space.S)) {
            BasicTextField(
              value = hexText,
              onValueChange = { raw ->
                val clean = raw.trim().take(7)
                hexText = clean
                if (HEX_COLOR_RE.matches(clean.lowercase())) {
                  draft = record.copy(accent = clean.lowercase())
                  note = ""
                }
              },
              enabled = canEdit,
              modifier =
                Modifier
                  .weight(1f)
                  .clip(RoundedCornerShape(8.dp))
                  .background(colors.cell)
                  .padding(horizontal = 10.dp, vertical = 8.dp),
              textStyle = MaterialTheme.typography.bodyMedium.copy(color = colors.ink),
              cursorBrush = SolidColor(activeTint),
              singleLine = true,
            )
            Text("输入 #RRGGBB", style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
          }
        }
      }
    }

    Postmark(LocalDate.now().format(DateTimeFormatter.ofPattern("M·d")), "资料", Modifier.align(Alignment.End))
  }

  if (record != null) {
    Column(Modifier.fillMaxWidth().letterPaper().padding(Space.L), verticalArrangement = Arrangement.spacedBy(Space.M)) {
      Column(verticalArrangement = Arrangement.spacedBy(Space.XS)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
          Text("碧琪怎么称呼你（选填）", fontFamily = songti, fontWeight = FontWeight.SemiBold, color = colors.ink)
          Text("${record.callName.length}/24", style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
        }
        BasicTextField(
          value = record.callName,
          onValueChange = { raw ->
            val clean = raw.replace("\n", "").replace("\r", "")
            if (clean.length <= 24) {
              draft = record.copy(callName = clean)
              note = ""
            }
          },
          enabled = canEdit,
          modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
          textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.ink),
          cursorBrush = SolidColor(activeTint),
          singleLine = true,
          decorationBox = { inner ->
            if (record.callName.isEmpty()) Text("例如：小陈、老板、宝子", color = colors.inkSoft.copy(alpha = 0.65f))
            inner()
          },
        )
        Box(Modifier.fillMaxWidth().height(1.dp).background(stationeryGold().copy(alpha = 0.6f)))
      }

      Column(verticalArrangement = Arrangement.spacedBy(Space.XS)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
          Text("个性签名 / 简介（选填）", fontFamily = songti, fontWeight = FontWeight.SemiBold, color = colors.ink)
          Text("${record.bio.length}/120", style = MaterialTheme.typography.bodySmall, color = colors.inkSoft)
        }
        BasicTextField(
          value = record.bio,
          onValueChange = { raw ->
            if (raw.length <= 120) {
              draft = record.copy(bio = raw)
              note = ""
            }
          },
          enabled = canEdit,
          modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
          textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.ink),
          cursorBrush = SolidColor(activeTint),
          maxLines = 4,
          decorationBox = { inner ->
            if (record.bio.isEmpty()) Text("写一句介绍或最近状态…", color = colors.inkSoft.copy(alpha = 0.65f))
            inner()
          },
        )
        Box(Modifier.fillMaxWidth().height(1.dp).background(stationeryGold().copy(alpha = 0.6f)))
      }
    }

    Text("回复风格", fontFamily = songti, fontWeight = FontWeight.Bold, color = colors.ink)
    Row(horizontalArrangement = Arrangement.spacedBy(Space.S)) {
      for ((value, label) in listOf("auto" to "自动", "short" to "简洁", "steps" to "分步")) {
        StampChip(label, value == record.style, Modifier.weight(1f), enabled = canEdit) {
          draft = record.copy(style = value)
          note = ""
        }
      }
    }
  }
  account()
  if (busy || note.isNotBlank()) {
    Text(progress.ifEmpty { note }, color = if (note.startsWith("没") || note.contains("失败")) MaterialTheme.colorScheme.error else colors.inkSoft, style = MaterialTheme.typography.bodyMedium)
  }
  if (canSync && draft == null && note == "没读到资料") {
    QuietPill("重新读取", Modifier.fillMaxWidth(), enabled = !busy) { scope.launch { sync(null) } }
  }
  if (canSync && draft != null) {
    Row(horizontalArrangement = Arrangement.spacedBy(Space.M), verticalAlignment = Alignment.CenterVertically) {
      QuietPill("放弃更改", Modifier.weight(1f), enabled = !busy) {
        draft = null
        note = ""
      }
      if (record != null) {
        SealButton(if (note == "没存上") "重试" else "保存", "保存资料", !busy && canSaveProfile(draft, current)) {
          scope.launch { sync(record) }
        }
      }
    }
  }
}

@Composable
internal fun UsageCell(usage: PhoneUsage) {
  GlassGroup {
    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
      usage.taskUsage?.let { task ->
        Text("最近发起的手机任务", style = MaterialTheme.typography.labelLarge, color = LocalGlass.current.inkSoft)
        Text(task.caption(), style = MaterialTheme.typography.titleLarge)
        if (task.parts.size > 1) {
          task.parts.forEach { Text(it.caption(), style = MaterialTheme.typography.bodySmall) }
        }
        usage.today?.let { Text("今天 · " + it.caption(), style = MaterialTheme.typography.bodyMedium) }
        usage.last7Days?.let { Text("近 7 天 · " + it.caption(), style = MaterialTheme.typography.bodyMedium) }
        GroupLine()
      }
      Text("手机对话 · 上一轮", style = MaterialTheme.typography.labelLarge, color = LocalGlass.current.inkSoft)
      Text("模型 ${usage.calls} 次  ·  工具 ${usage.tools} 次", style = MaterialTheme.typography.titleLarge)
      formatTokenUsage(usage)?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
      Text("60 秒内最多 ${usage.peak60s} 次模型调用 · 报错 ${usage.errors} 次", style = MaterialTheme.typography.bodySmall)
      Text("电脑工具 ${usage.computer} 次 · 命令 ${usage.commands} 次 · 批量计划 ${usage.batchSteps} 步", style = MaterialTheme.typography.bodyMedium)
      if (usage.reads > 0) Text("状态读取 ${usage.reads} 次，其中连续相同请求 ${usage.repeats} 次")
      if (usage.toolErrors + usage.unconfirmed + usage.unfinished > 0) {
        Text("工具报错 ${usage.toolErrors} 次 · 待核实 ${usage.unconfirmed} 次 · 模型缺少结束记录 ${usage.unfinished} 次")
      }
      usage.recent?.let { r ->
        GroupLine()
        Text("近 ${r.turns} 轮共 ${r.calls} 次模型调用", style = MaterialTheme.typography.titleMedium)
        if (r.computerTurns > 0) Text("含电脑操作的 ${r.computerTurns} 轮共调用模型 ${r.computerCalls} 次")
      }
      Text("不代表账号实际扣额", style = MaterialTheme.typography.bodySmall, color = LocalGlass.current.inkSoft)
    }
  }
}
