package ai.openclaw.app.pinkie

import android.util.AtomicFile
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AtomicFilePersistenceTest {
  @get:Rule val folder = TemporaryFolder()

  @Test
  fun restartReadsTheReplacementButNeverAnAbortedWrite() {
    val path = File(folder.root, "record")
    for (value in listOf("first", "second")) {
      val disk = AtomicFile(path)
      val out = disk.startWrite()
      out.write(value.toByteArray())
      disk.finishWrite(out)
      assertEquals(value, AtomicFile(path).readFully().decodeToString())
    }

    val disk = AtomicFile(path)
    val out = disk.startWrite()
    out.write("not committed".toByteArray())
    disk.failWrite(out)
    assertEquals("second", AtomicFile(path).readFully().decodeToString())
  }
}
