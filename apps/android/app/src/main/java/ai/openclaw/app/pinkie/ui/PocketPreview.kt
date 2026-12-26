package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.pinkie.PocketFile
import ai.openclaw.app.pinkie.PocketWorkClient
import android.content.ClipData
import android.content.ComponentName
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import android.webkit.MimeTypeMap
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

@Composable
internal fun PocketPreview(
  client: PocketWorkClient,
  item: PocketFile,
  session: String,
  back: () -> Unit,
) {
  val context = LocalContext.current
  val haptic = LocalHapticFeedback.current
  val scope = rememberCoroutineScope()
  var file by remember { mutableStateOf<File?>(null) }
  var failed by remember { mutableStateOf(false) }
  var received by remember { mutableIntStateOf(0) }
  var retry by remember { mutableIntStateOf(0) }
  val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(item.safeName.substringAfterLast('.').lowercase()) ?: "application/octet-stream"
  val save =
    rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument(mime)) { target ->
      val source = file
      if (target != null && source != null) {
        scope.launch {
          val saved =
            withContext(Dispatchers.IO) {
              runCatching {
                val output = checkNotNull(context.contentResolver.openOutputStream(target, "wt"))
                output.use { out -> source.inputStream().use { it.copyTo(out) } } == item.size.toLong()
              }.getOrDefault(false)
            }
          Toast.makeText(context, if (saved) "文件已保存" else "保存失败，请重试", Toast.LENGTH_SHORT).show()
        }
      }
    }
  LaunchedEffect(retry) {
    failed = false
    received = 0
    try {
      file = client.fetch(item, session, context.cacheDir) { received = it }
      haptic.performHapticFeedback(HapticFeedbackType.Confirm)
    } catch (error: CancellationException) {
      throw error
    } catch (_: Exception) {
      failed = true
    }
  }
  Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      TextButton(onClick = back) { Text(if (file == null) "取消" else "返回") }
      Text(item.title, color = LocalGlass.current.ink, maxLines = 2)
    }
    val source = file
    when {
      failed -> TextButton(onClick = { retry++ }) { Text("无法读取文件，点按重试") }
      source == null -> {
        Text("从电脑读取…", color = LocalGlass.current.inkSoft)
        LinearProgressIndicator(progress = { received.toFloat() / maxOf(1, item.size) }, modifier = Modifier.fillMaxWidth())
      }
      else -> {
        fun launch(share: Boolean) {
          try {
            val uri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", source)
            val intent =
              if (share) {
                Intent(Intent.ACTION_SEND).apply {
                  type = if (source.extension.equals("md", ignoreCase = true)) "text/plain" else mime
                  clipData = ClipData.newUri(context.contentResolver, item.safeName, uri)
                  putExtra(Intent.EXTRA_STREAM, uri)
                }
              } else {
                Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime)
              }
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            if (share) {
              // MainActivity accepts inbound shares, but is not an export destination.
              val self = ComponentName(context, ai.openclaw.app.MainActivity::class.java)
              val chooser = Intent.createChooser(intent, "分享作品")
              chooser.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(self))
              context.startActivity(chooser)
            } else {
              context.startActivity(intent)
            }
          } catch (_: Exception) {
            Toast.makeText(context, "没有可打开这个文件的应用，请先保存", Toast.LENGTH_SHORT).show()
          }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
          TextButton(onClick = { launch(false) }) { Text("打开") }
          Button(onClick = { save.launch(item.safeName) }) { Text("下载") }
          TextButton(onClick = { launch(true) }) { Text("分享") }
        }
        InlinePreview(source, item.kind)
      }
    }
  }
}

