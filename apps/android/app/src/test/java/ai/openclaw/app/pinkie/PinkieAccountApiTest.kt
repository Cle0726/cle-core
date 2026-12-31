package ai.openclaw.app.pinkie

import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.bouncycastle.crypto.agreement.X25519Agreement
import org.bouncycastle.crypto.digests.SHA256Digest
import org.bouncycastle.crypto.generators.HKDFBytesGenerator
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.bouncycastle.crypto.params.HKDFParameters
import org.bouncycastle.crypto.params.X25519PrivateKeyParameters
import org.bouncycastle.crypto.params.X25519PublicKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.security.SecureRandom
import java.util.Base64

class PinkieAccountApiTest {
  private val server = MockWebServer()
  private val replies = mutableMapOf<String, MockResponse>()
  private var customHandler: ((RecordedRequest) -> MockResponse)? = null
  private val seen = mutableListOf<RecordedRequest>()
  private val session = PinkieSession(username = "studio01", deviceId = "00112233445566aa", linkToken = "link", modelKey = "sk-phone")

  @Before
  fun start() {
    customHandler = null
    server.dispatcher =
      object : Dispatcher() {
        override fun dispatch(request: RecordedRequest): MockResponse {
          synchronized(seen) { seen += request }
          customHandler?.let { return it(request) }
          return replies["${request.method} ${request.route}"] ?: MockResponse().setResponseCode(404).setBody("{}")
        }
      }
    server.start()
  }

  @After
  fun stop() = server.shutdown()

  private val RecordedRequest.route: String
    get() = requestUrl?.encodedPath.orEmpty()

  private fun api() = PinkieAccountApi(server.url("/").toString(), retryDelayMs = 10L)

  private fun reply(
    route: String,
    body: String,
    code: Int = 200,
  ) {
    replies[route] = MockResponse().setResponseCode(code).setBody(body)
  }

  private suspend fun problem(block: suspend () -> Unit): PinkieException {
    try {
      block()
    } catch (err: PinkieException) {
      return err
    }
    fail("expected a PinkieException")
    error("unreachable")
  }

  @Test
  fun signInKeepsOnlyThisPhonesCredentialsAndDropsTheAccountSession() =
    runTest {
      reply("POST /api/user/login", """{"success":true,"data":{"access_token":"account-token","user":{"id":7,"username":"studio01"}}}""")
      reply("POST /pinkie/v1/devices", """{"device":{"id":"00112233445566aa","name":"Pixel","platform":"android","created_at":1},"key":"sk-phone","link_token":"link"}""")
      assertEquals(session, api().signIn(" studio01 ", "secret", "Pixel", "1"))
      assertEquals(listOf("/api/user/login", "/pinkie/v1/devices", "/api/user/auth/logout"), seen.map { it.route })
      assertEquals("Bearer account-token", seen[1].getHeader("Authorization"))
      assertFalse(session.toString().contains("account-token"))
    }

  @Test
  fun signInExplainsWhatWentWrong() =
    runTest {
      reply("POST /api/user/login", """{"success":false,"message":"raw server text"}""")
      assertEquals("账号或密码不对，或者账号已停用。", problem { api().signIn("a", "b", "Pixel", "1") }.message)
      reply("POST /api/user/login", "<html>", code = 502)
      assertEquals("官方服务暂时不可用，请稍后再试。", problem { api().signIn("a", "b", "Pixel", "1") }.message)
      assertEquals("请填写账号和密码。", problem { api().signIn("", "b", "Pixel", "1") }.message)
    }

  @Test
  fun aFullDeviceListStillEndsTheAccountSession() =
    runTest {
      reply("POST /api/user/login", """{"success":true,"data":{"access_token":"account-token","user":{"id":7}}}""")
      reply("POST /pinkie/v1/devices", """{"error":{"code":"TOO_MANY_DEVICES","message":"最多登记 20 台设备"}}""", code = 409)
      assertEquals("最多登记 20 台设备", problem { api().signIn("a", "b", "Pixel", "1") }.message)
      assertEquals("/api/user/auth/logout", seen.last().route)
    }

