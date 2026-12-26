package ai.openclaw.app.pinkie.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class PdfDimensionsTest {
  @Test
  fun scalesWithoutAllocatingOversizedBitmaps() {
    assertEquals(1200 to 1600, pdfDimensions(600, 800))
    assertEquals(1600 to 800, pdfDimensions(12000, 6000))
    assertEquals(1 to 1600, pdfDimensions(1, Int.MAX_VALUE))
  }

  @Test(expected = IllegalArgumentException::class)
  fun rejectsEmptyPage() {
    pdfDimensions(0, 1)
  }
}
