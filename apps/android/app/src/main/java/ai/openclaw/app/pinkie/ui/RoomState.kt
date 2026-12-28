package ai.openclaw.app.pinkie.ui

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
  return if (auto == "新对话") friendlySessionName(key).take(24) else auto
}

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
