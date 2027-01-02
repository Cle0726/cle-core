package ai.openclaw.app.pinkie

import org.xml.sax.Attributes
import org.xml.sax.InputSource
import org.xml.sax.helpers.DefaultHandler
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.StringReader
import java.util.zip.ZipInputStream
import javax.xml.parsers.SAXParserFactory

/** Extract body runs and cached cell values, not layout. Never resolve relationships or run macros. */
internal object OfficeText {
  const val WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  const val SHEET = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  const val FILE_LIMIT = 8 * 1024 * 1024
  private const val INFLATED_LIMIT = 16 * 1024 * 1024
  private const val XML_LIMIT = 2 * 1024 * 1024
  private const val BODY = "word/document.xml"
  private const val STRINGS = "xl/sharedStrings.xml"
  private val sheet = Regex("""xl/worksheets/sheet([1-9][0-9]{0,4})\.xml""")

  fun bounded(
    stream: InputStream,
    limit: Int = FILE_LIMIT,
  ): ByteArray {
    val out = ByteArrayOutputStream()
    val buffer = ByteArray(8192)
    while (true) {
      val n = stream.read(buffer)
      if (n < 0) return out.toByteArray()
      if (n == 0 || out.size() + n > limit) throw PinkieException("文件太大，请选择较小的文档。")
      out.write(buffer, 0, n)
    }
  }

  fun read(
    stream: InputStream,
    mime: String,
  ): String {
    require(mime == WORD || mime == SHEET)
    val parts = mutableMapOf<String, ByteArray>()
    var remaining = INFLATED_LIMIT
    var entries = 0
    ZipInputStream(bounded(stream).inputStream()).use { zip ->
      val buffer = ByteArray(8192)
      while (true) {
        val entry = zip.nextEntry ?: break
        require(++entries <= 512)
        val name = entry.name
        val selected = if (mime == WORD) name == BODY else name == STRINGS || sheet.matches(name)
        val part = if (selected) ByteArrayOutputStream() else null
        while (true) {
          val n = zip.read(buffer)
          if (n < 0) break
          remaining -= n
          require(n > 0 && remaining >= 0)
          if (part != null) {
            require(part.size() + n <= XML_LIMIT)
            part.write(buffer, 0, n)
          }
        }
        if (part != null) {
          require(name !in parts && parts.size < 33)
          parts[name] = part.toByteArray()
        }
      }
    }
    val text = StringBuilder()
    val shared = mutableListOf<String>()
    if (mime == WORD) {
      parse(parts.getValue(BODY), BODY, text, shared)
    } else {
      parts[STRINGS]?.let { parse(it, STRINGS, text, shared) }
      val sheets = parts.keys.filter { sheet.matches(it) }.sortedBy { it.substringAfter("/sheet").substringBefore(".").toInt() }
      for (name in sheets) {
        if (text.isNotEmpty()) text.append('\n')
        parse(parts.getValue(name), name, text, shared)
      }
    }
    return LocalNotice.read(text.toString().byteInputStream())
  }

  private fun parse(
    bytes: ByteArray,
    name: String,
    text: StringBuilder,
    shared: MutableList<String>,
  ) {
    val xml = bytes.decodeToString(throwOnInvalidSequence = true).removePrefix("\uFEFF")
    require("<!DOCTYPE" !in xml && "<!ENTITY" !in xml)
    val handler =
      object : DefaultHandler() {
        var depth = 0
        var capture = false
        var cellType = ""
        var skip = 0
        val value = StringBuilder()

        override fun resolveEntity(
          publicId: String?,
          systemId: String?,
        ): InputSource = error("external source")

        override fun startElement(
          uri: String,
          local: String,
          qualified: String,
          attrs: Attributes,
        ) {
          require(++depth <= 96)
          if (skip > 0) return
          val skippedTag = local in setOf("del", "instrText", "f", "rPh")
          val hiddenRow = local == "row" && attrs.getValue("hidden") in listOf("1", "true")
          if (skippedTag || hiddenRow) {
            skip = depth
            return
          }
          when (local) {
            "t" -> capture = true
            "v" -> capture = name != BODY && name != STRINGS
            "tab" -> if (name == BODY) text.append('\t')
            "br" -> if (name == BODY) text.append('\n')
            "si", "c" -> {
              value.clear()
              cellType = attrs.getValue("t").orEmpty()
            }
          }
        }

        override fun characters(
          chars: CharArray,
          start: Int,
          length: Int,
        ) {
          if (capture && skip == 0) {
            val target = if (name == BODY) text else value
            require(target.length + length <= LocalNotice.LIMIT)
            target.append(chars, start, length)
          }
        }

        override fun endElement(
          uri: String,
          local: String,
          qualified: String,
        ) {
          if (skip == 0) {
            if (local == "t" || local == "v") capture = false
            when {
              name == BODY && local == "p" -> text.append('\n')
              name == STRINGS && local == "si" -> {
                require(shared.size < 32768)
                shared.add(value.toString())
              }
              name != BODY && name != STRINGS && local == "c" -> {
                val content = if (cellType == "s") shared[value.toString().trim().toInt()] else value.toString()
                text.append(content).append('\t')
              }
              name != BODY && name != STRINGS && local == "row" -> text.append('\n')
            }
            require(text.length <= LocalNotice.LIMIT)
          }
          if (skip == depth) skip = 0
          depth--
        }
      }
    val factory = SAXParserFactory.newInstance().apply { isNamespaceAware = true }
    factory.newSAXParser().parse(InputSource(StringReader(xml)), handler)
  }
}
