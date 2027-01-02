package ai.openclaw.app.pinkie

import ai.openclaw.app.gateway.GatewayRequestRejected
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** A side chat of the one main conversation, as the computer lists it. */
@Serializable
data class PinkieRoom(
  val key: String,
  val title: String = "",
  val about: String = "",
  /** "idle", "working", "waiting" or "failed". */
  val state: String = "idle",
  val last: String = "",
  val unread: Boolean = false,
  val archived: Boolean = false,
  val createdAt: Long = 0,
  val updatedAt: Long = 0,
) {
  val working: Boolean get() = state == "working"
  val waiting: Boolean get() = state == "waiting"
  val failed: Boolean get() = state == "failed"
}

/** Whether the connected computer knows side chats at all. */
enum class RoomSupport { Unknown, Yes, No }

/** The longest title the computer takes. */
const val ROOM_TITLE_MAX = 24

/** The `pinkie.rooms.*` methods on the connected computer. [request] is the same operator RPC [PinkieCards] uses. */
class PinkieRooms(
  private val request: suspend (method: String, paramsJson: String, timeoutMs: Long) -> String,
) {
  private companion object {
    const val TIMEOUT_MS = 20_000L
  }

  private val json =
    Json {
      ignoreUnknownKeys = true
      coerceInputValues = true
    }

  @Serializable
  private data class Listed(
    val rooms: List<PinkieRoom> = emptyList(),
  )

  @Serializable
  private data class One(
    val room: PinkieRoom? = null,
    val existed: Boolean = false,
  )

  private val _rooms = MutableStateFlow<List<PinkieRoom>>(emptyList())

  /** Current and archived side chats; most recently busy first. */
  val rooms: StateFlow<List<PinkieRoom>> = _rooms.asStateFlow()

  private val _support = MutableStateFlow(RoomSupport.Unknown)
  val support: StateFlow<RoomSupport> = _support.asStateFlow()

  // Changes with every computer, so a late answer from the last one is dropped.
  private var owner = 0

  /** Another computer: nothing from the last one carries over. */
  fun reset() {
    owner++
    _rooms.value = emptyList()
    _support.value = RoomSupport.Unknown
  }

  /** Asks again; an old computer without side chats is remembered as [RoomSupport.No] and is not an error. */
  suspend fun refresh() {
    val asked = owner
    try {
      val current = list(archived = false)
      val archived = list(archived = true)
      if (asked != owner) return
      _rooms.value = (current + archived).distinctBy { it.key }.sortedByDescending { it.updatedAt }
      _support.value = RoomSupport.Yes
    } catch (err: GatewayRequestRejected) {
      if (!unknownMethod(err.gatewayError.message)) throw PinkieException(err.gatewayError.message)
      if (asked == owner) {
        _rooms.value = emptyList()
        _support.value = RoomSupport.No
      }
    }
  }

  /** Leave the label unset for the computer's title service. Older computers reject before creating. */
  suspend fun createForTopic(phoneMain: String): PinkieRoom {
    val asked = owner
    val room =
      try {
        val answer = send("pinkie.rooms.create", buildJsonObject { put("autoTitle", true) })
        decode<One>(answer).room ?: throw PinkieException("没有建成，请再试一次。")
      } catch (error: PinkieException) {
        if (error.message != "给子聊天起个名字。") throw error
        // The original phone "new chat" path materializes a UUID session on first send.
        PinkieRoom("$phoneMain-" + java.util.UUID.randomUUID(), title = "新对话")
      }
    if (asked != owner) throw PinkieException("电脑已经切换。")
    put(room)
    return room
  }

  /** Only a fresh answer for the visible side chat can extend the remote activity light. */
  internal suspend fun confirmWorking(key: String): Boolean {
    val asked = owner
    val before = _rooms.value.firstOrNull { it.key == key && it.working && !it.archived } ?: return false
    val next = list(archived = false).firstOrNull { it.key == key } ?: return false
    if (asked != owner || before !in _rooms.value || next.updatedAt < before.updatedAt) return false
    if (!next.working) _rooms.value = _rooms.value.map { if (it == before) it.copy(state = next.state) else it }
    return next.working
  }

  /** A title can arrive after the end-of-turn refresh. Never replace a newer edit or state. */
  internal suspend fun refreshTopic(key: String) {
    val asked = owner
    val before = _rooms.value.firstOrNull { it.key == key && it.title == "新对话" } ?: return
    val title = list(archived = false).firstOrNull { it.key == key }?.title ?: return
    if (asked != owner || title.isBlank() || title == before.title) return
    _rooms.value = _rooms.value.map { if (it.key == key && it.title == before.title) it.copy(title = title) else it }
  }

  /** A new side chat, or the one already open under this name. */
  suspend fun create(
    title: String,
    about: String = "",
  ): PinkieRoom {
    val answer =
      send(
        "pinkie.rooms.create",
        buildJsonObject {
          put("title", title.trim().take(ROOM_TITLE_MAX))
          if (about.isNotBlank()) put("about", about.trim())
        },
      )
    val room = decode<One>(answer).room ?: throw PinkieException("没有建成，请再试一次。")
    put(room)
    return room
  }

  suspend fun rename(
    key: String,
    title: String,
  ) = change(key, "rename", title.trim().take(ROOM_TITLE_MAX))

  suspend fun archive(key: String) = change(key, "archive")

  suspend fun restore(key: String) = change(key, "restore")

  /** Takes the chat off the list only; deleting the conversation itself is [PinkieChats.delete]. */
  suspend fun remove(key: String) {
    change(key, "remove")
    _rooms.value = _rooms.value.filterNot { it.key == key }
  }

  /** The dot goes at once; the computer is told after. */
  suspend fun read(key: String) {
    val room = _rooms.value.firstOrNull { it.key == key } ?: return
    if (!room.unread && !room.failed) return
    _rooms.value = _rooms.value.map { if (it.key == key) it.copy(unread = false, state = if (it.failed) "idle" else it.state) else it }
    change(key, "read")
  }

  private suspend fun change(
    key: String,
    action: String,
    title: String? = null,
  ) {
    val answer =
      send(
        "pinkie.rooms.change",
        buildJsonObject {
          put("key", key)
          put("action", action)
          if (title != null) put("title", title)
        },
      )
    decode<One>(answer).room?.let(::put)
  }

  private fun put(room: PinkieRoom) {
    val rest = _rooms.value.filterNot { it.key == room.key }
    _rooms.value = (rest + room).sortedByDescending { it.updatedAt }
  }

  private suspend fun list(archived: Boolean): List<PinkieRoom> {
    val params = buildJsonObject { if (archived) put("archived", true) }
    val answer = request("pinkie.rooms.list", params.toString(), TIMEOUT_MS)
    return decode<Listed>(answer).rooms.filter { it.archived == archived }
  }

  private inline fun <reified T> decode(raw: String): T =
    try {
      json.decodeFromString(raw.ifBlank { "{}" })
    } catch (_: SerializationException) {
      throw PinkieException("电脑返回的子聊天格式不完整。")
    }

  private suspend fun send(
    method: String,
    params: JsonObject,
  ): String =
    try {
      request(method, params.toString(), TIMEOUT_MS)
    } catch (err: GatewayRequestRejected) {
      // The computer words these for the user.
      throw PinkieException(err.gatewayError.message)
    }

  private fun unknownMethod(message: String): Boolean = "unknown method" in message.lowercase()
}

