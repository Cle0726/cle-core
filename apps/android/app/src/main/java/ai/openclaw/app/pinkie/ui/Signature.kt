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
          "pinkie_session_list" -> "正在查看子会话"
          "watch_changes" -> "正在检查变化"
          "read" -> "正在读文件"
          "school_timetable" -> "正在看课表"
          "web_fetch", "browser" -> "正在看网页"
          else -> label
        }
      Write ->
        when (tool) {
          "cron" -> "正在处理定时任务"
          "pinkie_session_start" -> "正在创建子会话"
          "pinkie_mode_ask" -> "正在请求协作"
          "pinkie_session_message" -> "正在发送消息"
          "phone_todo" -> "正在整理待办"
          "phone_room" -> "正在处理子聊天"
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

  val urgent: Boolean
    get() = this == Waiting || this == Failed

  val endingMs: Long
    get() =
      when (this) {
        Done -> 1650L
        Failed -> 2530L
        Stopped -> 1930L
        else -> 0L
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
    "read", "web_fetch", "browser", "school_timetable", "pinkie_session_list", "watch_changes" -> Signature.Read
    "image_generate", "imagegen", "image_generation" -> Signature.Paint
    "exec", "process", "bash", "write", "edit", "apply_patch", "code_edit",
    "phone_card", "daily_briefing", "ask_user", "cron", "phone_todo", "phone_room",
    "pinkie_session_start", "pinkie_mode_ask", "pinkie_session_message",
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

internal fun phoneActivity(
  reading: Boolean,
  status: String?,
): Signature? =
  when {
    reading -> Signature.Read
    status == "正在撰写" || status == "正在保存" -> Signature.Write
    status != null -> Signature.Thinking
    else -> null
  }

internal fun signatureEnding(state: String): Signature? =
  when (state) {
    "final" -> Signature.Done
    "aborted" -> Signature.Stopped
    "error" -> Signature.Failed
    else -> null
  }