  @Test
  fun signingUpAsksForACodeThenMakesTheAccount() =
    runTest {
      reply("GET /pinkie/v1/signup", """{"open":true}""")
      reply("POST /pinkie/v1/signup/code", """{"ok":true,"wait":60}""")
      reply("POST /pinkie/v1/signup", """{"error":{"code":"EMAIL_TAKEN","message":"这个邮箱已经注册过了。"}}""", code = 409)
      assertEquals(true, api().signupOpen())
      assertEquals(60, api().signupCode(" a@b.cn ", "AB-12"))
      assertEquals("""{"email":"a@b.cn","invite":"AB-12"}""", seen.last().body.readUtf8())
      assertEquals("EMAIL_TAKEN", problem { api().signup("a@b.cn", "a1B2c3", "password1", "", "AB-12") }.code)
    }

  @Test
  fun signupDistinguishesClosedFromUnknownAndCanRecover() =
    runTest {
      val route = "GET /pinkie/v1/signup"
      val accounts = api()
      reply(route, """{"open":true}""", code = 503)
      assertEquals(null, accounts.signupOpen())
      reply(route, """{}""")
      assertEquals(null, accounts.signupOpen())
      reply(route, """{"open":"true"}""")
      assertEquals(null, accounts.signupOpen())
      reply(route, """{"open":false}""")
      assertEquals(false, accounts.signupOpen())
      reply(route, """{"open":true}""")
      assertEquals(true, accounts.signupOpen())
    }

  @Test
  fun onlyComputersAreListed() =
    runTest {
      reply(
        "GET /pinkie/v1/devices",
        """{"self":"b","devices":[{"id":"a","name":"PC","platform":"windows","online":true,"created_at":1},{"id":"b","name":"Pixel","platform":"android","created_at":2}]}""",
      )
      assertEquals(listOf("PC"), api().computers(session).map { it.name })
      assertEquals("link", seen.single().getHeader("X-Pinkie-Link"))
    }

  @Test
  fun aRemovedPhoneIsReportedAsSignedOut() =
    runTest {
      reply("GET /pinkie/v1/events", """{"error":{"code":"UNAUTHORIZED","message":"这台设备已下线，请重新登录。"}}""", code = 401)
      assertTrue(problem { api().events(session, 3) }.signedOut)
      assertEquals("3", seen.single().requestUrl?.queryParameter("after"))
    }

  @Test
  fun membershipIsReadAndACodeOpensATier() =
    runTest {
      val free = """{"plan":"free","name":"免费","used_percent":37,"resets_at":1804000000000,"expires_at":null,"for_sale":false,"plans":[{"id":"free","name":"免费","times":1,"models":["Hy4 Flash"]}]}"""
      reply("GET /pinkie/v1/membership", free)
      val member = api().membership(session)
      assertEquals(listOf("免费", "37", "null"), listOf(member.name, "${member.usedPercent}", "${member.expiresAt}"))
      assertEquals(listOf("Hy4 Flash"), member.plans.single().models)
      assertTrue(member.gifts.isEmpty())
      assertTrue(member.payment.isEmpty())
      reply("POST /pinkie/v1/membership/redeem", """{"plan":"pro","name":"Pro","used_percent":0,"resets_at":null,"expires_at":1806000000000,"plans":[]}""")
      assertEquals("Pro", api().redeem(session, "PINKIE-ABCD").name)
      assertEquals("link", seen.last().getHeader("X-Pinkie-Link"))
      assertEquals("""{"code":"PINKIE-ABCD"}""", seen.last().body.readUtf8())
      reply("POST /pinkie/v1/membership/redeem", """{"error":{"code":"BAD_CODE","message":"兑换码不对，请检查后再试。"}}""", code = 404)
      assertEquals("兑换码不对，请检查后再试。", problem { api().redeem(session, "no") }.message)
    }

