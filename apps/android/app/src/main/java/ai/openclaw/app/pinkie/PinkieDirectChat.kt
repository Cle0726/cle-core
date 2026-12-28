package ai.openclaw.app.pinkie

import ai.openclaw.app.pinkie.timetable.Lesson
import ai.openclaw.app.pinkie.timetable.Timetable
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.UUID

private const val MAX_HISTORY_TURNS = 24
private val TIME_FORMAT = DateTimeFormatter.ofPattern("HH:mm")
private val DAY_LABELS = listOf("周一", "周二", "周三", "周四", "周五", "周六", "周日")

@Serializable
data class DirectChatMessage(
  val id: String,
  val role: String,
  val text: String,
  val timestampMs: Long,
  val failed: Boolean = false,
)

@Serializable
private data class StoredDirectChat(
  val username: String = "",
  val messages: List<DirectChatMessage> = emptyList(),
)

data class DirectRunEnding(
  val seq: Long,
  val state: String,
)

data class DirectChatState(
  val messages: List<DirectChatMessage> = emptyList(),
  val streamingText: String? = null,
  val sending: Boolean = false,
  val error: String? = null,
  val lastEnding: DirectRunEnding? = null,
  val replyingTo: String? = null,
)

/**
 * Standalone chat stored on this phone, talking directly to the official phone model so users can
 * chat and ask about their timetable even when no computer is linked or online.
 */
class PinkieDirectChat(
  private val file: File,
  private val stream: suspend (List<DirectChatTurn>, (String) -> Unit) -> String,
  private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
  private val clock: () -> LocalDateTime = { LocalDateTime.now() },
) {
  private val json = Json { ignoreUnknownKeys = true }
  private val _state = MutableStateFlow(DirectChatState())
  val state: StateFlow<DirectChatState> = _state.asStateFlow()

  private var owner: String? = null
  private var activeJob: Job? = null
  private val queued = ArrayDeque<Pair<String, Timetable>>()
  private var endingSeq: Long = 0L

  private fun nextEnding(state: String): DirectRunEnding {
    endingSeq += 1L
    return DirectRunEnding(seq = endingSeq, state = state)
  }

  /** Loads the saved conversation for [username], resetting if another account signed in. */
  @Synchronized
  fun bind(username: String?) {
    val clean = username?.trim().orEmpty()
    if (clean.isEmpty()) {
      clear()
      return
    }
    if (owner == clean) return
    cancelQueue()
    owner = clean
    val stored = loadStored()
    val kept = if (stored != null && stored.username == clean) stored.messages else emptyList()
    if (stored != null && stored.username != clean) {
      runCatching { file.delete() }
    }
    _state.value = DirectChatState(messages = kept)
  }

  /** The user row exists immediately. Only one request at a time owns the streaming slot. */
  @Synchronized
  fun send(
    rawText: String,
    timetable: Timetable,
    id: String = UUID.randomUUID().toString(),
  ): Boolean {
    val text = rawText.trim()
    if (text.isEmpty()) return false
    val row = DirectChatMessage(id, "user", text, System.currentTimeMillis())
    enqueue(row, timetable, _state.value.messages + row)
    return true
  }

  @Synchronized
  fun retry(
    id: String,
    timetable: Timetable,
  ): Boolean {
    val rows = _state.value.messages.toMutableList()
    val index = rows.indexOfFirst { it.id == id && it.failed }
    if (index < 0) return false
    rows[index] = rows[index].copy(failed = false)
    enqueue(rows[index], timetable, rows)
    return true
  }

  private fun enqueue(
    row: DirectChatMessage,
    timetable: Timetable,
    rows: List<DirectChatMessage>,
  ) {
    _state.value = _state.value.copy(messages = rows, error = null, sending = true)
    persist(rows)
    queued.addLast(row.id to timetable)
    if (activeJob == null) startNext()
  }

  private fun startNext() {
    val (id, timetable) = queued.removeFirstOrNull() ?: return
    val state = _state.value
    _state.value = state.copy(replyingTo = id)
    val history =
      state.messages
        .take(state.messages.indexOfFirst { it.id == id } + 1)
        .filterNot { it.failed }
        .takeLast(MAX_HISTORY_TURNS)
    val turns =
      buildList {
        add(DirectChatTurn(role = "system", content = buildDirectSystemPrompt(timetable, clock())))
        history.forEach { add(DirectChatTurn(it.role, it.text)) }
      }
    val partial = StringBuilder()
    val job =
      scope.launch(start = CoroutineStart.LAZY) {
        try {
          val result =
            stream(turns) { delta ->
              synchronized(this@PinkieDirectChat) {
                if (_state.value.replyingTo == id) {
                  partial.append(delta)
                  _state.value = _state.value.copy(streamingText = partial.toString())
                }
              }
            }
          val text = result.trim().ifEmpty { partial.toString().trim() }
          if (text.isEmpty()) finish(id, "error", error = "模型暂时没有回答。") else finish(id, "final", text)
        } catch (err: CancellationException) {
          throw err
        } catch (err: Exception) {
          finish(id, "error", error = (err as? PinkieException)?.message ?: "暂时没有收到回复，请重试。")
        }
      }
    activeJob = job
    job.invokeOnCompletion { cause ->
      if (cause is CancellationException) finish(id, "aborted", partial.toString().trim())
    }
    job.start()
  }

  @Synchronized
  private fun finish(
    id: String,
    ending: String,
    text: String = "",
    error: String? = null,
  ) {
    val state = _state.value
    if (state.replyingTo != id) return
    val rows = state.messages.toMutableList()
    val index = rows.indexOfFirst { it.id == id }
    if (error != null) rows[index] = rows[index].copy(failed = true)
    if (text.isNotEmpty()) {
      rows.add(index + 1, DirectChatMessage(UUID.randomUUID().toString(), "assistant", text, System.currentTimeMillis()))
    }
    _state.value = state.copy(messages = rows, streamingText = null, sending = queued.isNotEmpty(), error = error, lastEnding = nextEnding(ending), replyingTo = null)
    persist(rows)
    activeJob = null
    startNext()
  }

  /** Keep any text already received, then continue with the next accepted turn. */
  @Synchronized
  fun stop() {
    activeJob?.cancel()
  }

  private fun cancelQueue() {
    queued.clear()
    _state.value = DirectChatState()
    activeJob?.cancel()
    activeJob = null
  }

  /** Starts a fresh conversation on this phone for the same signed-in account. */
  @Synchronized
  fun reset() {
    cancelQueue()
    _state.value = DirectChatState()
    persist(emptyList())
  }

  /** Drops all state and deletes the saved file when the account signs out. */
  @Synchronized
  fun clear() {
    cancelQueue()
    owner = null
    _state.value = DirectChatState()
    runCatching { file.delete() }
  }

  private fun loadStored(): StoredDirectChat? {
    if (!file.isFile) return null
    return runCatching { json.decodeFromString<StoredDirectChat>(file.readText()) }.getOrNull()
  }

  private fun persist(messages: List<DirectChatMessage>) {
    val currentOwner = owner ?: return
    runCatching {
      file.parentFile?.mkdirs()
      file.writeText(json.encodeToString(StoredDirectChat(username = currentOwner, messages = messages)))
    }
  }
}

