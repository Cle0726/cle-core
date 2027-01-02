package ai.openclaw.app.pinkie.timetable

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import java.net.URI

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
  /** Where the classes were read, for schools whose script needs that very page. */
  val page: String = "",
  val desktop: Boolean = false,
  /** What the user answered the script, by question, so it need not ask again. */
  val answers: Map<String, String> = emptyMap(),
) {
  // Migrate the retired LZZY form; other browser imports can start on any campus.
  fun forRefresh(): LastSchool {
    if (id != "LZZY" && script != "PINKIE-any.js") return this
    val start = if (id == "LZZY") "https://zfjw.lzzy.net/sso/jziotlogin" else schoolRoute(address)
    val target = if (id == "LZZY" && script != "PINKIE-any.js") "" else schoolRoute(page)
    return copy(
      script = "PINKIE-any.js",
      address = start.ifEmpty { target },
      page = target,
      answers =
        answers.filter { (key, value) ->
          val choices = key.removePrefix("菜单：").split('|')
          key.startsWith("菜单：") && choices.size in 2..8 && choices.all { it in schoolMenus } && value in choices
        },
    )
  }
}

internal val schoolMenus = setOf("信息查询", "教学信息", "学业服务", "学习中心", "应用中心", "我的应用", "全部应用", "学生服务", "教学服务", "综合服务", "校园门户", "信息门户", "智慧校园", "教务系统", "教学管理", "教务管理")

private val safeRouteQueryKeys = setOf("gnmkdm", "layout", "dotype", "menuid", "tab", "page")
private val safeRouteQueryValue = Regex("^[A-Za-z0-9_.-]{1,32}$")
private val authRoutePattern = Regex("login|token|auth|ticket|callback|logout|signout|qrcode|/\\.\\.", RegexOption.IGNORE_CASE)

// Use the browser's own cookies. Keep only static menu/layout parameters, never tickets or tokens.
internal fun schoolRoute(raw: String): String {
  val url = runCatching { URI(raw) }.getOrNull() ?: return ""
  if (url.scheme !in setOf("http", "https") || url.host == null || url.userInfo != null || isSearchEngineUrl(raw)) return ""
  val base = url.scheme + "://" + url.rawAuthority

  fun path(value: String): String {
    if (!Regex("""(/[a-zA-Z0-9_.-]{0,48}){1,8}""").matches(value)) return "/"
    if (authRoutePattern.containsMatchIn(value)) return "/"
    return value
  }
  val rawPath = url.rawPath.orEmpty()
  val query =
    if (authRoutePattern.containsMatchIn(rawPath)) {
      ""
    } else {
      url.rawQuery
        ?.split('&')
        ?.mapNotNull { pair ->
          val eq = pair.indexOf('=')
          if (eq <= 0) return@mapNotNull null
          val key = pair.substring(0, eq)
          val value = pair.substring(eq + 1)
          if (key.lowercase() in safeRouteQueryKeys && safeRouteQueryValue.matches(value)) "$key=$value" else null
        }?.take(4)
        ?.takeIf { it.isNotEmpty() }
        ?.joinToString("&", prefix = "?")
        .orEmpty()
    }
  val hash =
    url.rawFragment
      ?.let(::path)
      ?.takeUnless { it == "/" }
      ?.let { "#$it" }
      .orEmpty()
  return base + path(rawPath) + query + hash
}

@Serializable
private data class Remembered(
  val keep: Boolean = true,
  val signIns: Map<String, SchoolSignIn> = emptyMap(),
  val last: LastSchool? = null,
  /** Messages of the school the user already knows. */
  val told: List<String> = emptyList(),
  val checkedAt: Long = 0L,
  val lostSignIn: Boolean = false,
  /** Fingerprints of timetable pages already read. */
  val tables: List<String> = emptyList(),
  /** A page that reads differently from the saved classes and waits for the user. */
  val changed: String? = null,
  val failedAt: Long = 0L,
  /** The last week the user was told about. */
  val weekSent: String = "",
  val moves: List<Move> = emptyList(),
  val exams: List<String> = emptyList(),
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
    get() = kept.last?.forRefresh()
    set(value) = save(kept.copy(last = value?.forRefresh()))

  val checkedAt: Long get() = kept.checkedAt

  /** The school wants the user to sign in by hand. */
  val lostSignIn: Boolean get() = kept.lostSignIn

  fun checked(at: Long) = save(kept.copy(checkedAt = at, lostSignIn = false))

  /** True the first time since the school last let us in: the one time to tell the user. */
  fun signInLost(): Boolean {
    val first = !kept.lostSignIn
    save(kept.copy(lostSignIn = true))
    return first
  }

  val changed: Boolean get() = kept.changed != null

  fun knows(table: String) = table in kept.tables || table == kept.changed

  /** The user saw or saved this page, or it says what is saved already. */
  fun read(table: String) = save(kept.copy(tables = (kept.tables - table + table).takeLast(6), changed = null))

  fun forgetChange() = kept.changed?.let(::read) ?: Unit

  /** True the first time for this page: the one time to tell the user. */
  fun differs(table: String): Boolean {
    val first = kept.changed == null
    save(kept.copy(changed = table))
    return first
  }

  val failedAt: Long get() = kept.failedAt

  fun failed(at: Long) = save(kept.copy(failedAt = at))

  val weekSent: String get() = kept.weekSent

  fun told(week: String) = save(kept.copy(weekSent = week))

  val moves: List<Move> get() = kept.moves

  val exams: List<String> get() = kept.exams

  fun moved(
    moves: List<Move>,
    today: String,
  ) = save(kept.copy(moves = (kept.moves + moves).distinct().filter { it.date >= today }.takeLast(40)))

  /** The messages among [texts] not seen before; from now on they count as seen. */
  fun untold(texts: List<String>): List<String> {
    val new = texts.distinct().filter { it !in kept.told }
    if (new.isNotEmpty()) save(kept.copy(told = (kept.told + new).takeLast(100), exams = (kept.exams + new.filter { "考试" in it }).takeLast(10)))
    return new
  }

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

  /** A form this visit cannot get past by itself. */
  var stuck = false
    private set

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
        stuck = false
      }
      "form" -> {
        // The form again right after the user filled it in: the school said no.
        if (typed != null) {
          typed = null
          return null
        }
        val saved = memory[origin]
        stuck = saved == null || !saved.works || tried != null
        if (saved == null) return null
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