  @Test
  fun membershipSummaryDefersSupportAndOmitsCredentialsFromImageRequest() =
    runTest {
      val accounts = api()
      reply("GET /pinkie/v1/membership", """{"plan":"free","name":"免费","support_available":true}""")
      val member = accounts.membership(session)
      assertTrue(member.supportAvailable)
      assertTrue(member.payment.isEmpty())
      assertEquals("1", seen.single().getHeader("X-Pinkie-Summary"))
      val route = "GET /pinkie/v1/support"
      reply(route, """{"enabled":true,"methods":[{"name":"test","qr":"data:image/png;base64,QUJDRA=="},{"name":"bad","qr":"file:///bad"}]}""")
      assertEquals(listOf("test"), accounts.support().map { it.name })
      assertEquals(null, seen.last().getHeader("X-Pinkie-Link"))
      reply(route, """{"enabled":false}""")
      assertTrue(accounts.support().isEmpty())
    }

  @Test
  fun paymentKeepsOnlyFourNamedRasterCodes() =
    runTest {
      val route = "GET /pinkie/v1/membership"
      val png = "data:image/png;base64,QUJDRA=="
      val jpeg = "data:image/jpeg;base64,YWJj"
      val webp = "data:image/webp;base64,YWJj"
      val methods =
        """
        [null,42,{"name":"无图"},{"name":" ","qr":"$png"},{"name":1,"qr":"$png"},
         {"name":"外链","qr":"https://example.org/a.png"},{"name":"脚本","qr":"javascript:alert(1)"},
         {"name":"矢量","qr":"data:image/svg+xml;base64,YWJj"},{"name":"坏图","qr":"data:image/png;base64,?!"},
         {"name":" 微信 ","qr":"$png","account":"private","note":"secret"},{"name":"支付宝","qr":"$jpeg"},
         {"name":"其他","qr":"$webp"},{"name":"第四","qr":"$png"},{"name":"第五","qr":"$png"}]
        """.trimIndent()
      reply(route, """{"plan":"free","name":"免费","payment":$methods}""")
      val payment = api().membership(session).payment
      assertEquals(listOf("微信", "支付宝", "其他", "第四"), payment.map { it.name })
      assertEquals(listOf(png, jpeg, webp, png), payment.map { it.qr })
      reply(route, """{"plan":"free","name":"免费","payment":null}""")
      assertTrue(api().membership(session).payment.isEmpty())
    }

  @Test
  fun giftDeliveryAcknowledgementAndVerifiedUse() =
    runTest {
      val base = "POST /pinkie/v1/membership/gifts/g-1"
      val gift = """{"id":"g-1","created_at":1,"message":"第一行\n第二行","title":"新年","sender":"碧琪","seen_at":null,"dismissed_at":null,"pending":false}"""
      reply("GET /pinkie/v1/membership", """{"plan":"free","name":"免费","used_percent":85,"gifts":[$gift]}""")
      val card = api().membership(session).gifts.single()
      assertTrue(card.unread)
      assertFalse(card.copy(seenAt = 1).unread)
      assertFalse(card.copy(dismissedAt = 1).unread)
      assertEquals("第一行\n第二行", card.message)
      reply("$base/ack", """{"id":"g-1","seen_at":2,"first":true}""")
      assertTrue(api().ackGift(session, card.id).first)
      assertEquals("""{"action":"seen"}""", seen.last().body.readUtf8())
      reply("$base/ack", """{"id":"g-1","seen_at":2,"dismissed_at":3,"first":false}""")
      assertEquals(3L, api().ackGift(session, card.id, dismiss = true).dismissedAt)
      assertEquals("""{"action":"dismiss"}""", seen.last().body.readUtf8())
      reply("$base/use", """{"error":{"code":"NOT_FOUND"}}""", code = 404)
      assertTrue(problem { api().useGift(session, card.id) }.message.orEmpty().contains("不支持"))
      reply("$base/use", """{"error":{"code":"ALREADY_FULL","message":"卡未消耗"}}""", code = 409)
      assertEquals("ALREADY_FULL", problem { api().useGift(session, card.id) }.code)
      val reset = """{"plan":"free","name":"免费","used_percent":0,"gift_id":"g-1","reset_applied":true,"redeemed_kind":"weekly_reset","gifts":[]}"""
      reply("$base/use", reset.replace("g-1", "other"))
      assertTrue(problem { api().useGift(session, card.id) }.message.orEmpty().contains("核实"))
      reply("$base/use", reset)
      assertTrue(api().useGift(session, card.id).gifts.isEmpty())
      assertTrue(seen.all { it.getHeader("X-Pinkie-Link") == "link" })
    }

