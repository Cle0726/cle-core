package ai.openclaw.app.pinkie.update

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull

/** One Android package offered by a release, as described by `phone-latest.json`. */
internal data class PhoneUpdate(
  val version: String,
  val versionCode: Long,
  val notes: List<String>,
  val file: String,
  val size: Long,
  val sha256: String,
  /** SHA-256 of the signing certificates, current one first. */
  val certs: List<String>,
)

internal class ManifestException(
  message: String,
) : Exception(message)

private const val MAX_APK_BYTES = 600L * 1024 * 1024
private val VERSION = Regex("""\d{1,4}\.\d{1,4}\.\d{1,4}""")
private val SHA256 = Regex("[0-9a-f]{64}")

/**
 * Reads the phone manifest. Returns null when the release simply carries no Android package.
 * The download address is never taken from here: it is built from the version and the file name.
 */
internal fun parsePhoneManifest(text: String): PhoneUpdate? {
  val root =
    try {
      Json.parseToJsonElement(text.removePrefix("\uFEFF")) as? JsonObject
    } catch (_: IllegalArgumentException) {
      null
    } ?: throw ManifestException("not a JSON object")
  if (root.long("schema") != 1L) throw ManifestException("unknown schema")
  val version = root.string("version")
  if (version == null || !VERSION.matches(version)) throw ManifestException("bad version")
  val android = root["android"] ?: return null
  if (android !is JsonObject) throw ManifestException("bad android entry")
  val code = android.long("versionCode")
  if (code == null || code <= 0 || code > Int.MAX_VALUE) throw ManifestException("bad versionCode")
  val file = android.string("file")
  if (file != "super-pinkie-android-$version.apk") throw ManifestException("unexpected file name")
  val size = android.long("size")
  if (size == null || size <= 0 || size > MAX_APK_BYTES) throw ManifestException("bad size")
  val sha256 = android.string("sha256")?.lowercase()
  if (sha256 == null || !SHA256.matches(sha256)) throw ManifestException("bad sha256")
  val certs =
    (android["certs"] as? JsonArray)
      .orEmpty()
      .mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.lowercase() }
      .filter(SHA256::matches)
  if (certs.isEmpty()) throw ManifestException("no signing certificate")
  val notes =
    (root["notes"] as? JsonArray)
      .orEmpty()
      .mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.trim()?.take(120) }
      .filter { it.isNotEmpty() }
      .take(6)
  return PhoneUpdate(version, code, notes, file, size, sha256, certs)
}

private fun JsonObject.string(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

private fun JsonObject.long(key: String): Long? = (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.longOrNull
