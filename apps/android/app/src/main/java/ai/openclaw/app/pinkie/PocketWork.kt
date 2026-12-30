package ai.openclaw.app.pinkie

import ai.openclaw.app.gateway.GatewayRequestNotEnqueued
import ai.openclaw.app.gateway.GatewayRequestOutcomeUnknown
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.File
import java.io.IOException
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
  val taskUsage: TaskUsage? = null,
  val restored: Boolean = false,
)

@Serializable
internal data class PocketFile(
  val id: String,
  val title: String,
  val kind: String,
  val run: String,
  val sha: String,
  val v: Int,
  val size: Long,
  val ready: Boolean,
) {
  val versionKey: String
    get() = "$id:$v"

  val unavailable: String
    get() =
      when {
        size > 20L * 1024 * 1024 -> "超过 20 MiB · 请在电脑查看或拆分"
        size == 0L -> "空文件 · 请在电脑核对"
        else -> "该版本副本不可用 · 请在电脑查看"
      }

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
  private val json =
    Json {
      ignoreUnknownKeys = true
      coerceInputValues = true
    }

  @Serializable
  private data class Part(
    val offset: Int,
    val data: String,
  )

  // Only the current read may be repeated. Never replay a rejected RPC,
  // decode error or a write, and never look up a newer artifact version.
  private suspend fun readChunk(params: String): Part {
    var retries = 0
    while (true) {
      val raw =
        try {
          request("pinkie.phone.chunk", params, 20_000L)
        } catch (e: Exception) {
          if (e !is GatewayRequestNotEnqueued && e !is GatewayRequestOutcomeUnknown && e !is IOException) throw e
          if (retries >= 2) throw e
          retries++
          delay(500L * retries)
          continue
        }
      return json.decodeFromString<Part>(raw)
    }
  }

  suspend fun list(session: String): PocketShelf {
    val params =
      buildJsonObject {
        put("session", session)
        put("deliveryVersions", true)
      }
    return json.decodeFromString(request("pinkie.phone.desk", params.toString(), 12_000L))
  }

  suspend fun fetch(
    item: PocketFile,
    session: String,
    cache: File,
    progress: (Int) -> Unit,
  ): File =
    withContext(Dispatchers.IO) {
      require(item.ready && item.size in 1L..(20L * 1024 * 1024))
      val size = item.size.toInt()
      val dir = File(cache, "workspace-files/works/" + UUID.randomUUID())
      check(dir.mkdirs())
      val file = File(dir, item.safeName)
      val hash = MessageDigest.getInstance("SHA-256")
      var complete = false
      try {
        file.outputStream().use { out ->
          var offset = 0
          while (offset < size) {
            ensureActive()
            val params =
              buildJsonObject {
                put("session", session)
                put("id", item.id)
                put("v", item.v)
                put("offset", offset)
              }
            val part = readChunk(params.toString())
            ensureActive()
            val bytes = Base64.getDecoder().decode(part.data)
            check(part.offset == offset && bytes.size in 1..minOf(size - offset, 262144))
            hash.update(bytes)
            out.write(bytes)
            offset += bytes.size
            progress(offset)
          }
        }
        ensureActive()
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