  @Test
  fun resetPreviewIsReadOnlyAndOnlyMissingRouteFallsBack() =
    runTest {
      val route = "POST /pinkie/v1/membership/code/preview"
      reply(route, """{"kind":"weekly_reset","plan_name":"免费","used_percent":37,"already_full":false}""")
      val preview = api().previewCode(session, "ABC")
      assertEquals(PinkieCodePreview("weekly_reset", "免费", 37, false), preview)
      assertEquals("link", seen.single().getHeader("X-Pinkie-Link"))
      assertEquals("""{"code":"ABC"}""", seen.single().body.readUtf8())
      reply(route, """{"error":{"code":"NOT_FOUND"}}""", code = 404)
      assertEquals(null, api().previewCode(session, "old"))
      reply(route, """{"error":{"code":"BAD_CODE","message":"兑换码不对"}}""", code = 404)
      assertEquals("BAD_CODE", problem { api().previewCode(session, "no") }.code)
      reply("POST /pinkie/v1/membership/redeem", """{"plan":"free","name":"免费","used_percent":0,"reset_applied":true}""")
      assertTrue(api().redeem(session, "ABC").resetApplied)
    }

  @Test
  fun joiningOnlyNeedsTheSignedInPhone() =
    runTest {
      val random = SecureRandom()
      val b64 = Base64.getUrlEncoder().withoutPadding()
      val idPriv = Ed25519PrivateKeyParameters(random)
      val idPkB64 = b64.encodeToString(idPriv.generatePublicKey().encoded)
      val heard = mutableListOf<String>()
      var pinned: String? = null
      replies["GET /"] =
        MockResponse().withWebSocketUpgrade(
          object : WebSocketListener() {
            private var hostSession: PinkieE2ESession? = null

            override fun onOpen(
              webSocket: WebSocket,
              response: Response,
            ) {
              webSocket.send("""{"type":"event","event":"connect.challenge"}""")
            }

            override fun onMessage(
              webSocket: WebSocket,
              text: String,
            ) {
              val hello = Json.parseToJsonElement(text) as JsonObject
              assertEquals("pinkie.e2e.hello", hello.text("type"))
              val peerPk = Base64.getUrlDecoder().decode(requireNotNull(hello.text("pk")))
              val peerNonce = Base64.getUrlDecoder().decode(requireNotNull(hello.text("nonce")))
              val hostPriv = X25519PrivateKeyParameters(random)
              val hostPk = hostPriv.generatePublicKey().encoded
              val hostNonce = ByteArray(16).also(random::nextBytes)
              val agreement = X25519Agreement().apply { init(hostPriv) }
              val shared = ByteArray(agreement.agreementSize).also { agreement.calculateAgreement(X25519PublicKeyParameters(peerPk, 0), it, 0) }
              val transcript = "pinkie-e2e-v1\u0000".toByteArray() + peerPk + peerNonce + hostPk + hostNonce
              val sig =
                Ed25519Signer()
                  .apply {
                    init(true, idPriv)
                    update(transcript, 0, transcript.size)
                  }.generateSignature()
              val salt = peerNonce + hostNonce
              val p2c = ByteArray(32)
              HKDFBytesGenerator(SHA256Digest())
                .apply { init(HKDFParameters(shared, salt, "pinkie-e2e-v1/p2c".toByteArray())) }
                .generateBytes(p2c, 0, 32)
              val c2p = ByteArray(32)
              HKDFBytesGenerator(SHA256Digest())
                .apply { init(HKDFParameters(shared, salt, "pinkie-e2e-v1/c2p".toByteArray())) }
                .generateBytes(c2p, 0, 32)
              hostSession = PinkieE2ESession(sendKey = c2p, recvKey = p2c, sendDir = 2, recvDir = 1)
              webSocket.send(
                buildJsonObject {
                  put("type", "pinkie.e2e.ack")
                  put("v", 1)
                  put("pk", b64.encodeToString(hostPk))
                  put("nonce", b64.encodeToString(hostNonce))
                  put("idPk", idPkB64)
                  put("sig", b64.encodeToString(sig))
                }.toString(),
              )
            }

            override fun onMessage(
              webSocket: WebSocket,
              bytes: ByteString,
            ) {
              val active = requireNotNull(hostSession)
              val opened = active.open(bytes.toByteArray())
              heard += opened.data.toString(Charsets.UTF_8)
              webSocket.send(active.sealText("""{"type":"pinkie.join","bootstrapToken":"once"}""").toByteString())
              webSocket.close(1000, null)
            }
          },
        )
      assertEquals("once", api().join(session, "00112233445566bb", onPin = { pinned = it }))
      assertEquals(idPkB64, pinned)
      assertEquals(listOf("""{"type":"pinkie.join"}"""), heard)
      assertEquals("link", seen.last().getHeader("X-Pinkie-Link"))
      assertEquals("00112233445566bb", seen.last().getHeader("X-Pinkie-Host"))
    }

