package ai.openclaw.app.pinkie

import ai.openclaw.app.SecurePrefs
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.bouncycastle.crypto.agreement.X25519Agreement
import org.bouncycastle.crypto.digests.SHA256Digest
import org.bouncycastle.crypto.generators.HKDFBytesGenerator
import org.bouncycastle.crypto.params.Ed25519PublicKeyParameters
import org.bouncycastle.crypto.params.HKDFParameters
import org.bouncycastle.crypto.params.X25519PrivateKeyParameters
import org.bouncycastle.crypto.params.X25519PublicKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import java.io.IOException
import java.nio.ByteBuffer
import java.security.GeneralSecurityException
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

private const val E2E_MAGIC: Byte = 0xE2.toByte()
private const val E2E_VERSION: Byte = 1
private const val FLAG_TEXT: Byte = 0
private const val FLAG_BINARY: Byte = 1
private const val HEADER_LEN = 11
private const val TAG_LEN = 16
private const val DIR_P2C: Byte = 1
private const val DIR_C2P: Byte = 2
private val TRANSCRIPT_DOMAIN = "pinkie-e2e-v1\u0000".toByteArray(Charsets.UTF_8)
private val INFO_P2C = "pinkie-e2e-v1/p2c".toByteArray(Charsets.UTF_8)
private val INFO_C2P = "pinkie-e2e-v1/c2p".toByteArray(Charsets.UTF_8)
private val b64uEnc = Base64.getUrlEncoder().withoutPadding()
private val b64uDec = Base64.getUrlDecoder()
private val e2eJson = Json { ignoreUnknownKeys = true }

/** Exception thrown when E2E handshake, host identity verification, or decryption fails. */
class PinkieE2EException(
  message: String,
  val identityMismatch: Boolean = false,
) : IOException(message)

/** Decrypted payload recovered from one E2E binary frame. */
data class PinkieE2EFrame(
  val isBinary: Boolean,
  val data: ByteArray,
) {
  override fun equals(other: Any?): Boolean {
    if (this === other) return true
    if (other !is PinkieE2EFrame) return false
    return isBinary == other.isBinary && data.contentEquals(other.data)
  }

  override fun hashCode(): Int = 31 * isBinary.hashCode() + data.contentHashCode()
}

/** Result of completing an E2E handshake: the verified computer identity key and active cipher session. */
data class PinkieE2EResult(
  val idPk: String,
  val session: PinkieE2ESession,
)

/** Stores Trust-On-First-Use Ed25519 host identity keys per computer ID. */
object PinkieE2EPins {
  private const val PREFIX = "pinkie.e2e.idpk."

  fun load(
    prefs: SecurePrefs,
    computerId: String,
  ): String? = prefs.getString(PREFIX + computerId)?.takeIf { it.isNotBlank() }

  fun save(
    prefs: SecurePrefs,
    computerId: String,
    idPk: String,
  ) {
    prefs.putString(PREFIX + computerId, idPk)
  }

  fun clear(
    prefs: SecurePrefs,
    computerId: String,
  ) {
    prefs.remove(PREFIX + computerId)
  }
}

/** Bidirectional AES-256-GCM tunnel matching super-pinkie phone-e2e-crypto.mjs. */
class PinkieE2ESession(
  sendKey: ByteArray,
  recvKey: ByteArray,
  private val sendDir: Byte = DIR_P2C,
  private val recvDir: Byte = DIR_C2P,
) {
  private val sendSpec = SecretKeySpec(sendKey.copyOf(), "AES")
  private val recvSpec = SecretKeySpec(recvKey.copyOf(), "AES")
  private var sendSeq: Long = 0L
  private var recvSeq: Long = 0L

  fun sealText(text: String): ByteArray = seal(text.toByteArray(Charsets.UTF_8), isBinary = false)

  fun sealBinary(data: ByteArray): ByteArray = seal(data, isBinary = true)

  fun seal(
    plain: ByteArray,
    isBinary: Boolean,
  ): ByteArray {
    val seq = sendSeq++
    val header =
      ByteBuffer
        .allocate(HEADER_LEN)
        .put(E2E_MAGIC)
        .put(E2E_VERSION)
        .put(if (isBinary) FLAG_BINARY else FLAG_TEXT)
        .putLong(seq)
        .array()
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, sendSpec, GCMParameterSpec(TAG_LEN * 8, makeIv(sendDir, seq)))
    cipher.updateAAD(header)
    val sealed = cipher.doFinal(plain)
    val out = ByteArray(HEADER_LEN + sealed.size)
    System.arraycopy(header, 0, out, 0, HEADER_LEN)
    System.arraycopy(sealed, 0, out, HEADER_LEN, sealed.size)
    return out
  }

  fun open(frame: ByteArray): PinkieE2EFrame {
    if (frame.size < HEADER_LEN + TAG_LEN) throw PinkieE2EException("e2e frame too short")
    if (frame[0] != E2E_MAGIC || frame[1] != E2E_VERSION) throw PinkieE2EException("bad e2e header")
    val flags = frame[2]
    if (flags != FLAG_TEXT && flags != FLAG_BINARY) throw PinkieE2EException("bad e2e flags")
    val seq = ByteBuffer.wrap(frame, 3, 8).long
    if (seq != recvSeq) throw PinkieE2EException("e2e sequence mismatch")
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    return try {
      cipher.init(Cipher.DECRYPT_MODE, recvSpec, GCMParameterSpec(TAG_LEN * 8, makeIv(recvDir, seq)))
      cipher.updateAAD(frame, 0, HEADER_LEN)
      val plain = cipher.doFinal(frame, HEADER_LEN, frame.size - HEADER_LEN)
      recvSeq += 1L
      PinkieE2EFrame(isBinary = flags == FLAG_BINARY, data = plain)
    } catch (_: GeneralSecurityException) {
      throw PinkieE2EException("bad e2e auth tag")
    }
  }
}

