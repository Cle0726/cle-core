package ai.openclaw.app.pinkie

import android.content.Context
import java.io.File
import java.security.MessageDigest

/** Account-scoped standalone phone chat file, never wiped when computers connect, disconnect or switch. */
internal fun phoneChatFile(
  context: Context,
  username: String,
): File {
  val account = MessageDigest.getInstance("SHA-256").digest(username.toByteArray()).joinToString("") { "%02x".format(it) }
  return File(context.filesDir, "phone/$account/direct-chat.json")
}

/** A phone-only account keeps its original directory when it pairs for the first time. */
internal fun phoneDirectory(
  context: Context,
  username: String,
  computer: String?,
): File {
  fun digest(value: String) = MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") { "%02x".format(it) }
  val account = digest(username)
  val index = context.getSharedPreferences("pinkie.local", Context.MODE_PRIVATE)
  val host = computer?.let(::digest) ?: index.getString("last.$account", null)
  val first = index.getString("first.$account", null) ?: host
  if (host != null && host != index.getString("last.$account", null)) {
    check(
      index
        .edit()
        .putString("first.$account", first)
        .putString("last.$account", host)
        .commit(),
    )
  }
  return File(context.filesDir, "phone/$account/" + if (host == first) "local" else host)
}
