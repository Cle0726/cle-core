package ai.openclaw.app.pinkie.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ReplyReadingTest {
  private val lead = "先把开场和演示练熟。"
  private val long = lead + "先计时讲一遍，重点看开头能不能在半分钟内说清楚问题和结果。".repeat(4)

  @Test
  fun denseAnswerGetsALeadAndBreathingRoomWithoutRewritingIt() {
    val shown = replyReading(long).markdown
    assertEquals("**$lead**", shown.substringBefore("\n\n"))
    assertEquals(3, shown.split("\n\n").size)
    assertEquals(long, shown.replace("\n\n", "").replace("**", ""))
    assertEquals(long, replyReading(long, streaming = true).markdown)
  }

  @Test
  fun shortOrStructuredTextKeepsItsOwnBreaksAndSyntax() {
    val inputs = listOf(lead, "    $long", "【引文】$long", "$long\n- 已完成", "**注意**$long", "$long https://example.org", "$long\n\n$long", "~~~\n$long\n~~~", long.repeat(40))
    for (item in inputs) assertEquals(item, replyReading(item).markdown)
  }

  @Test
  fun aReceiptCaptionRequiresAnActualWorkerAndBody() {
    val source = "【电脑回复 · 整理资料】\n正文"
    assertNull(replyReading(source).caption)
    assertNull(replyReading("【电脑回复 · 整理资料】", fromComputer = true).caption)
    assertNull(replyReading("【别的标题】\n正文", fromComputer = true).caption)
    assertEquals(ReplyReading("电脑回复 · 整理资料", "正文"), replyReading(source, fromComputer = true))
  }
}
