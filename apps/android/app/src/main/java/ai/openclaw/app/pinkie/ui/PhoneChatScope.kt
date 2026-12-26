package ai.openclaw.app.pinkie.ui

internal fun phoneMain(mainKey: String): String {
  val agent = mainKey.split(':').getOrNull(1)?.takeIf { it.isNotBlank() } ?: "main"
  return "agent:$agent:pinkie-phone"
}

private val phoneKey = Regex("agent:[a-z0-9_-]+:pinkie-phone(?:-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})?", RegexOption.IGNORE_CASE)

internal fun phoneChat(key: String): Boolean = phoneKey.matches(key)

internal fun chatScope(key: String): String = if (phoneChat(key)) "手机记忆" else "电脑记忆"
