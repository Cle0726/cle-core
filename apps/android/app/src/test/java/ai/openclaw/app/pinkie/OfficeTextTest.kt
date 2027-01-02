package ai.openclaw.app.pinkie

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class OfficeTextTest {
  private fun archive(vararg files: Pair<String, String>) =
    ByteArrayOutputStream()
      .also { out ->
        ZipOutputStream(out).use { zip ->
          for ((path, raw) in files) {
            zip.putNextEntry(ZipEntry(path))
            zip.write(raw.toByteArray())
            zip.closeEntry()
          }
        }
      }.toByteArray()
      .inputStream()

  @Test
  fun wordKeepsParagraphsButIgnoresDeletedTextAndRelationships() {
    val body = """<w:document xmlns:w="urn:word"><w:p><w:t>甲</w:t><w:t>乙</w:t></w:p><w:p><w:del><w:t>旧</w:t></w:del><w:t>丙</w:t></w:p></w:document>"""
    val input = archive("word/document.xml" to body, "word/_rels/document.xml.rels" to "绝不读取")
    assertEquals("甲乙\n丙", OfficeText.read(input, OfficeText.WORD))
  }

  @Test
  fun sheetDecodesSharedStringsAndCachedValuesWithoutEvaluatingFormulas() {
    val table = """<sst><si><t>姓名</t></si></sst>"""
    val cells = """<worksheet><row><c t="s"><v>0</v></c><c><f>DO_NOT_RUN()</f><v>42</v></c></row><row hidden="1"><c><v>秘密</v></c></row></worksheet>"""
    val input = archive("xl/worksheets/sheet1.xml" to cells, "xl/sharedStrings.xml" to table)
    assertEquals("姓名\t42", OfficeText.read(input, OfficeText.SHEET))
  }

  @Test
  fun refusesEntitiesOversizeArchivesAndOversizeText() {
    val body = "word/document.xml"
    for (bad in listOf("<!DOCTYPE root><root/>", "<x><t>" + "字".repeat(25000) + "</t></x>", "a".repeat(2100000))) {
      assertTrue(runCatching { OfficeText.read(archive(body to bad), OfficeText.WORD) }.isFailure)
    }
    assertTrue(runCatching { OfficeText.bounded("超长内容".byteInputStream(), 4) }.isFailure)
  }
}
