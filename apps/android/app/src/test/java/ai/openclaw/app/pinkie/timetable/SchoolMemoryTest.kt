package ai.openclaw.app.pinkie.timetable

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SchoolMemoryTest {
  private val school = "http://jw.example.edu.cn"
  private var disk: String? = null

  private fun memory() = SchoolMemory({ disk }) { disk = it }

  private fun signIn(secret: String) = """{"action":"signin","data":{"name":"2023","secret":"$secret"}}"""

  private val form = """{"action":"form","data":{}}"""
  private val clear = """{"action":"clear","data":{}}"""

  private fun fill(
    secret: String,
    go: Boolean,
  ) = """window.pinkieFillSignIn("$school", "2023", "$secret", $go)"""

  private fun signedIn(secret: String) {
    val visit = SchoolVisit(memory())
    assertNull(visit.receive(school, form))
    visit.receive(school, signIn(secret))
    visit.receive(school, clear)
  }

  @Test
  fun signsInAgainWhenTheSchoolForgets() {
    signedIn("a\\\"b")
    repeat(3) {
      val visit = SchoolVisit(memory())
      assertEquals(fill("a\\\"b", true), visit.receive(school, form))
      visit.receive(school, clear)
    }
  }

  @Test
  fun keepsNothingTheSchoolRefused() {
    val visit = SchoolVisit(memory())
    visit.receive(school, signIn("wrong"))
    assertNull(visit.receive(school, form))
    visit.receive(school, clear)
    assertNull(memory()[school])
  }

  @Test
  fun triesAnOldPasswordOnlyOnce() {
    signedIn("old")
    val visit = SchoolVisit(memory())
    assertEquals(fill("old", true), visit.receive(school, form))
    assertEquals(fill("old", false), visit.receive(school, form))
    // Not on the next visit either, until the user has signed in.
    assertEquals(fill("old", false), SchoolVisit(memory()).receive(school, form))
    signedInAfter("new")
    assertEquals(fill("new", true), SchoolVisit(memory()).receive(school, form))
  }

  private fun signedInAfter(secret: String) {
    val visit = SchoolVisit(memory())
    visit.receive(school, form)
    visit.receive(school, signIn(secret))
    visit.receive(school, clear)
  }

  @Test
  fun otherSitesGetNothing() {
    signedIn("one")
    assertNull(SchoolVisit(memory()).receive("https://jw.example.edu.cn", form))
    assertNull(SchoolVisit(memory()).receive("http://other.example.com", form))
  }

  @Test
  fun switchedOffMeansForgotten() {
    signedIn("one")
    memory().last = LastSchool("X", "x.js", "http://x")
    memory().keep = false
    assertFalse(disk!!.contains("one"))
    signedIn("two")
    assertNull(memory()[school])
    memory().keep = true
    assertTrue(memory().keep)
    assertEquals("X", memory().last?.id)
  }
}
