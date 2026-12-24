package ai.openclaw.app.pinkie.timetable

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject

/** What the user signed in to a school's site with. [works] is false from an attempt until the school lets them in. */
@Serializable
data class SchoolSignIn(
  val name: String,
  val secret: String,
  val works: Boolean,
)

/** The school the user last imported from. */
@Serializable
data class LastSchool(
  val id: String,
  val script: String,
  val address: String,
)

@Serializable
private data class Remembered(
  val keep: Boolean = true,
  val signIns: Map<String, SchoolSignIn> = emptyMap(),
  val last: LastSchool? = null,
)

/**
 * Schools forget their visitors after minutes; this does not. [read] and [write] are the phone's encrypted store:
 * nothing here is sent anywhere but back to the page of the same school.
 */
class SchoolMemory(
  read: () -> String?,
  private val write: (String) -> Unit,
) {
  private val json = Json { ignoreUnknownKeys = true }
  private var kept = read()?.let { runCatching { json.decodeFromString(Remembered.serializer(), it) }.getOrNull() } ?: Remembered()

  var keep: Boolean
    get() = kept.keep
    set(value) = save(if (value) kept.copy(keep = true) else kept.copy(keep = false, signIns = emptyMap()))

  var last: LastSchool?
    get() = kept.last
    set(value) = save(kept.copy(last = value))

  operator fun get(origin: String): SchoolSignIn? = kept.signIns[origin]

  operator fun set(
    origin: String,
    signIn: SchoolSignIn,
  ) {
    if (keep && this[origin] != signIn) save(kept.copy(signIns = kept.signIns + (origin to signIn)))
  }

  private fun save(next: Remembered) {
    kept = next
    write(json.encodeToString(Remembered.serializer(), next))
  }
}

/** One visit to a school's site: hears from signin.js and answers with the script to run in the page, if any. */
class SchoolVisit(
  private val memory: SchoolMemory,
) {
  private var typed: Pair<String, SchoolSignIn>? = null
  private var tried: String? = null

  fun receive(
    origin: String,
    text: String,
  ): String? {
    val message = runCatching { Json.parseToJsonElement(text).jsonObject }.getOrNull() ?: return null
    when ((message["action"] as? JsonPrimitive)?.contentOrNull) {
      "signin" -> {
        val data = message["data"] as? JsonObject ?: return null
        val name = (data["name"] as? JsonPrimitive)?.contentOrNull
        val secret = (data["secret"] as? JsonPrimitive)?.contentOrNull
        if (!name.isNullOrEmpty() && !secret.isNullOrEmpty()) typed = origin to SchoolSignIn(name, secret, works = true)
      }
      "clear" -> {
        typed?.let { (where, signIn) -> memory[where] = signIn }
        if (typed == null) tried?.let { where -> memory[where]?.let { memory[where] = it.copy(works = true) } }
        typed = null
      }
      "form" -> {
        // The form again right after the user filled it in: the school said no.
        if (typed != null) {
          typed = null
          return null
        }
        val saved = memory[origin] ?: return null
        // Schools lock an account after a few wrong passwords: one try a visit, none after a failed one.
        val go = saved.works && tried == null
        if (go) {
          tried = origin
          memory[origin] = saved.copy(works = false)
        }
        return "window.pinkieFillSignIn(${JsonPrimitive(origin)}, ${JsonPrimitive(saved.name)}, ${JsonPrimitive(saved.secret)}, $go)"
      }
    }
    return null
  }
}
