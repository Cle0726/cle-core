package ai.openclaw.app.pinkie.timetable

import android.content.res.AssetManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.net.URLEncoder

/** One way to read one school's timetable page. */
@Serializable
data class SchoolAdapter(
  val name: String,
  val script: String,
  val url: String = "",
  val note: String = "",
  val by: String = "",
  /** Optional school-published SSO entry, opened only at the student's request. */
  val portal: String = "",
) {
  /** Pinkie's own scripts ask the system itself; the others read the page that is open. */
  val readsAnywhere: Boolean get() = script.startsWith("PINKIE-")

  /** The script for schools Pinkie does not know: the phone's model reads the page. */
  val readsByModel: Boolean get() = script == "PINKIE-any.js"
}

@Serializable
data class School(
  val id: String,
  val name: String,
  val initial: String,
  val adapters: List<SchoolAdapter>,
)

@Serializable
private data class SchoolIndex(
  val schools: List<School>,
)

/** The scripts that ship with the app: from ShiGuangSchedule/shiguang_warehouse, and Pinkie's own. */
class SchoolScripts(
  private val assets: AssetManager,
) {
  private val json = Json { ignoreUnknownKeys = true }

  fun schools(): List<School> = json.decodeFromString(SchoolIndex.serializer(), read("schools.json")).schools

  fun runnable(adapter: SchoolAdapter): String = runnable(bridge = read("bridge.js"), script = read("scripts/${adapter.script}"))

  /** The rules for the model. They ship with the app; nothing a page says is added to them. */
  fun tableRules(): String = read("read-table.txt")

  /** Runs in every page of a school's site. */
  fun signIn(browser: Boolean = false): String = read(if (browser) "portal-session.js" else "signin.js")

  private fun read(path: String): String = assets.open("kebiao/$path").bufferedReader().use { it.readText() }
}

private val searchHosts = listOf("bing.com", "baidu.com", "google.com", "sogou.com", "so.com", "duckduckgo.com", "quark.cn")
private val multiPartSuffixes =
  setOf(
    "edu.cn",
    "ac.cn",
    "gov.cn",
    "com.cn",
    "org.cn",
    "net.cn",
    "edu.hk",
    "edu.tw",
    "edu.mo",
    "edu.au",
    "ac.uk",
    "co.uk",
    "ac.jp",
    "co.jp",
    "edu.sg",
    "edu.my",
  )
private val sharedServiceRoots =
  setOf(
    "bing.com",
    "baidu.com",
    "google.com",
    "sogou.com",
    "so.com",
    "duckduckgo.com",
    "quark.cn",
    "qq.com",
    "chaoxing.com",
    "zhihuishu.com",
    "icourse163.org",
    "yuketang.cn",
    "xueyinonline.com",
    "chsi.com.cn",
    "github.com",
    "apple.com",
  )
private val ssoHostPrefixes = listOf("authserver.", "ids.", "cas.", "sso.", "pass.", "login.", "iam.", "oauth.", "unified.", "auth.")
private val ipv4Pattern = Regex("""^\d{1,3}(?:\.\d{1,3}){3}$""")
private val domainPattern = Regex("""^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:/.*)?$""")
private val ipv4UrlPattern = Regex("""^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:/.*)?$""")
private val private172Pattern = Regex("""^172\.(1[6-9]|2\d|3[0-1])\.""")

internal const val DEFAULT_SCHOOL_SEARCH_HOME = "https://cn.bing.com/"

internal fun hostOfUrl(urlString: String): String? = runCatching { URI(urlString.trim()).host?.lowercase()?.takeIf { it.isNotEmpty() } }.getOrNull()

internal fun looksLikeSchoolUrl(typed: String): Boolean {
  val text = typed.trim()
  if (text.isEmpty() || text.any { it.isWhitespace() }) return false
  val lower = text.lowercase()
  if (lower.startsWith("http://") || lower.startsWith("https://")) return true
  return domainPattern.matches(lower) || ipv4UrlPattern.matches(lower)
}

internal fun isSearchEngineUrl(urlString: String): Boolean {
  val host = hostOfUrl(urlString) ?: return false
  return searchHosts.any { host == it || host.endsWith(".$it") }
}

internal fun normalizeSchoolUrl(typed: String): Pair<String, Boolean>? {
  val trimmed = typed.trim()
  if (trimmed.isEmpty()) return null
  val lower = trimmed.lowercase()
  val hasScheme = lower.startsWith("http://") || lower.startsWith("https://")
  val assumedHttps: Boolean
  val raw: String
  if (hasScheme) {
    assumedHttps = false
    raw = trimmed
  } else {
    val hostPart = trimmed.substringBefore('/').lowercase()
    val bareHost = hostPart.substringBefore(':')
    val isLocalOrLan =
      bareHost == "localhost" ||
        bareHost == "127.0.0.1" ||
        bareHost.startsWith("10.") ||
        bareHost.startsWith("192.168.") ||
        private172Pattern.containsMatchIn(bareHost)
    assumedHttps = !isLocalOrLan
    raw = (if (isLocalOrLan) "http://" else "https://") + trimmed
  }
  val host = hostOfUrl(raw) ?: return null
  if (host.isEmpty()) return null
  return raw to assumedHttps
}

