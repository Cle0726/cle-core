package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.pinkie.ComputerResult

/** View-only. No edits to stored messages, dispatch tags, or exported documents. */
internal data class ReplyReading(
  val caption: String?,
  val markdown: String,
)

internal fun replyReading(
  text: String,
  fromComputer: Boolean = false,
  streaming: Boolean = false,
): ReplyReading {
  if (streaming) return ReplyReading(null, text)
  if (fromComputer) {
    val title = text.substringBefore('\n')
    if (title.length in 6..128 && title.endsWith("】") && ComputerResult.entries.any { title.startsWith("【${it.label} · ") }) {
      val body = text.substringAfter('\n', "")
      if (body.isNotBlank()) return ReplyReading(title.drop(1).dropLast(1), spaceProse(body))
    }
  }
  return ReplyReading(null, spaceProse(text))
}

// Only unformatted, single-line Chinese prose. Leave Markdown, URLs, math, quotations,
// preformatted whitespace and user-provided line breaks to the existing renderer.
private val plainProse = Regex("[一-鿿A-Za-z0-9，。！？、：； ,]+")

private fun spaceProse(text: String): String {
  if (text.length !in 64..4096 || !plainProse.matches(text) || '。' !in text || "  " in text || text.trim() != text) return text
  var start = 0
  return buildString {
    for (index in text.indices) {
      val end = index + 1
      if (text[index] != '。' || text.length - end < 18 || text[end] == ' ') continue
      val lead = start == 0 && end in 6..32 && text.indexOfAny(charArrayOf('？', '！', '。')) == index
      if (!lead && end - start < 44) continue
      if (lead) append("**")
      append(text, start, end)
      if (lead) append("**")
      append("\n\n")
      start = end
    }
    append(text, start, text.length)
  }
}
