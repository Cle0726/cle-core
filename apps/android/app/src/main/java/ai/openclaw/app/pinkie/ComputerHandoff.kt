package ai.openclaw.app.pinkie

import ai.openclaw.app.chat.ChatSendOutcome
import kotlinx.coroutines.CancellationException

/** Never enqueue automatic work for a later reconnect or submit it to a different room. */
internal suspend fun submitComputerTask(
  expectedRoom: String,
  activeRoom: String,
  ready: Boolean,
  sendOnce: suspend () -> ChatSendOutcome,
): String? {
  if (expectedRoom != activeRoom || !ready) return "电脑连接或对话已切换，任务没有派出。"
  val outcome =
    try {
      sendOnce()
    } catch (cancelled: CancellationException) {
      throw cancelled
    } catch (_: Exception) {
      ChatSendOutcome.Unconfirmed
    }
  return when (outcome) {
    ChatSendOutcome.Sent -> null
    ChatSendOutcome.Offline -> "电脑未连接，任务没有派出。"
    ChatSendOutcome.Refused -> "电脑未接受任务，请稍后再试。"
    ChatSendOutcome.Unconfirmed -> "还不确定电脑是否收到，请先查看电脑对话。没有自动重发。"
  }
}
