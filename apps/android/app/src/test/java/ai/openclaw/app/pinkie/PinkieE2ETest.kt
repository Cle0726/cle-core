package ai.openclaw.app.pinkie

import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.bouncycastle.crypto.params.X25519PrivateKeyParameters
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

class PinkieE2ETest {
  // Deterministic vectors generated directly by super-pinkie services/mode-architecture/phone-e2e-crypto.mjs.
  private val peerSk = hex("0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20")
  private val peerNonce = Base64.getUrlDecoder().decode("oKGio6SlpqeoqaqrrK2urw")
  private val expectedPeerPk = "B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9_AsrhtHHw"
  private val hostPk = "WGmv9FBUlzLLqu1eXfmzCm2jHLDldCutWtShp2jxpns"
  private val hostNonce = "sLGys7S1tre4ubq7vL2-vw"
  private val idPk = "rcFAEfgtHFbZVqpPnXPYhYNhpgYEhSXg0Ixjjcdd2Mc"
  private val sig = "qE1ptMB7i-Op_8q1ZeAg-Xz3lzMgAzv1rC0cXrq-R5Avwh4L3BZeVsmzqgI093DuIM6k2HX4sghBqk3-Jk1mCA"
  private val expectedP2cFrame0 = hex("e20100000000000000000022eb0b943f826fcca09a6d86802d002d6c47ce0ba5aa50f9f8bfa273")
  private val nodeC2pFrame0 = hex("e201010000000000000000dee01e02dafa5ba7b5a5e3ca729aac1abc66085f")

  private fun ack(
    overrideIdPk: String = idPk,
    overrideSig: String = sig,
  ): String =
    buildJsonObject {
      put("type", "pinkie.e2e.ack")
      put("v", 1)
      put("pk", hostPk)
      put("nonce", hostNonce)
      put("idPk", overrideIdPk)
      put("sig", overrideSig)
    }.toString()

  @Test
  fun matchesNodeCryptoVectorsBitForBit() {
    val handshake = PinkieE2EHandshake(X25519PrivateKeyParameters(peerSk, 0), peerNonce)
    assertTrue(handshake.helloJson().contains(expectedPeerPk))

    val established = handshake.finish(ack(), pinnedIdPk = idPk)
    assertEquals(idPk, established.idPk)

    val sealed = established.session.sealText("你好碧琪")
    assertArrayEquals(expectedP2cFrame0, sealed)

    val opened = established.session.open(nodeC2pFrame0)
    assertTrue(opened.isBinary)
    assertArrayEquals(hex("deadbeef"), opened.data)
  }

  @Test
  fun rejectsReplayTamperingAndIdentityMismatch() {
    val handshake = PinkieE2EHandshake(X25519PrivateKeyParameters(peerSk, 0), peerNonce)
    val mismatch =
      assertThrows(PinkieE2EException::class.java) {
        handshake.finish(ack(), pinnedIdPk = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")
      }
    assertTrue(mismatch.identityMismatch)

    // The last base64 character has unused bits, so change the first one.
    val badSig = "A" + sig.drop(1)
    val forged =
      assertThrows(PinkieE2EException::class.java) {
        handshake.finish(ack(overrideSig = badSig), pinnedIdPk = idPk)
      }
    assertFalse(forged.identityMismatch)

    val session = handshake.finish(ack(), pinnedIdPk = idPk).session
    assertEquals(4, session.open(nodeC2pFrame0).data.size)

    // Replaying seq=0 after consuming seq=0 must fail.
    assertThrows(PinkieE2EException::class.java) { session.open(nodeC2pFrame0) }

    // Header/AAD and tag tampering must fail.
    val session2 = PinkieE2EHandshake(X25519PrivateKeyParameters(peerSk, 0), peerNonce).finish(ack()).session
    val badTag = nodeC2pFrame0.copyOf().also { it[it.lastIndex] = (it[it.lastIndex].toInt() xor 0xff).toByte() }
    assertThrows(PinkieE2EException::class.java) { session2.open(badTag) }

    val badFlag = nodeC2pFrame0.copyOf().also { it[2] = 0 }
    assertThrows(PinkieE2EException::class.java) { session2.open(badFlag) }
  }

  private fun hex(value: String): ByteArray = ByteArray(value.length / 2) { index -> value.substring(index * 2, index * 2 + 2).toInt(16).toByte() }
}