/** Builds the system prompt for standalone phone chat, including today's and tomorrow's timetable. */
internal fun buildDirectSystemPrompt(
  timetable: Timetable,
  now: LocalDateTime,
): String {
  val today = now.toLocalDate()
  val tomorrow = today.plusDays(1)
  val weekday = DAY_LABELS[today.dayOfWeek.value - 1]
  val week = timetable.weekOf(today)
  val todayLessons = timetable.lessonsOn(today)
  val tomorrowLessons = timetable.lessonsOn(tomorrow)

  return buildString {
    appendLine("你是超级碧琪（Pinkie），现在直接运行在用户的手机上，尚未连接电脑。")
    appendLine("请用自然、亲切的中文回复，用「碧琪」自称，不要说自己是模型或 AI 助手。")
    appendLine("回答写给手机小屏看：先想清楚，第一句就给结论，一般 1–3 句说完，并列的事最多 5 条、每条一行。")
    appendLine("不写思考过程、复述问题、重复的总结和客套结尾。拿不准的、有风险的、要用户自己动手的必须说。用户要文章、教程或明说要详细时再展开。")
    appendLine("你现在可以直接陪用户聊天、解答问题、做计划，也能根据用户手机里已导入的课表回答今天/明天有什么课、上课时间和教室。")
    appendLine("如果用户想让你操作电脑软件、整理电脑文件或控制电脑浏览器，温柔提醒他点右上角连接电脑后碧琪就能代办。")
    appendLine()
    append("当前时间：${today.year}年${today.monthValue}月${today.dayOfMonth}日 $weekday ${now.format(TIME_FORMAT)}")
    if (week != null && week > 0) append("（第${week}周）")
    appendLine()
    if (timetable.courses.isEmpty()) {
      appendLine("手机课表：尚未导入（如果用户问课表，可以提醒点底部「课表」按钮导入，导入后会自动在上课前提醒）。")
    } else {
      val remind = if (timetable.remindBefore > 0) "已开启课前 ${timetable.remindBefore} 分钟本地提醒" else "课前提醒已关闭"
      appendLine("手机课表：已导入 ${timetable.courses.size} 门课程，$remind。")
      appendDayLessons("今天", today, todayLessons)
      appendDayLessons("明天", tomorrow, tomorrowLessons)
    }
  }.trim()
}

private fun StringBuilder.appendDayLessons(
  label: String,
  date: LocalDate,
  lessons: List<Lesson>,
) {
  val day = DAY_LABELS[date.dayOfWeek.value - 1]
  if (lessons.isEmpty()) {
    appendLine("$label（${date.monthValue}月${date.dayOfMonth}日 $day）：无课")
    return
  }
  appendLine("$label（${date.monthValue}月${date.dayOfMonth}日 $day）：")
  lessons.forEach { lesson ->
    val time =
      when {
        lesson.start != null && lesson.end != null -> "${lesson.start.format(TIME_FORMAT)}-${lesson.end.format(TIME_FORMAT)}"
        lesson.start != null -> lesson.start.format(TIME_FORMAT)
        lesson.from != null && lesson.to != null -> "第${lesson.from}-${lesson.to}节"
        else -> "时间未定"
      }
    val room = if (lesson.room.isNotBlank()) " · ${lesson.room}" else ""
    val teacher = if (lesson.course.teacher.isNotBlank()) "（${lesson.course.teacher}）" else ""
    appendLine("- $time ${lesson.course.name}$room$teacher")
  }
}