/** Client-side X25519 + Ed25519 + HKDF-SHA256 handshake matching phone-e2e-crypto.mjs. */
class PinkieE2EHandshake internal constructor(
  private val peerPrivate: X25519PrivateKeyParameters,
  private val peerNonce: ByteArray,
) {
  companion object {
    fun start(random: SecureRandom = SecureRandom()): PinkieE2EHandshake {
      val nonce = ByteArray(16).also(random::nextBytes)
      return PinkieE2EHandshake(X25519PrivateKeyParameters(random), nonce)
    }
  }

  private val peerPublicRaw: ByteArray = peerPrivate.generatePublicKey().encoded

  fun helloJson(): String =
    buildJsonObject {
      put("type", "pinkie.e2e.hello")
      put("v", E2E_VERSION.toInt())
      put("pk", b64uEnc.encodeToString(peerPublicRaw))
      put("nonce", b64uEnc.encodeToString(peerNonce))
    }.toString()

  fun finish(
    ackJson: String,
    pinnedIdPk: String? = null,
  ): PinkieE2EResult {
    val ack =
      runCatching { e2eJson.parseToJsonElement(ackJson) as? JsonObject }.getOrNull()
        ?: throw PinkieE2EException("invalid e2e ack")
    if (ack.text("type") != "pinkie.e2e.ack" || ack["v"]?.jsonPrimitive?.intOrNull != E2E_VERSION.toInt()) {
      throw PinkieE2EException("invalid e2e ack")
    }
    val idPk = ack.text("idPk") ?: throw PinkieE2EException("malformed e2e ack")
    val hostPk = decodeB64u(ack.text("pk"), 32, 32)
    val hostNonce = decodeB64u(ack.text("nonce"), 16, 32)
    val idPkRaw = decodeB64u(idPk, 32, 32)
    val sig = decodeB64u(ack.text("sig"), 64, 64)
    if (!pinnedIdPk.isNullOrEmpty() && idPk != pinnedIdPk) {
      throw PinkieE2EException("host identity mismatch", identityMismatch = true)
    }
    val transcript = concat(TRANSCRIPT_DOMAIN, peerPublicRaw, peerNonce, hostPk, hostNonce)
    val verifier = Ed25519Signer()
    verifier.init(false, Ed25519PublicKeyParameters(idPkRaw, 0))
    verifier.update(transcript, 0, transcript.size)
    if (!verifier.verifySignature(sig)) {
      throw PinkieE2EException("bad host signature")
    }
    val agreement = X25519Agreement()
    agreement.init(peerPrivate)
    val shared = ByteArray(agreement.agreementSize)
    agreement.calculateAgreement(X25519PublicKeyParameters(hostPk, 0), shared, 0)
    val salt = concat(peerNonce, hostNonce)
    val p2c = hkdfSha256(shared, salt, INFO_P2C)
    val c2p = hkdfSha256(shared, salt, INFO_C2P)
    return PinkieE2EResult(idPk = idPk, session = PinkieE2ESession(sendKey = p2c, recvKey = c2p))
  }
}

