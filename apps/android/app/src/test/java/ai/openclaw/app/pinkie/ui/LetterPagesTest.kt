package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.pinkie.PocketFile
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LetterPagesTest {
  @Test
  fun workOnlyMentionsFailuresWhenNeeded() {
    assertEquals("已经做了 3 步", stepSummary(3, 0, true))
    assertEquals("有 1 步没成", stepSummary(3, 1, false))
    assertEquals("3 步做完", stepSummary(3, 0, false))
  }

  @Test
  fun onlyReadyImagesAreDownloadedForPrints() {
    val file = PocketFile("id", "a.PNG", "image", "run", "sha", 1, 1024, true)
    assertTrue(file.canPreviewImage())
    assertFalse(file.copy(ready = false).canPreviewImage())
    assertFalse(file.copy(title = "a.png.pdf").canPreviewImage())
  }

  @Test
  fun planUsesRealModelDifferences() {
    assertEquals("多了 B", modelHighlight(listOf("A", "B"), listOf("A")))
    assertEquals("A", modelHighlight(listOf("A"), emptyList()))
  }
}