private const val ROOM_LINK = "pinkie://room/"

private val roomMarkdownLink = Regex("\\[([^\\[\\]\\n]*)]\\((pinkie://room/[^\\s)]*)\\)")

/** The chat a link points at, or null for any other link. */
fun roomKeyOf(destination: String): String? =
  destination
    .takeIf { it.startsWith(ROOM_LINK) }
    ?.removePrefix(ROOM_LINK)
    ?.let { runCatching { java.net.URLDecoder.decode(it.replace("+", "%2B"), "UTF-8") }.getOrNull() }
    ?.takeIf { it.isNotBlank() }

/** A link to a chat that is not on the list reads as plain words. */
fun plainUnknownRooms(
  text: String,
  rooms: List<PinkieRoom>,
): String {
  if (ROOM_LINK !in text) return text
  return roomMarkdownLink.replace(text) { found ->
    val key = roomKeyOf(found.groupValues[2])
    if (key != null && rooms.any { it.key == key }) found.value else found.groupValues[1]
  }
}

/** The chats [text] points at that [rooms] does not have: the list is behind, or the chat is gone. */
fun unlistedRooms(
  text: String,
  rooms: List<PinkieRoom>,
): List<String> {
  if (ROOM_LINK !in text) return emptyList()
  val listed = rooms.mapTo(HashSet()) { it.key }
  return roomMarkdownLink
    .findAll(text)
    .mapNotNull { roomKeyOf(it.groupValues[2]) }
    .filterNot { it in listed }
    .toList()
}

/** The time today, then "昨天", the weekday within a week, and the date before that. */
fun roomTime(
  at: Long,
  now: Long,
  zone: java.time.ZoneId = java.time.ZoneId.systemDefault(),
): String {
  if (at <= 0) return ""
  val then =
    java.time.Instant
      .ofEpochMilli(at)
      .atZone(zone)
  val day = then.toLocalDate()
  val today =
    java.time.Instant
      .ofEpochMilli(now)
      .atZone(zone)
      .toLocalDate()
  return when {
    !day.isBefore(today) -> "${then.hour}:${then.minute.toString().padStart(2, '0')}"
    day == today.minusDays(1) -> "昨天"
    day.isAfter(today.minusDays(7)) -> "周${"一二三四五六日"[day.dayOfWeek.value - 1]}"
    else -> "${day.monthValue} 月 ${day.dayOfMonth} 日"
  }
}

/** The one word a row shows for what a chat is doing. */
fun roomStateLabel(room: PinkieRoom): String? =
  when {
    room.waiting -> "等你确认"
    room.working -> "在干活"
    room.failed -> "没做成"
    else -> null
  }
