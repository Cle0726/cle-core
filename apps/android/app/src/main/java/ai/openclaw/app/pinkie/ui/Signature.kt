package ai.openclaw.app.pinkie.ui

/** Keys also index the shared, local engraving/flourishes.json score. */
internal enum class Signature(
  val label: String,
) {
  Name("Pinkie"),
  Thinking("正在思考"),
  Search("正在搜索"),
  Memory("正在回忆"),
  Read("正在阅读"),
  Write("正在写作"),
  Pointer("正在操作电脑"),
  Paint("正在绘制"),
  Reply("正在回复"),
  Waiting("等你确认"),
  Control("手动接管中"),
  Offline("电脑未连接"),
  Done("本轮完成"),
  Failed("执行失败"),
  Stopped("已停止"),
  ;

  // Keep the one-line caption about the action, not the identity of the tool.
  fun caption(
    scope: String,
    tool: String?,
  ): String =
    when (this) {
      Name -> ""
      Memory -> "正在查$scope"
      Search -> if (tool == "code_search") "正在搜代码" else "正在搜索网页"
      Read ->
        when (tool) {
          "read" -> "正在读文件"
          "school_timetable" -> "正在看课表"
          "web_fetch", "browser" -> "正在看网页"
          else -> label
        }
      Write ->
        when (tool) {
          "exec", "process", "bash" -> "正在运行命令"
          "write", "edit", "apply_patch", "code_edit" -> "正在写文件"
          "clekk_memory" -> "正在整理记忆"
          "phone_card" -> "正在写确认卡"
          "ask_user" -> "正在准备问题"
          "daily_briefing" -> "正在写简报"
          else -> label
        }
      else -> label
    }

  val busy: Boolean
    get() = this != Name && this != Offline && this != Control && this != Waiting && endingMs == 0L

  val endingMs: Long
    get() =
      when (this) {
        Done -> 1650L
        Failed -> 2530L
        Stopped -> 1930L
        else -> 0L
      }

  // Only the candidate must be stable. Repeated text deltas and tool IDs never restart the pen.
  fun delayFrom(shown: Signature): Long =
    when {
      this == shown || endingMs > 0L || this == Control || this == Waiting -> 0L
      this == Reply && shown == Thinking -> 0L
      this == Offline -> 450L
      shown == Offline || shown == Control || shown == Waiting || shown.endingMs > 0L -> 165L
      this == Name -> 320L
      shown == Name -> 220L
      this == Thinking -> 730L
      else -> 480L
    }
}

internal fun signature(
  pending: Boolean,
  operating: Boolean,
  controlled: Boolean,
  connected: Boolean = true,
  waiting: Boolean = false,
  tool: String? = null,
  action: String? = null,
  replying: Boolean = false,
): Signature {
  if (!connected) return Signature.Offline
  if (controlled) return Signature.Control
  if (waiting) return Signature.Waiting
  // The live feed is machine-wide and stays warm for 4 s. Never let it revive a finished turn.
  if (!pending) return Signature.Name
  return when (tool) {
    "computer", "computer_flow", "app_browser" -> Signature.Pointer
    "pinkie_search", "web_search", "code_search" -> Signature.Search
    "memory_search", "memory_get" -> Signature.Memory
    "clekk_memory" -> if (action == "search" || action == "list") Signature.Memory else Signature.Write
    "read", "web_fetch", "browser", "school_timetable" -> Signature.Read
    "image_generate", "imagegen", "image_generation" -> Signature.Paint
    "exec", "process", "bash", "write", "edit", "apply_patch", "code_edit",
    "phone_card", "daily_briefing", "ask_user",
    -> Signature.Write
    null, "" ->
      when {
        replying -> Signature.Reply
        operating -> Signature.Pointer
        else -> Signature.Thinking
      }
    else -> Signature.Thinking
  }
}

internal fun signatureEnding(state: String): Signature? =
  when (state) {
    "final" -> Signature.Done
    "aborted" -> Signature.Stopped
    "error" -> Signature.Failed
    else -> null
  }
