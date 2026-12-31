package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.chat.ChatMessage
import ai.openclaw.app.chat.ChatSessionEntry
import ai.openclaw.app.pinkie.PinkieDraft
import ai.openclaw.app.pinkie.PinkieRoom
import ai.openclaw.app.pinkie.RoomSupport
import ai.openclaw.app.ui.chat.friendlySessionName

/** A key of a chat this phone started; only those can be side chats. */
internal fun isRoomKey(
  key: String,
  mainKey: String,
): Boolean = key.startsWith(phoneMain(mainKey) + "-")

/** Whether the chat on screen is a side chat, so it gets its own title and the way back. */
internal fun inRoom(
  key: String,
  mainKey: String,
  rooms: List<PinkieRoom>,
  support: RoomSupport,
): Boolean = support == RoomSupport.Yes && key != phoneMain(mainKey) && (rooms.any { it.key == key } || isRoomKey(key, mainKey))

/** A side chat without a name of its own shows the title its conversation got by itself. */
internal fun roomName(
  key: String,
  mainKey: String,
  rooms: List<PinkieRoom>,
  sessions: List<ChatSessionEntry>,
): String {
  rooms
    .firstOrNull { it.key == key }
    ?.title
    ?.takeIf { it.isNotBlank() }
    ?.let { return it }
  val auto = sessionTitle(key, mainKey, sessions)
  if (auto == "新对话" && isRoomKey(key, mainKey)) return auto
  return if (auto == "新对话") friendlySessionName(key).take(24) else auto
}

/** Those that wait for a yes, then those at work, then what failed; the rest stay as they came. */
internal fun roomOrder(rooms: List<PinkieRoom>): List<PinkieRoom> =
  rooms.sortedBy {
    when {
      it.waiting -> 0
      it.working -> 1
      it.failed -> 2
      else -> 3
    }
  }

/** The one line a fresh side chat offers: what the key says and what it sends. */
internal data class RoomOpener(
  val label: String,
  val words: String,
)

internal fun roomOpener(about: String): RoomOpener {
  val reason = about.trim()
  if (reason.isEmpty()) return RoomOpener("帮我理一下下一步", "帮我理一下下一步")
  return RoomOpener("先把这件事拆成几步", "先把这件事拆成几步：$reason")
}

/** The latest thing said in a conversation, on one line, and when. */
internal data class RoomLine(
  val words: String,
  val at: Long,
)

internal fun lastLine(messages: List<ChatMessage>): RoomLine? =
  messages.asReversed().firstNotNullOfOrNull { message ->
    message.content
      .filter { it.type == "text" }
      .firstNotNullOfOrNull { part -> firstWords(part.text) }
      ?.takeIf { message.role == "assistant" }
      ?.let { RoomLine(plainLine(it), message.timestampMs ?: 0) }
  }

private val markdownLink = Regex("\\[([^\\[\\]]*)]\\([^)]*\\)")

private fun firstWords(text: String?): String? =
  text
    ?.lineSequence()
    ?.map { it.trim() }
    ?.firstOrNull { it.isNotEmpty() }

private fun plainLine(text: String): String =
  markdownLink
    .replace(text) { it.groupValues[1] }
    .replace("**", "")
    .trimStart('#', '>', '-', ' ')
    .take(80)

/** The list the drawer shows: current or archived, narrowed by what was typed. */
internal fun roomRows(
  rooms: List<PinkieRoom>,
  archived: Boolean,
  query: String,
  name: (PinkieRoom) -> String,
): List<PinkieRoom> {
  val words = query.trim()
  return rooms.filter { it.archived == archived && (words.isEmpty() || name(it).contains(words, ignoreCase = true) || it.last.contains(words, ignoreCase = true)) }
}

/**
 * Each conversation keeps what was not sent. The main one keeps the draft the app already holds,
 * so shared pictures and suggestions land where they always did.
 */
internal class RoomDrafts(
  private val main: PinkieDraft,
) {
  private val others = HashMap<String, PinkieDraft>()

  fun of(
    key: String,
    mainKey: String,
  ): PinkieDraft = if (isRoomKey(key, mainKey)) others.getOrPut(key) { PinkieDraft() } else main

  fun forget(key: String) {
    others.remove(key)
  }

  fun clear() {
    main.clear()
    others.clear()
  }
}

/** The line at the foot of the screen when a conversation was left: its row then, and when it was said. */
internal data class RoomPlace(
  val index: Int,
  val offset: Int,
  val saidAt: Long? = null,
) {
  /** The row it is on now, newest first in [lines]: new replies push it up. The old row if it is gone. */
  fun rowIn(lines: List<Long?>): Int = saidAt?.let { at -> lines.indexOf(at).takeIf { it >= 0 } } ?: index
}

/** Where each conversation was read to; absent means at the newest line. */
internal class RoomPlaces {
  private val kept = HashMap<String, RoomPlace>()

  fun leave(
    key: String,
    index: Int,
    offset: Int,
    saidAt: Long? = null,
  ) {
    if (index <= 0 && offset <= 0) kept.remove(key) else kept[key] = RoomPlace(index, offset, saidAt)
  }

  fun of(key: String): RoomPlace? = kept[key]

  fun clear() = kept.clear()
}
