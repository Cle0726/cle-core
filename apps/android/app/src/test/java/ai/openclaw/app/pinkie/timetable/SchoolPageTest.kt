package ai.openclaw.app.pinkie.timetable

import android.webkit.RenderProcessGoneDetail
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SchoolPageTest {
  @Test
  fun unavailableProviderLeavesImportRecoverable() {
    assertNull(openSchoolPage { throw IllegalStateException("missing provider") })
    assertNull(openSchoolPage { throw UnsatisfiedLinkError() })
  }

  @Test
  fun rendererLossHandsCleanupToTheOwner() {
    var closed = false
    val page = SchoolPage(RuntimeEnvironment.getApplication()) { closed = true }

    // The framework supplies this abstract type; there is no public factory for tests.
    @Suppress("DEPRECATION")
    val detail =
      object : RenderProcessGoneDetail() {
        override fun didCrash() = false

        override fun rendererPriorityAtExit() = 0
      }
    try {
      assertTrue(page.view.webViewClient.onRenderProcessGone(page.view, detail))
      assertTrue(closed)
      assertTrue(page.failing)
    } finally {
      page.view.destroy()
    }
  }
}
