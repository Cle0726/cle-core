package ai.openclaw.app.pinkie

import kotlinx.coroutines.test.runTest
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class PinkieAccountApiTest {
  private val server = MockWebServer()
  private val replies = mutableMapOf<String, MockResponse>()
  private val seen = mutableListOf<RecordedRequest>()
  private val session = PinkieSession(username = "studio01", deviceId = "00112233445566aa", linkToken = "link", modelKey = "sk-phone")

  @Before
  fun start() {
    server.dispatcher =
      object : Dispatcher() {
        override fun dispatch(request: RecordedRequest): MockResponse {
          synchronized(seen) { seen += request }
          return replies["${request.method} ${request.route}"] ?: MockResponse().setResponseCode(404).setBody("{}")
        }
      }
    server.start()
  }

  @After
  fun stop() = server.shutdown()

  private val RecordedRequest.route: String
    get() = requestUrl?.encodedPath.orEmpty()

  private fun api() = PinkieAccountApi(server.url("/").toString())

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
  fun creditsUseTheSameUnitAsTheComputer() =
    runTest {
      reply("GET /api/usage/token/", """{"data":{"user_quota":{"total_available":4999999}}}""")
      assertEquals(999L, api().points(session))
    }

  @Test
  fun joiningOnlyNeedsTheSignedInPhone() =
    runTest {
      val heard = mutableListOf<String>()
      replies["GET /"] =
        MockResponse().withWebSocketUpgrade(
          object : WebSocketListener() {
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
              heard += text
              webSocket.send("""{"type":"pinkie.join","bootstrapToken":"once"}""")
              webSocket.close(1000, null)
            }
          },
        )
      assertEquals("once", api().join(session, "00112233445566bb"))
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
}
