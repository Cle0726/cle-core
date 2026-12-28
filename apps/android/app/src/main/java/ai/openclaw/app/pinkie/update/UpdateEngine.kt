package ai.openclaw.app.pinkie.update

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.Call
import okhttp3.OkHttpClient
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicReference

private const val MANIFEST_LIMIT = 64L * 1024
private const val MANIFEST_WAIT_MS = 15_000L

/** Room the system needs beyond the two copies of the package (ours and the installer's). */
private const val SPARE_BYTES = 64L * 1024 * 1024

/** What went wrong, in the words the user sees. */
internal enum class UpdateProblem(
  val words: String,
) {
  OFFLINE("连不上更新服务器，检查网络后再试"),
  BUSY("查询太频繁，稍后再试"),
  MISSING("暂时没有手机版更新信息"),
  UNREADABLE("更新信息读不懂，稍后再试"),
  FOREIGN("下载地址异常，已停止"),
  INTERRUPTED("下载中断，重试会接着下"),
  DAMAGED("安装包校验没通过，已删除"),
  NO_SPACE("手机空间不够，清理后再试"),

  /** The app on this phone was signed with another key: the old test builds. Nothing can go over it. */
  SIGNATURE("装的是旧签名版本，要先卸载再装新版，本机数据会清空"),
  WRONG_KEY("安装包签名和当前 App 不一致，已删除"),
  WRONG_PACKAGE("安装包不是 Pinkie，已删除"),
  OLDER("安装包不比现在的版本新，已删除"),
  INSTALL_ABORTED("安装已取消"),
  INSTALL_BLOCKED("系统拦截了安装"),
  INSTALL_CONFLICT("和手机上已装的版本冲突，要先卸载再装新版，本机数据会清空"),
  INSTALL_UNSUPPORTED("这台手机装不了这个版本"),
  INSTALL_INVALID("系统认为安装包无效"),
  INSTALL_FAILED("安装没有成功"),
}

internal class UpdateFailure(
  val problem: UpdateProblem,
) : Exception(problem.name)

/** More bytes than the manifest announced: not the announced file at all. */
private class Oversized : IOException()

internal sealed interface CheckResult {
  /** [update] is null when the newest release carries no Android package. */
  data class Read(
    val update: PhoneUpdate?,
    val text: String,
    val route: UpdateRoute,
  ) : CheckResult

  data class Failed(
    val problem: UpdateProblem,
  ) : CheckResult
}