@Composable
private fun InlinePreview(
  source: File,
  kind: String,
) {
  if (source.extension.equals("pdf", ignoreCase = true)) {
    PdfPreview(source)
    return
  }
  var picture by remember { mutableStateOf<android.graphics.Bitmap?>(null) }
  var text by remember { mutableStateOf("正在准备预览…") }
  LaunchedEffect(source) {
    withContext(Dispatchers.IO) {
      when {
        kind == "image" && source.extension.lowercase() != "svg" -> {
          val options = BitmapFactory.Options()
          options.inJustDecodeBounds = true
          BitmapFactory.decodeFile(source.path, options)
          options.inJustDecodeBounds = false
          while (maxOf(options.outWidth, options.outHeight) / options.inSampleSize.coerceAtLeast(1) > 1600) {
            options.inSampleSize = options.inSampleSize.coerceAtLeast(1) * 2
          }
          picture = BitmapFactory.decodeFile(source.path, options)
          text = "轻点「打开」使用系统查看器。"
        }
        source.extension.lowercase() in setOf("txt", "md", "markdown", "html", "htm", "csv", "tsv", "json", "svg", "css", "py", "js") -> {
          text =
            source.bufferedReader().use {
              val buffer = CharArray(16000)
              val n = it.read(buffer).coerceAtLeast(0)
              String(buffer, 0, n) + if (it.read() >= 0) "\n… 仅预览部分内容" else ""
            }
        }
        else -> text = "文件已就绪。轻点「打开」用手机上的应用预览。"
      }
    }
  }
  val bitmap = picture
  if (bitmap != null) {
    Image(bitmap.asImageBitmap(), "作品预览", Modifier.fillMaxWidth().heightIn(max = 360.dp))
  } else {
    Text(text, Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState()), color = LocalGlass.current.inkSoft)
  }
}

/** Render one page at a time. Bound memory even for an oversized page or a long report. */
internal fun pdfDimensions(
  width: Int,
  height: Int,
): Pair<Int, Int> {
  require(width > 0 && height > 0)
  val scale = 1600.0 / maxOf(width, height)
  return (width * scale).toInt().coerceAtLeast(1) to (height * scale).toInt().coerceAtLeast(1)
}

private fun renderPage(
  source: File,
  page: Int,
): Pair<Int, Bitmap> =
  ParcelFileDescriptor.open(source, ParcelFileDescriptor.MODE_READ_ONLY).use { descriptor ->
    PdfRenderer(descriptor).use { pdf ->
      require(page in 0 until pdf.pageCount)
      pdf.openPage(page).use { opened ->
        val (width, height) = pdfDimensions(opened.width, opened.height)
        val image = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        image.eraseColor(android.graphics.Color.WHITE)
        opened.render(image, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
        pdf.pageCount to image
      }
    }
  }

@Composable
private fun PdfPreview(source: File) {
  var page by remember(source) { mutableIntStateOf(0) }
  var count by remember(source) { mutableIntStateOf(0) }
  var bitmap by remember(source, page) { mutableStateOf<Bitmap?>(null) }
  var failed by remember(source, page) { mutableStateOf(false) }
  LaunchedEffect(source, page) {
    try {
      val result = withContext(Dispatchers.IO) { renderPage(source, page) }
      count = result.first
      bitmap = result.second
    } catch (cancel: CancellationException) {
      throw cancel
    } catch (_: Exception) {
      failed = true
    }
  }
  if (count > 1) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
      TextButton(enabled = page > 0, onClick = { page-- }) { Text("上一页") }
      Text("${page + 1} / $count", color = LocalGlass.current.ink)
      TextButton(enabled = page + 1 < count, onClick = { page++ }) { Text("下一页") }
    }
  }
  val image = bitmap
  when {
    failed -> Text("这份 PDF 暂时无法预览，请点「打开」或下载。", color = LocalGlass.current.inkSoft)
    image == null -> LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
    else ->
      Image(
        image.asImageBitmap(),
        "PDF 第 ${page + 1} 页，共 $count 页",
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).aspectRatio(image.width.toFloat() / image.height),
        contentScale = ContentScale.FillWidth,
      )
  }
}
