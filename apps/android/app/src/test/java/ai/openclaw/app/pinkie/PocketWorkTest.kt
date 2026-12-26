package ai.openclaw.app.pinkie

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class PocketWorkTest {
  @get:Rule
  val cache = TemporaryFolder()

  @Test
  fun reassemblePinnedChunksAndRejectCorruption() =
    runTest {
      val item = PocketFile("a", "../a.txt", "doc", "r", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", 4, 3, true)
      val client =
        PocketWorkClient { _, params, _ ->
          check(params.contains("\"v\":4"))
          if (params.contains("\"offset\":0")) """{"offset":0,"data":"YQ=="}""" else """{"offset":1,"data":"YmM="}"""
        }
      val file = client.fetch(item, "session", cache.root) {}
      assertEquals("a.txt", file.name)
      assertEquals("abc", file.readText())
      val corrupt = PocketWorkClient { _, _, _ -> """{"offset":0,"data":"YWJk"}""" }
      assertTrue(runCatching { corrupt.fetch(item, "session", cache.root) {} }.isFailure)
      assertEquals(1, cache.root.walk().count { it.isFile })
    }
}
