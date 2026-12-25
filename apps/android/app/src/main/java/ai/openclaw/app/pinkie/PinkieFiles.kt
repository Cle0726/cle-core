package ai.openclaw.app.pinkie

import ai.openclaw.app.chat.ChatMessage
import ai.openclaw.app.ui.chat.PendingAttachment
import java.io.InputStream

internal const val MAX_MESSAGE_FILE_BYTES = 10 * 1024 * 1024
internal const val MAX_PICKED_FILES = 8

internal enum class FileProblem(
  val words: String,
) {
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

@Suppress("UNUSED_PARAMETER")
internal fun fileMimeType(
  declared: String?,
  name: String,
): String = declared.orEmpty()

@Suppress("UNUSED_PARAMETER")
internal fun readPickedFile(
  name: String,
  mimeType: String,
  size: Long?,
  open: () -> InputStream?,
): PickedFile = PickedFile.Refused(name, FileProblem.Unreadable)

@Suppress("UNUSED_PARAMETER")
internal fun refusalLine(refused: List<PickedFile.Refused>): String? = null

@Suppress("UNUSED_PARAMETER")
internal fun sentFiles(message: ChatMessage): List<String> = emptyList()

@Suppress("UNUSED_PARAMETER")
internal fun captionOf(
  text: String,
  files: List<String>,
): String = text
