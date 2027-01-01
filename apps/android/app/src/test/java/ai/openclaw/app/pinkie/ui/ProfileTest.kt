package ai.openclaw.app.pinkie.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class ProfileTest {
  @Test
  fun phoneScopeUsesAgentNotDeviceOrLoosePrefixes() {
    val key = phoneMain("agent:main:node-first")
    assertEquals(key, phoneMain("agent:main:node-second"))
    assertEquals("手机记忆", chatScope(key))
    assertEquals("手机记忆", chatScope("$key-" + java.util.UUID.randomUUID()))
    assertEquals("电脑记忆", chatScope("$key-copy"))
    assertEquals("电脑记忆", chatScope("agent:main:main"))
  }

  @Test
  fun accountCrestAndDeviceSuffix() {
    assertEquals("P", profileMonogram(null))
    assertEquals("陈", profileMonogram(" 陈同学"))
    assertEquals("🌱", profileMonogram("🌱名字"))
    assertEquals("A", profileMonogram(" amy"))
    assertEquals("345678", shortDeviceTag("12345678"))
    assertEquals("#2f4bb0", profileAccentHex("cobalt"))
    assertEquals("#abcdef", profileAccentHex("#AbCdEf"))
    assertEquals(null, profileAccentHex("not-a-color"))
  }
}
