package ai.openclaw.app.pinkie

import ai.openclaw.app.NodeApp
import ai.openclaw.app.pinkie.timetable.Timetable
import ai.openclaw.app.pinkie.todo.Todo
import ai.openclaw.app.pinkie.todo.formatDue
import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import kotlin.concurrent.thread

@Serializable
internal data class BriefingPlan(
  val enabled: Boolean = false,
  val morning: String = "08:30",
  val evening: String = "21:30",
  val sent: Map<String, String> = emptyMap(),
) {
  fun upcoming(
    day: LocalDate,
    zone: ZoneId,
  ): List<Pair<String, Long>> {
    if (!enabled) return emptyList()
    return listOf("morning" to morning, "evening" to evening).mapNotNull { (slot, clock) ->
      val time = runCatching { LocalTime.parse(clock) }.getOrNull() ?: return@mapNotNull null
      if (sent[slot] == day.toString()) return@mapNotNull null
      slot to
        day
          .atTime(time)
          .atZone(zone)
          .toInstant()
          .toEpochMilli()
    }
  }
}

internal fun briefingText(
  slot: String,
  today: LocalDate,
  table: Timetable,
  todos: List<Todo>,
  zone: ZoneId = ZoneId.systemDefault(),
): String {
  val evening = slot == "evening"
  val day = if (evening) today.plusDays(1) else today
  val end =
    day
      .plusDays(1)
      .atStartOfDay(zone)
      .toInstant()
      .toEpochMilli()
  val classes = table.lessonsOn(day)
  val open = todos.filter { !it.deleted && !it.done && it.due in 1L until end }.sortedBy { it.due }
  val label = if (evening) "明天" else "今天"
  val lessons = classes.take(4).joinToString("、") { listOfNotNull(it.start?.toString()?.take(5), it.course.name, it.room.takeIf(String::isNotBlank)).joinToString(" ") }
  val tasks = open.take(4).joinToString("、") { it.title + " " + formatDue(it.due, it.timed, zone).drop(5) }
  return listOf(if (classes.isEmpty()) label + "没课" else "$label $lessons", if (open.isEmpty()) "暂无到期待办" else "待办（${open.size}）$tasks").joinToString("\n").take(480)
}

class PhoneBriefing(
  private val app: NodeApp,
  directory: File,
) {
  private val store = app.getSharedPreferences("pinkie.briefings", Context.MODE_PRIVATE)
  private val key = directory.path
  private val json =
    Json {
      ignoreUnknownKeys = true
      coerceInputValues = true
    }
  private val mutex = Mutex()
  private val alarm = app.getSystemService(AlarmManager::class.java)
  private val intent = PendingIntent.getBroadcast(app, 2, Intent(app, BriefingReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  private var plan = runCatching { json.decodeFromString<BriefingPlan>(store.getString(key, null).orEmpty()) }.getOrDefault(BriefingPlan())
  private var dirty = store.getBoolean("$key.dirty", false)
  private var revision = 0
  private var desktopEnabled = false
  val enabled: Boolean @Synchronized get() = plan.enabled

  @Synchronized
  fun set(on: Boolean) {
    revision++
    save(plan.copy(enabled = on), true)
    schedule()
  }

  private fun save(
    next: BriefingPlan,
    pending: Boolean,
  ) {
    if (!store
        .edit()
        .putString(key, json.encodeToString(next))
        .putBoolean("$key.dirty", pending)
        .commit()
    ) {
      throw PinkieException("早晚报没有保存成功。")
    }
    plan = next
    dirty = pending
  }

  suspend fun sync(
    host: String,
    request: suspend (String, String, Long) -> String,
  ) = mutex.withLock {
    val (version, wanted) = synchronized(this) { revision to plan.enabled.takeIf { dirty } }
    val reply = if (wanted == null) request("pinkie.briefing.status", "{}", 15000) else request("pinkie.briefing.set", """{"enabled":$wanted}""", 15000)
    val remote = json.decodeFromString<BriefingPlan>(reply)
    synchronized(this) {
      if (version != revision || app.phoneData.briefing !== this) return@withLock
      desktopEnabled = remote.enabled
      store.edit().putString("$key.host", host.substringAfter('|')).apply()
      val sent = remote.sent.toMutableMap()
      plan.sent.forEach { (slot, day) -> if (day > sent[slot].orEmpty()) sent[slot] = day }
      val next = remote.copy(sent = sent)
      if (next != plan || dirty) save(next, false)
      app.pinkieCards.localStatus(this, enabled)
      schedule()
    }
  }

  @Synchronized
  fun accept(event: PinkieEvent): Boolean {
    if (event.kind != "done" || event.hostId != store.getString("$key.host", null)) return true
    val slot =
      when (event.title) {
        "早报到了" -> "morning"
        "晚报到了" -> "evening"
        else -> return true
      }
    if (event.createdAt <= 0) return true
    val at = if (event.createdAt < 100000000000L) event.createdAt * 1000 else event.createdAt
    val day =
      Instant
        .ofEpochMilli(at)
        .atZone(ZoneId.systemDefault())
        .toLocalDate()
        .toString()
    if (store.getString("$key.local.$slot", null) == day) return false
    if (plan.sent[slot].orEmpty() >= day) return true
    save(plan.copy(sent = plan.sent + (slot to day)), dirty)
    schedule()
    return true
  }

  fun dismiss() {
    runCatching { alarm.cancel(intent) }
    val manager = app.getSystemService(NotificationManager::class.java)
    runCatching { manager.cancel("briefing", 0) }
    runCatching { manager.cancel("briefing", 1) }
  }

  @Synchronized
  fun schedule(now: Long = System.currentTimeMillis()) {
    if (app.phoneData.briefing !== this) return
    val zone = ZoneId.systemDefault()
    val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    val at = (plan.upcoming(today, zone) + plan.upcoming(today.plusDays(1), zone)).map { it.second }.filter { it > now }.minOrNull()
    if (at == null || app.pinkie.session.value == null) {
      runCatching { alarm.cancel(intent) }
      return
    }
    runCatching {
      if (alarm.canScheduleExactAlarms()) {
        alarm.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
      } else {
        alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
      }
    }
  }

  @Synchronized
  fun run(now: Long = System.currentTimeMillis()) {
    if (app.phoneData.briefing !== this || app.pinkie.session.value == null) return
    val zone = ZoneId.systemDefault()
    val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
    val connected =
      app
        .peekRuntime()
        ?.gatewayConnectionDisplay
        ?.value
        ?.isConnected == true
    if (!desktopEnabled || !connected) {
      for ((slot, at) in plan.upcoming(today, zone)) {
        if (now - at !in 0..7200000L) continue
        val evening = slot == "evening"
        val body = briefingText(slot, today, app.timetable.state.value, app.todos.items.value, zone)
        if (app.phoneData.briefing !== this) return
        showReminder(app, "briefing", if (evening) 1 else 0, if (evening) "晚报" else "早报", body)
        store.edit().putString("$key.local.$slot", today.toString()).apply()
        save(plan.copy(sent = plan.sent + (slot to today.toString())), dirty)
      }
    }
    schedule(now)
  }
}

class BriefingReceiver : BroadcastReceiver() {
  override fun onReceive(
    context: Context,
    intent: Intent,
  ) {
    val pending = goAsync()
    val app = context.applicationContext as NodeApp
    thread {
      try {
        app.phoneData.briefing.run()
      } finally {
        pending.finish()
      }
    }
  }
}
