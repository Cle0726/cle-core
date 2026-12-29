package ai.openclaw.app.pinkie.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import android.util.AtomicFile
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

internal fun paperScale(
  width: Int,
  height: Int,
): Double = 1920.0 / maxOf(1920, width, height)

// One local paper, never a persistent photo-library grant or an attachment.
private object PaperFile {
  var photo by mutableStateOf<Bitmap?>(null)
  var fog by mutableFloatStateOf(0.42f)
  var busy by mutableStateOf(false)
  private var loaded = false

  private fun file(context: Context) = AtomicFile(File(context.noBackupFilesDir, "home-paper.jpg"))

  fun saveFog(context: Context) {
    context
      .getSharedPreferences("pinkie.look", Context.MODE_PRIVATE)
      .edit()
      .putFloat("fog", fog)
      .apply()
  }

  suspend fun restore(context: Context) {
    if (loaded || busy) return
    fog = context.getSharedPreferences("pinkie.look", Context.MODE_PRIVATE).getFloat("fog", 0.42f).coerceIn(0f, 1f)
    update(context, null, restoring = true)
  }

  suspend fun update(
    context: Context,
    uri: Uri?,
    restoring: Boolean = false,
  ): Boolean {
    if (busy) return false
    busy = true
    return try {
      withContext(NonCancellable) {
        photo =
          withContext(Dispatchers.IO) {
            val target = file(context)
            when {
              restoring -> if (target.baseFile.exists()) target.openRead().use { BitmapFactory.decodeStream(it) } else null
              uri == null -> {
                target.delete()
                check(!target.baseFile.exists())
                null
              }
              else -> {
                val source = ImageDecoder.createSource(context.contentResolver, uri)
                val decoded =
                  ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
                    val size = info.size
                    val scale = paperScale(size.width, size.height)
                    decoder.setTargetSize(maxOf(1, (size.width * scale).toInt()), maxOf(1, (size.height * scale).toInt()))
                    decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                  }
                val output = target.startWrite()
                try {
                  check(decoded.compress(Bitmap.CompressFormat.JPEG, 90, output))
                  target.finishWrite(output)
                } catch (failure: Exception) {
                  target.failWrite(output)
                  throw failure
                }
                decoded
              }
            }
          }
        loaded = true
        true
      }
    } catch (_: Exception) {
      false
    } finally {
      busy = false
    }
  }
}

@Composable
internal fun HomePaper(
  modifier: Modifier,
  charm: Boolean = true,
) {
  val context = LocalContext.current.applicationContext
  LaunchedEffect(context) { PaperFile.restore(context) }
  val photo = PaperFile.photo
  if (photo == null) {
    Backdrop(modifier, charm)
  } else {
    val dark = isSystemInDarkTheme()
    val ink = if (dark) Color(0xFF131723) else Color(0xFFFCF8F4)
    val opacity = (if (dark) 0.36f else 0.18f) + PaperFile.fog * 0.54f
    val veil = Brush.verticalGradient(listOf(ink.copy(alpha = maxOf(0.64f, opacity)), ink.copy(alpha = opacity), ink.copy(alpha = maxOf(0.46f, opacity))))
    Box(modifier.fillMaxSize()) {
      Image(photo.asImageBitmap(), null, Modifier.matchParentSize(), contentScale = ContentScale.Crop)
      Box(Modifier.matchParentSize().background(veil))
    }
  }
}

@Composable
internal fun PhotoRow() {
  val context = LocalContext.current.applicationContext
  val scope = rememberCoroutineScope()
  val photo = PaperFile.photo
  var failed by remember { mutableStateOf(false) }
  val pick =
    rememberLauncherForActivityResult(PickVisualMedia()) { uri ->
      if (uri != null) scope.launch { failed = !PaperFile.update(context, uri) }
    }
  Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      if (photo != null) {
        Image(photo.asImageBitmap(), null, Modifier.padding(end = 10.dp).size(32.dp, 42.dp).clip(Radii.tag), contentScale = ContentScale.Crop)
      }
      Text("首页背景", Modifier.weight(1f))
      if (photo != null) {
        TextButton(onClick = { scope.launch { failed = !PaperFile.update(context, null) } }, enabled = !PaperFile.busy) { Text("移除", color = LocalGlass.current.inkSoft) }
      }
      // No padding after the words, so they end on the same line as the switches.
      TextButton(
        onClick = { pick.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) },
        enabled = !PaperFile.busy,
        contentPadding = PaddingValues(start = Space.M),
      ) {
        Text(if (photo == null) "选取照片" else "更换", color = accent(isSystemInDarkTheme()))
      }
    }
    if (failed) Text("无法更新背景，请重试。")
    if (photo != null) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Text("雾感", color = LocalGlass.current.inkSoft)
        Slider(
          value = PaperFile.fog,
          onValueChange = { PaperFile.fog = it },
          onValueChangeFinished = { PaperFile.saveFog(context) },
          modifier = Modifier.weight(1f).padding(horizontal = 12.dp).semantics { contentDescription = "背景雾感" },
        )
        Text("${(PaperFile.fog * 100).toInt()}%")
      }
    }
  }
}