internal fun resolveSchoolInput(typed: String): Pair<String, Boolean>? {
  val trimmed = typed.trim()
  if (trimmed.isEmpty()) return null
  val lower = trimmed.lowercase()
  val isExplicit = lower.startsWith("http://") || lower.startsWith("https://")
  val isLocalhost = !trimmed.any { it.isWhitespace() } && (lower == "localhost" || lower.startsWith("localhost:") || lower.startsWith("localhost/"))
  if (isExplicit || isLocalhost || looksLikeSchoolUrl(trimmed)) return normalizeSchoolUrl(trimmed)
  val encoded = URLEncoder.encode(trimmed, "UTF-8")
  return "https://cn.bing.com/search?q=$encoded" to false
}

internal fun rootDomainOf(rawHost: String): String? {
  val host = rawHost.trim().lowercase().trimEnd('.')
  if (host.isEmpty() || host == "localhost" || ipv4Pattern.matches(host)) return null
  val labels = host.split('.').filter { it.isNotEmpty() }
  if (labels.size < 2) return null
  val lastTwo = labels.takeLast(2).joinToString(".")
  val root =
    if (lastTwo in multiPartSuffixes) {
      if (labels.size < 3) return null
      labels.takeLast(3).joinToString(".")
    } else {
      lastTwo
    }
  return root.takeUnless { it in sharedServiceRoots }
}

internal fun isSsoLandingUrl(urlString: String): Boolean {
  val uri = runCatching { URI(urlString.trim()) }.getOrNull() ?: return false
  val host = uri.host?.lowercase().orEmpty()
  if (host.isEmpty()) return false
  if (ssoHostPrefixes.any { host.startsWith(it) }) return true
  val path = uri.path.orEmpty().lowercase()
  return "/personalinfo" in path || "/personcenter" in path || "/authserver" in path
}

internal fun portalCandidatesFor(urlString: String): List<String> {
  val host = hostOfUrl(urlString) ?: return emptyList()
  val root = rootDomainOf(host) ?: return emptyList()
  return listOf("jwxt", "zfjw", "jwgl", "ehall", "portal", "my", "jw").mapNotNull { sub ->
    val candidateHost = "$sub.$root"
    if (candidateHost == host) null else "https://$candidateHost/"
  }
}

internal suspend fun probeFirstReachablePortal(candidates: List<String>): String? {
  if (candidates.isEmpty()) return null
  return withContext(Dispatchers.IO) {
    coroutineScope {
      candidates
        .mapIndexed { index, candidate ->
          async {
            val variants =
              if (candidate.startsWith("https://")) {
                listOf(candidate, "http://" + candidate.removePrefix("https://"))
              } else {
                listOf(candidate)
              }
            for (urlText in variants) {
              val ok =
                runCatching {
                  val conn = (URL(urlText).openConnection() as HttpURLConnection)
                  try {
                    conn.requestMethod = "HEAD"
                    conn.connectTimeout = 3000
                    conn.readTimeout = 3000
                    conn.instanceFollowRedirects = false
                    val code = conn.responseCode
                    code in 200..499 && code != 404
                  } finally {
                    conn.disconnect()
                  }
                }.getOrDefault(false)
              if (ok) return@async index to urlText
            }
            null
          }
        }.awaitAll()
        .filterNotNull()
        .minByOrNull { it.first }
        ?.second
    }
  }
}

/** Schools whose name or id contains what was typed; for a school that is not there, the general systems. */
fun List<School>.matching(typed: String): List<School> {
  val wanted = typed.trim()
  if (wanted.isEmpty()) return this
  return filter { it.name.contains(wanted, ignoreCase = true) || it.id.contains(wanted, ignoreCase = true) }.ifEmpty { filter { it.id.endsWith("_jiaowu") } }
}

/** Finds a dedicated school adapter matching the open webpage host or unique institutional root domain. */
fun List<School>.matchAdapter(urlString: String): Pair<School, SchoolAdapter>? {
  val host = hostOfUrl(urlString) ?: return null
  for (school in this) {
    if (school.id.endsWith("_jiaowu")) continue
    for (adapter in school.adapters) {
      if (adapter.url.isBlank()) continue
      if (hostOfUrl(adapter.url) == host) return school to adapter
    }
  }
  val root = rootDomainOf(host) ?: return null
  val byRoot = mutableListOf<Pair<School, SchoolAdapter>>()
  for (school in this) {
    if (school.id.endsWith("_jiaowu")) continue
    val matching =
      school.adapters.filter { adapter ->
        adapter.url.isNotBlank() && hostOfUrl(adapter.url)?.let(::rootDomainOf) == root
      }
    if (matching.isEmpty()) continue
    val preferred = matching.firstOrNull { it.readsAnywhere && !it.readsByModel } ?: matching.first()
    byRoot += school to preferred
    if (byRoot.size > 1) return null
  }
  return byRoot.firstOrNull()
}

fun List<School>.fallbackAnySchool(): Pair<School, SchoolAdapter> {
  firstOrNull { it.id == "any_jiaowu" }?.let { school ->
    school.adapters.firstOrNull()?.let { return school to it }
  }
  val adapter = SchoolAdapter(name = "自动找课表", script = "PINKIE-any.js", url = "", note = "", by = "Pinkie")
  return School(id = "any_jiaowu", name = "其他学校", initial = "Q", adapters = listOf(adapter)) to adapter
}

/** The script in a scope of its own; the bridge can look up its check functions by name. */
internal fun runnable(
  bridge: String,
  script: String,
): String =
  listOf(
    bridge,
    "(function () {",
    "try {",
    "window.pinkieTimetableScope = function (name) { return eval(name); };",
    script,
    "} catch (err) { window.shiguangBridge.showToast('导入出错：' + err.message); }",
    "})();",
  ).joinToString("\n")