/** Fetches the manifest and the package. Knows nothing about Android, so it can be tested on its own. */
internal class UpdateEngine(
  private val client: OkHttpClient,
  private val routes: UpdateRoutes,
) {
  suspend fun check(): CheckResult =
    withContext(Dispatchers.IO) {
      var problem = UpdateProblem.OFFLINE
      for (route in routes.routes) {
        try {
          val answer =
            withTimeoutOrNull(MANIFEST_WAIT_MS) {
              client.getChecked(routes, route.manifestUrl()).use { response ->
                when (response.code) {
                  200 -> {
                    val source = response.body.source()
                    source.request(MANIFEST_LIMIT + 1)
                    if (source.buffer.size > MANIFEST_LIMIT) throw ManifestException("too large")
                    val text = source.buffer.readUtf8()
                    CheckResult.Read(parsePhoneManifest(text), text, route)
                  }
                  404 -> CheckResult.Failed(UpdateProblem.MISSING)
                  403, 429 -> CheckResult.Failed(UpdateProblem.BUSY)
                  else -> CheckResult.Failed(UpdateProblem.OFFLINE)
                }
              }
            }
          when (answer) {
            is CheckResult.Read -> return@withContext answer
            is CheckResult.Failed -> {
              // GitHub itself saying there is no such file settles it; an accelerator saying so does not.
              if (answer.problem == UpdateProblem.MISSING && route.prefix.isEmpty()) return@withContext answer
              if (answer.problem != UpdateProblem.OFFLINE) problem = answer.problem
            }
            null -> Unit
          }
        } catch (_: ForeignRedirect) {
          problem = UpdateProblem.FOREIGN
        } catch (_: ManifestException) {
          problem = UpdateProblem.UNREADABLE
        } catch (_: IOException) {
          // The next route gets its turn.
        }
      }
      CheckResult.Failed(problem)
    }

  /** The finished, hash-checked package in [dir]. A partly fetched one is continued, not started over. */
  suspend fun download(
    update: PhoneUpdate,
    dir: File,
    preferred: UpdateRoute?,
    onProgress: (Long) -> Unit,
  ): File =
    withContext(Dispatchers.IO) {
      dir.mkdirs()
      val whole = File(dir, "pinkie-${update.versionCode}.apk")
      val part = File(dir, "pinkie-${update.versionCode}-${update.sha256.take(12)}.part")
      dir.listFiles()?.filter { it != whole && it != part }?.forEach { it.delete() }
      if (whole.isFile && whole.length() == update.size && sha256Of(whole) == update.sha256) return@withContext whole
      whole.delete()
      if (part.length() > update.size) part.delete()
      if (dir.usableSpace < update.size * 2 - part.length() + SPARE_BYTES) throw UpdateFailure(UpdateProblem.NO_SPACE)
      var problem = UpdateProblem.OFFLINE
      for (route in listOfNotNull(preferred) + routes.routes.filter { it != preferred }) {
        try {
          fetch(route, update, part, onProgress)
          if (part.length() < update.size) {
            problem = UpdateProblem.INTERRUPTED
            continue
          }
          if (part.length() != update.size || sha256Of(part) != update.sha256) {
            part.delete()
            problem = UpdateProblem.DAMAGED
            continue
          }
          if (!part.renameTo(whole)) throw IOException("rename failed")
          return@withContext whole
        } catch (_: ForeignRedirect) {
          problem = UpdateProblem.FOREIGN
        } catch (_: Oversized) {
          part.delete()
          problem = UpdateProblem.DAMAGED
        } catch (_: IOException) {
          // A cancelled download ends here too; that is not a problem to report.
          ensureActive()
          if (dir.usableSpace < SPARE_BYTES / 8) throw UpdateFailure(UpdateProblem.NO_SPACE)
          if (problem != UpdateProblem.DAMAGED) problem = if (part.length() > 0) UpdateProblem.INTERRUPTED else UpdateProblem.OFFLINE
        }
      }
      throw UpdateFailure(problem)
    }

  private suspend fun fetch(
    route: UpdateRoute,
    update: PhoneUpdate,
    part: File,
    onProgress: (Long) -> Unit,
  ) {
    val have = part.length()
    if (have == update.size) return
    val headers = if (have > 0) mapOf("Range" to "bytes=$have-") else emptyMap()
    withContext(Dispatchers.IO) {
      // A read waiting on a stalled network does not notice cancellation; closing its call wakes it.
      val current = AtomicReference<Call?>()
      val guard =
        launch {
          try {
            awaitCancellation()
          } finally {
            current.get()?.cancel()
          }
        }
      try {
        client.getChecked(routes, route.assetUrl(update.version, update.file), headers, current::set).use { response ->
          val from =
            when {
              response.code == 200 -> 0L
              response.code == 206 && have > 0 && response.header("Content-Range")?.startsWith("bytes $have-") == true -> have
              else -> {
                if (response.code == 416) part.delete()
                throw IOException("HTTP ${response.code}")
              }
            }
          RandomAccessFile(part, "rw").use { out ->
            out.setLength(from)
            out.seek(from)
            onProgress(from)
            val input = response.body.byteStream()
            val buffer = ByteArray(64 * 1024)
            var total = from
            while (true) {
              ensureActive()
              val read = input.read(buffer)
              if (read < 0) break
              total += read
              if (total > update.size) throw Oversized()
              out.write(buffer, 0, read)
              onProgress(total)
            }
          }
        }
      } finally {
        current.set(null)
        guard.cancel()
      }
    }
  }
}

internal fun sha256Hex(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes).toHex()

internal fun sha256Of(file: File): String {
  val digest = MessageDigest.getInstance("SHA-256")
  file.inputStream().use { input ->
    val buffer = ByteArray(64 * 1024)
    while (true) {
      val read = input.read(buffer)
      if (read < 0) break
      digest.update(buffer, 0, read)
    }
  }
  return digest.digest().toHex()
}

private fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it) }
