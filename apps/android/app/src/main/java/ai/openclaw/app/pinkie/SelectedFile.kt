package ai.openclaw.app.pinkie

import android.content.ContentResolver
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.File

/** Caller grants only this URI. The raw binary is never part of the chat or model input. */
internal object SelectedFile {
  val types =
    arrayOf(
      "text/plain",
      "text/markdown",
      "text/csv",
      "text/tab-separated-values",
      OfficeText.WORD,
      OfficeText.SHEET,
      "application/pdf",
      "image/png",
      "image/jpeg",
    )

  suspend fun read(
    resolver: ContentResolver,
    uri: Uri,
    cache: File,
  ): Selection =
    withContext(Dispatchers.IO) {
      require(uri.scheme == "content")
      val type = resolver.getType(uri)?.substringBefore(';')?.lowercase() ?: ""
      resolver.openInputStream(uri)?.use { stream ->
        when (type) {
          OfficeText.WORD, OfficeText.SHEET -> Selection.Text(OfficeText.read(stream, type))
          "application/pdf", "image/png", "image/jpeg" -> {
            val bytes = OfficeText.bounded(stream)
            ensureActive()
            if (type == "application/pdf" && Build.VERSION.SDK_INT >= 35) {
              val selected = File.createTempFile("pinkie-page-", ".pdf", cache)
              try {
                selected.writeBytes(bytes)
                val body = StringBuilder()
                ParcelFileDescriptor.open(selected, ParcelFileDescriptor.MODE_READ_ONLY).use { descriptor ->
                  PdfRenderer(descriptor).use { pdf ->
                    if (pdf.pageCount <= 40) {
                      for (index in 0 until pdf.pageCount) {
                        ensureActive()
                        pdf.openPage(index).use { page ->
                          val parts = page.textContents
                          // A scanned page in an otherwise searchable PDF must not silently disappear.
                          if (parts.none { it.text.isNotBlank() }) return@withContext Selection.Preview(type)
                          for (part in parts) {
                            if (part.text.length >= LocalNotice.LIMIT - body.length) return@withContext Selection.Preview(type)
                            body.appendLine(part.text)
                          }
                        }
                      }
                    }
                  }
                }
                if (body.isNotBlank() && body.toString().toByteArray().size <= LocalNotice.LIMIT) {
                  return@withContext Selection.Text(LocalNotice.read(body.toString().byteInputStream()))
                }
              } finally {
                selected.delete()
              }
            }
            Selection.Preview(type)
          }
          else -> Selection.Text(LocalNotice.read(stream))
        }
      } ?: throw PinkieException("没能打开文件。")
    }
}

internal sealed interface Selection {
  data class Text(
    val content: String,
  ) : Selection

  data class Preview(
    val mime: String,
  ) : Selection
}
