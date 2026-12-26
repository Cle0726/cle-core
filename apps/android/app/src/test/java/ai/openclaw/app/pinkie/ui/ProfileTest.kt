package ai.openclaw.app.pinkie.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class ProfileTest {
  @Test
  fun accountCrestAndDeviceSuffix() {
    assertEquals("P", profileMonogram(null))
    assertEquals("陈", profileMonogram(" 陈同学"))
    assertEquals("🌱", profileMonogram("🌱名字"))
    assertEquals("A", profileMonogram(" amy"))
    assertEquals("345678", shortDeviceTag("12345678"))
  }
}
