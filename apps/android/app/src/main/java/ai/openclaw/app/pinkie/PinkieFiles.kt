package ai.openclaw.app.pinkie

import ai.openclaw.app.chat.ChatMessage
import ai.openclaw.app.ui.chat.PendingAttachment
import ai.openclaw.app.ui.chat.loadSizedImageAttachment
import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.URLConnection
import java.util.Base64
import java.util.UUID

/**
 * What the files of one message may weigh together. The computer takes 20 MB a file and 25 MB a message
 * (src/gateway/chat-attachments.ts, server-constants.ts), but files travel as text a third longer, and this
 * phone's connection drops a message over 16 MB.
 */
internal const val MAX_MESSAGE_FILE_BYTES = 10 * 1024 * 1024
internal const val MAX_PICKED_FILES = 8

private const val UNKNOWN_KIND = "application/octet-stream"

/** What the message says when the user wrote nothing, see ChatController. */
private const val NO_WORDS = "See attached."

internal enum class FileProblem(
  val words: String,
) {
  // The computer leaves an empty file out without a word.
  Empty("文件是空的"),
  Unreadable("打不开"),
  TooBig("一次最多发 10 MB"),
  TooMany("一次最多选 $MAX_PICKED_FILES 个"),
}

/** What became of one picked or shared file. */
internal sealed interface PickedFile {
  data class Ready(
    val file: PendingAttachment,
  ) : PickedFile

  data class Refused(
    val name: String,
    val problem: FileProblem,
  ) : PickedFile
}

/** Reads what was picked or shared: pictures are made smaller, everything else goes as it is. Not for the main thread. */
internal fun loadPickedFiles(
  resolver: ContentResolver,
  uris: List<Uri>,
): List<PickedFile> =
  uris.mapIndexed { index, uri ->
    val about = describe(resolver, uri)
    if (index >= MAX_PICKED_FILES) {
      PickedFile.Refused(about.name, FileProblem.TooMany)
    } else {
      orUnreadable(about.name) {
        val kind = fileMimeType(resolver.getType(uri), about.name)
        if (kind.startsWith("image/")) {
          PickedFile.Ready(loadSizedImageAttachment(resolver, uri))
        } else {
          readPickedFile(about.name, kind, about.size) { resolver.openInputStream(uri) }
        }
      }
    }
  }

private class About(
  val name: String,
  val size: Long?,
)

private fun describe(
  resolver: ContentResolver,
  uri: Uri,
): About {
  var name = ""
  var size: Long? = null
  try {
    resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { row ->
      if (row.moveToFirst()) {
        val nameAt = row.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        val sizeAt = row.getColumnIndex(OpenableColumns.SIZE)
        if (nameAt >= 0) name = row.getString(nameAt).orEmpty()
        if (sizeAt >= 0 && !row.isNull(sizeAt)) size = row.getLong(sizeAt)
      }
    }
  } catch (_: RuntimeException) {
    // An app that will not describe its file may still let it be read.
  }
  val shown = name.ifBlank { uri.lastPathSegment.orEmpty().substringAfterLast('/') }
  return About(name = shown.filterNot { it.isISOControl() }.trim().ifEmpty { "文件" }, size = size)
}

/** The kind the other app gave, or the one the name tells. */
internal fun fileMimeType(
  declared: String?,
  name: String,
): String {
  val told =
    declared
      .orEmpty()
      .substringBefore(';')
      .trim()
      .lowercase()
  if (told.isNotEmpty() && told != UNKNOWN_KIND && !told.contains('*')) return told
  return URLConnection.guessContentTypeFromName(name) ?: UNKNOWN_KIND
}

internal fun readPickedFile(
  name: String,
  mimeType: String,
  size: Long?,
  open: () -> InputStream?,
): PickedFile {
  if (size != null && size > MAX_MESSAGE_FILE_BYTES) return PickedFile.Refused(name, FileProblem.TooBig)
  return orUnreadable(name) {
    val bytes = open()?.use { it.readUpTo(MAX_MESSAGE_FILE_BYTES + 1) }
    when {
      bytes == null -> PickedFile.Refused(name, FileProblem.Unreadable)
      bytes.isEmpty() -> PickedFile.Refused(name, FileProblem.Empty)
      bytes.size > MAX_MESSAGE_FILE_BYTES -> PickedFile.Refused(name, FileProblem.TooBig)
      else ->
        PickedFile.Ready(
          PendingAttachment(
            id = UUID.randomUUID().toString(),
            fileName = name,
            mimeType = mimeType,
            base64 = Base64.getEncoder().encodeToString(bytes),
          ),
        )
    }
  }
}

/** Another app's file can fail in any way that app likes. */
private inline fun orUnreadable(
  name: String,
  read: () -> PickedFile,
): PickedFile =
  try {
    read()
  } catch (_: IOException) {
    PickedFile.Refused(name, FileProblem.Unreadable)
  } catch (_: RuntimeException) {
    PickedFile.Refused(name, FileProblem.Unreadable)
  }

private fun InputStream.readUpTo(limit: Int): ByteArray {
  val out = ByteArrayOutputStream()
  val part = ByteArray(64 * 1024)
  while (out.size() < limit) {
    val count = read(part, 0, minOf(part.size, limit - out.size()))
    if (count < 0) break
    out.write(part, 0, count)
  }
  return out.toByteArray()
}

/** The file's own size, before it was turned into text. */
internal fun PendingAttachment.byteCount(): Int = base64.length / 4 * 3 - base64.takeLast(2).count { it == '=' }

/** One short line for what did not get in. */
internal fun refusalLine(refused: List<PickedFile.Refused>): String? {
  val first = refused.firstOrNull() ?: return null
  // Unreadable MediaStore entries sometimes provide only a numeric row ID.
  val name = first.name
  val label =
    when {
      first.problem == FileProblem.Unreadable && name.all(Char::isDigit) -> "文件"
      name.codePointCount(0, name.length) <= 16 -> "「$name」"
      else -> "「${name.take(name.offsetByCodePoints(0, 7))}…${name.substring(name.offsetByCodePoints(name.length, -8))}」"
    }
  val others = if (refused.size > 1) "等 ${refused.size} 个" else ""
  return "$label${others}没加上：${first.problem.words}。"
}

// The computer keeps "报告.pdf" as "报告---<uuid>.pdf".
private val storedMark = Regex("---[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?=\\.[^.]*$|$)", RegexOption.IGNORE_CASE)

/** The files the user sent with a message, by name; pictures are shown as pictures. */
internal fun sentFiles(message: ChatMessage): List<String> {
  if (!message.role.equals("user", ignoreCase = true)) return emptyList()
  return message.content.filter { it.type == "file" || it.type == "audio" }.map { part ->
    part.fileName
      .orEmpty()
      .substringAfterLast('/')
      .substringAfterLast('\\')
      .replace(storedMark, "")
      .ifBlank { "文件" }
  }
}

/** The words to show with [files]: none when the user wrote none. */
internal fun captionOf(
  text: String,
  files: List<String>,
): String = if (files.isNotEmpty() && text == NO_WORDS) "" else text