  @Test
  fun aComputerThatIsNotThereIsReportedInPlainWords() =
    runTest {
      reply("GET /", "{}", code = 404)
      assertTrue(problem { api().join(session, "00112233445566bb") }.message.orEmpty().contains("没有连上电脑"))
    }

  @Test
  fun asksTheModelWithThisPhonesKey() =
    runTest {
      val pieces = listOf("你", "好").joinToString("") { "data: {\"choices\":[{\"delta\":{\"content\":\"$it\"}}]}\n\n" }
      reply("POST /v1/chat/completions", pieces + "data: [DONE]\n\n")
      assertEquals("你好", api().ask(session, "s", "u"))
      assertEquals("Bearer sk-phone", seen.last().getHeader("Authorization"))
      reply("POST /v1/chat/completions", "{}", code = 402)
      problem { api().ask(session, "s", "u") }
    }

  @Test
  fun chatStreamReconnectsOnPrimaryDropAndDegradesThroughLightweightChain() =
    runTest {
      val models = mutableListOf<String>()
      var hy4Attempts = 0
      customHandler = { req ->
        val parsed = Json.parseToJsonElement(req.body.clone().readUtf8()) as JsonObject
        val model = parsed.text("model").orEmpty()
        synchronized(models) { models += model }
        when (model) {
          "hy4-flash" -> {
            hy4Attempts++
            if (hy4Attempts == 1) {
              MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)
            } else {
              MockResponse().setResponseCode(503).setBody("""{"error":{"message":"upstream busy"}}""")
            }
          }
          "deepseek-v4-flash" -> {
            // Role-only empty SSE stream should seamlessly degrade to the next lightweight model.
            MockResponse()
              .setResponseCode(200)
              .setBody("data: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\n\ndata: [DONE]\n\n")
          }
          "qwen3.7-flash" -> {
            // Thinking reasoning_content stays enabled on server; client streams visible content cleanly.
            MockResponse()
              .setResponseCode(200)
              .setBody(
                "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"思考过程\"}}]}\n\n" +
                  "data: {\"choices\":[{\"delta\":{\"content\":\"降级\"}}]}\n\n" +
                  "data: {\"choices\":[{\"delta\":{\"content\":\"成功\"}}]}\n\n" +
                  "data: [DONE]\n\n",
              )
          }
          else -> MockResponse().setResponseCode(502).setBody("{}")
        }
      }
      val deltas = mutableListOf<String>()
      val replyText =
        api().chatStream(session, listOf(DirectChatTurn(role = "user", content = "你好"))) { delta ->
          deltas += delta
        }
      assertEquals("降级成功", replyText)
      assertEquals(listOf("降级", "成功"), deltas)
      assertEquals(listOf("hy4-flash", "hy4-flash", "deepseek-v4-flash", "qwen3.7-flash"), models)
    }

  @Test
  fun chatStreamFailsFastOnUnauthorizedAndUserQuotaExhausted() =
    runTest {
      val models = mutableListOf<String>()
      customHandler = { req ->
        val parsed = Json.parseToJsonElement(req.body.clone().readUtf8()) as JsonObject
        synchronized(models) { models += parsed.text("model").orEmpty() }
        MockResponse().setResponseCode(401).setBody("""{"error":{"message":"Invalid token"}}""")
      }
      val unauth = problem { api().chatStream(session, listOf(DirectChatTurn("user", "hi"))) {} }
      assertTrue(unauth.signedOut)
      assertEquals(listOf("hy4-flash"), models)

      models.clear()
      customHandler = { req ->
        val parsed = Json.parseToJsonElement(req.body.clone().readUtf8()) as JsonObject
        synchronized(models) { models += parsed.text("model").orEmpty() }
        MockResponse()
          .setResponseCode(429)
          .setBody("""{"error":{"code":"insufficient_user_quota","message":"本周额度已用完"}}""")
      }
      val quota = problem { api().chatStream(session, listOf(DirectChatTurn("user", "hi"))) {} }
      assertEquals("insufficient_user_quota", quota.code)
      assertEquals(listOf("hy4-flash"), models)
    }

  @Test
  fun chatStreamKeepsPartialReplyAndLightweightChainExcludesFlagships() =
    runTest {
      val heavy = Regex("claude|opus|sonnet|gpt-6|gpt-5\\.|qwen4-max|deepseek-v4-pro|gemini-4-|dot-|cue-|muse-|hark-", RegexOption.IGNORE_CASE)
      assertTrue(PinkieAccountApi.PHONE_LIGHT_MODELS.size >= 10)
      assertEquals("hy4-flash", PinkieAccountApi.PHONE_LIGHT_MODELS.first())
      assertTrue(PinkieAccountApi.PHONE_LIGHT_MODELS.none { heavy.containsMatchIn(it) })

      var calls = 0
      val firstEvent = "data: {\"choices\":[{\"delta\":{\"content\":\"前半段\"}}]}\n\n"
      val tailEvent = "data: {\"choices\":[{\"delta\":{\"content\":\"${"x".repeat(200)}\"}}]}\n\n"
      customHandler = {
        calls++
        MockResponse()
          .setResponseCode(200)
          .setBody(firstEvent + tailEvent)
          .setSocketPolicy(SocketPolicy.DISCONNECT_DURING_RESPONSE_BODY)
      }
      val partial = api().chatStream(session, listOf(DirectChatTurn("user", "hi"))) {}
      assertEquals("前半段", partial)
      assertEquals(1, calls)
    }

  @Test
  fun safeGetCallRetriesOnceOnTransientSocketDrop() =
    runTest {
      var hits = 0
      customHandler = {
        hits++
        if (hits == 1) {
          MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)
        } else {
          MockResponse().setResponseCode(200).setBody("""{"devices":[{"id":"pc","name":"PC","platform":"windows","online":true}]}""")
        }
      }
      assertEquals(listOf("PC"), api().computers(session).map { it.name })
      assertEquals(2, hits)
    }
}