/** OkHttp WebSocket wrapper that negotiates Pinkie E2E before exposing the socket to callers. */
class PinkieE2ESocket private constructor(
  private val originalRequest: Request,
  private val pinnedIdPk: String?,
  private val onPin: (String) -> Unit,
  private val downstream: WebSocketListener,
) : WebSocket {
  companion object {
    /** Returns an opener that wraps linked Pinkie connections in E2E and leaves direct connections untouched. */
    fun opener(prefs: SecurePrefs): (OkHttpClient, Request, WebSocketListener) -> WebSocket =
      { client, request, listener ->
        val computerId = request.header(PinkieLink.COMPUTER_HEADER)
        if (computerId.isNullOrBlank()) {
          client.newWebSocket(request, listener)
        } else {
          open(
            client = client,
            request = request,
            pinnedIdPk = PinkieE2EPins.load(prefs, computerId),
            onPin = { idPk -> PinkieE2EPins.save(prefs, computerId, idPk) },
            listener = listener,
          )
        }
      }

    fun open(
      client: OkHttpClient,
      request: Request,
      pinnedIdPk: String?,
      onPin: (String) -> Unit,
      listener: WebSocketListener,
    ): WebSocket {
      val wrapper = PinkieE2ESocket(request, pinnedIdPk, onPin, listener)
      wrapper.attach(client)
      return wrapper
    }
  }

  private val handshake = PinkieE2EHandshake.start()
  private val sendLock = Any()

  @Volatile
  private var raw: WebSocket? = null

  @Volatile
  private var session: PinkieE2ESession? = null

  @Volatile
  private var openResponse: Response? = null

  @Volatile
  private var failed = false

  private fun attach(client: OkHttpClient) {
    raw =
      client.newWebSocket(
        originalRequest,
        object : WebSocketListener() {
          override fun onOpen(
            webSocket: WebSocket,
            response: Response,
          ) {
            openResponse = response
            if (!webSocket.send(handshake.helloJson())) {
              fail(webSocket, PinkieE2EException("failed to send e2e hello"), response)
            }
          }

          override fun onMessage(
            webSocket: WebSocket,
            text: String,
          ) {
            if (failed) return
            if (session != null) {
              fail(webSocket, PinkieE2EException("unexpected plaintext frame after e2e"), null)
              return
            }
            val parsed = runCatching { e2eJson.parseToJsonElement(text) as? JsonObject }.getOrNull()
            if (parsed.text("type") != "pinkie.e2e.ack") return
            try {
              val established = handshake.finish(text, pinnedIdPk)
              if (pinnedIdPk.isNullOrEmpty()) onPin(established.idPk)
              session = established.session
              val resp = openResponse
              if (resp != null) downstream.onOpen(this@PinkieE2ESocket, resp)
            } catch (err: PinkieE2EException) {
              fail(webSocket, err, openResponse)
            }
          }

          override fun onMessage(
            webSocket: WebSocket,
            bytes: ByteString,
          ) {
            if (failed) return
            val active = session ?: return
            try {
              val frame = active.open(bytes.toByteArray())
              if (frame.isBinary) {
                downstream.onMessage(this@PinkieE2ESocket, frame.data.toByteString())
              } else {
                downstream.onMessage(this@PinkieE2ESocket, frame.data.toString(Charsets.UTF_8))
              }
            } catch (err: PinkieE2EException) {
              fail(webSocket, err, null)
            }
          }

          override fun onClosing(
            webSocket: WebSocket,
            code: Int,
            reason: String,
          ) {
            if (!failed) downstream.onClosing(this@PinkieE2ESocket, code, reason)
          }

          override fun onClosed(
            webSocket: WebSocket,
            code: Int,
            reason: String,
          ) {
            if (!failed) downstream.onClosed(this@PinkieE2ESocket, code, reason)
          }

          override fun onFailure(
            webSocket: WebSocket,
            t: Throwable,
            response: Response?,
          ) {
            if (!failed) downstream.onFailure(this@PinkieE2ESocket, t, response)
          }
        },
      )
  }

  private fun fail(
    webSocket: WebSocket,
    error: Throwable,
    response: Response?,
  ) {
    failed = true
    webSocket.close(4009, "e2e failed")
    downstream.onFailure(this, error, response)
  }

  override fun request(): Request = raw?.request() ?: originalRequest

  override fun queueSize(): Long = raw?.queueSize() ?: 0L

  override fun send(text: String): Boolean =
    synchronized(sendLock) {
      val active = session ?: return false
      val ws = raw ?: return false
      ws.send(active.sealText(text).toByteString())
    }

  override fun send(bytes: ByteString): Boolean =
    synchronized(sendLock) {
      val active = session ?: return false
      val ws = raw ?: return false
      ws.send(active.sealBinary(bytes.toByteArray()).toByteString())
    }

  override fun close(
    code: Int,
    reason: String?,
  ): Boolean = raw?.close(code, reason) ?: false

  override fun cancel() {
    raw?.cancel()
  }
}

private fun makeIv(
  dir: Byte,
  seq: Long,
): ByteArray =
  ByteArray(12).apply {
    this[0] = dir
    ByteBuffer.wrap(this, 4, 8).putLong(seq)
  }

private fun decodeB64u(
  text: String?,
  minLen: Int,
  maxLen: Int,
): ByteArray {
  if (text.isNullOrEmpty() || !text.all { it in 'A'..'Z' || it in 'a'..'z' || it in '0'..'9' || it == '-' || it == '_' }) {
    throw PinkieE2EException("malformed base64url")
  }
  val bytes = runCatching { b64uDec.decode(text) }.getOrElse { throw PinkieE2EException("malformed base64url") }
  if (bytes.size !in minLen..maxLen) throw PinkieE2EException("unexpected key length")
  return bytes
}

private fun concat(vararg parts: ByteArray): ByteArray {
  val total = parts.sumOf { it.size }
  val out = ByteArray(total)
  var pos = 0
  for (part in parts) {
    System.arraycopy(part, 0, out, pos, part.size)
    pos += part.size
  }
  return out
}

private fun hkdfSha256(
  ikm: ByteArray,
  salt: ByteArray,
  info: ByteArray,
): ByteArray {
  val hkdf = HKDFBytesGenerator(SHA256Digest())
  hkdf.init(HKDFParameters(ikm, salt, info))
  val out = ByteArray(32)
  hkdf.generateBytes(out, 0, out.size)
  return out
}
