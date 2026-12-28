package ai.openclaw.app.pinkie.timetable

import android.content.res.AssetManager
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** One way to read one school's timetable page. */
@Serializable
data class SchoolAdapter(
  val name: String,
  val script: String,
  val url: String = "",
  val note: String = "",
  val by: String = "",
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
  fun signIn(): String = read("signin.js")

  private fun read(path: String): String = assets.open("kebiao/$path").bufferedReader().use { it.readText() }
}

/** Schools whose name or id contains what was typed; for a school that is not there, the general systems. */
fun List<School>.matching(typed: String): List<School> {
  val wanted = typed.trim()
  if (wanted.isEmpty()) return this
  return filter { it.name.contains(wanted, ignoreCase = true) || it.id.contains(wanted, ignoreCase = true) }.ifEmpty { filter { it.id.endsWith("_jiaowu") } }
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
