package ai.openclaw.app.pinkie

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.File
import java.security.MessageDigest
import java.util.Base64
import java.util.UUID

@Serializable
internal data class PocketTurn(
  val id: String,
  val stage: String,
  val state: String,
  val since: Long,
  val steps: Int,
  val failed: Int,
)

@Serializable
internal data class PocketFile(
  val id: String,
  val title: String,
  val kind: String,
  val run: String,
  val sha: String,
  val v: Int,
  val size: Int,
  val ready: Boolean,
) {
  val safeName: String
    get() = title.substringAfterLast('/').substringAfterLast('\\').takeUnless { it.isBlank() || it.startsWith('.') || it.any(Char::isISOControl) } ?: "Pinkie.txt"
}

@Serializable
internal data class PocketShelf(
  val tasks: List<PocketTurn>,
  val files: List<PocketFile>,
)

internal class PocketWorkClient(
  private val request: suspend (String, String, Long) -> String,
) {
  private val json = Json { ignoreUnknownKeys = true }

  @Serializable
  private data class Part(
    val offset: Int,
    val data: String,
  )

  suspend fun list(session: String): PocketShelf {
    val params = buildJsonObject { put("session", session) }
    return json.decodeFromString(request("pinkie.phone.desk", params.toString(), 12_000L))
  }

  suspend fun fetch(
    item: PocketFile,
    session: String,
    cache: File,
    progress: (Int) -> Unit,
  ): File =
    withContext(Dispatchers.IO) {
      require(item.ready && item.size in 0..(20 * 1024 * 1024))
      val dir = File(cache, "workspace-files/works/" + UUID.randomUUID())
      check(dir.mkdirs())
      val file = File(dir, item.safeName)
      val hash = MessageDigest.getInstance("SHA-256")
      var complete = false
      try {
        file.outputStream().use { out ->
          var offset = 0
          while (offset < item.size) {
            ensureActive()
            val params =
              buildJsonObject {
                put("session", session)
                put("id", item.id)
                put("v", item.v)
                put("offset", offset)
              }
            val part = json.decodeFromString<Part>(request("pinkie.phone.chunk", params.toString(), 20_000L))
            val bytes = Base64.getDecoder().decode(part.data)
            check(part.offset == offset && bytes.size in 1..minOf(item.size - offset, 262144))
            hash.update(bytes)
            out.write(bytes)
            offset += bytes.size
            progress(offset)
          }
        }
        check(hash.digest().joinToString("") { "%02x".format(it) } == item.sha)
        complete = true
        file
      } finally {
        if (!complete) {
          file.delete()
          dir.delete()
        }
      }
    }
}
