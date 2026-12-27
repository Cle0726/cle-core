package ai.openclaw.app.pinkie

import ai.openclaw.app.gateway.GatewayRequestOutcomeUnknown
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class PhoneTaskUsageTest {
  @get:Rule
  val cache = TemporaryFolder()

  private val json = Json { ignoreUnknownKeys = true }

  @Test
  fun taskUsageOnDeskIsOptionalAndNeverInferredFromTurnCounters() {
    val payload =
      """{"tasks":[{"id":"c","stage":"完成","state":"done","since":1,"steps":0,"failed":0,"taskUsage":{"complete":true,"totalTokens":32500}},{"id":"p","stage":"完成","state":"done","since":1,"steps":1,"failed":0}],"files":[]}"""
    val shelf = json.decodeFromString(PocketShelf.serializer(), payload)
    val tasks = shelf.tasks
    val usage = requireNotNull(tasks.first().taskUsage)
    assertEquals("32500 tokens", usage.caption())
    assertNull(tasks.last().taskUsage)
  }

  @Test
  fun deskSupportsSeparateRevisionsAndOversizedFilesWithoutLosingTheList() =
    runTest {
      val client =
        PocketWorkClient { _, params, _ ->
          check(params.contains("\"deliveryVersions\":true"))
          """{"tasks":[{"id":"r","stage":"已交付","restored":true,"state":"done","since":1,"at":1,"steps":0,"failed":0}],"files":[{"id":"a","title":"ppt.pptx","kind":"doc","run":"r","sha":"x","at":2,"v":2,"size":3072000000,"ready":false},{"id":"a","title":"ppt.pptx","kind":"doc","run":"q","sha":"y","at":1,"v":1,"size":38,"ready":true}]}"""
        }
      val shelf = client.list("session")
      val files = shelf.files
      val turn = shelf.tasks.single()
      assertEquals(true, turn.restored)
      assertEquals(listOf("a:2", "a:1"), files.map { it.versionKey })
      assertEquals("超过 20 MiB · 请在电脑查看或拆分", files.first().unavailable)
    }

  @Test
  fun interruptedReadResumesAtTheSameVersionAndOffsetButARefusalStops() =
    runTest {
      val file = PocketFile("a", "a.txt", "doc", "r", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", 4, 3, true)
      val requests = mutableListOf<String>()
      val reader =
        PocketWorkClient { _, params, _ ->
          requests.add(params)
          when (requests.size) {
            1 -> """{"offset":0,"data":"YQ=="}"""
            2 -> throw GatewayRequestOutcomeUnknown("lost reply")
            else -> """{"offset":1,"data":"YmM="}"""
          }
        }
      val result = reader.fetch(file, "original", cache.root) {}
      assertEquals("abc", result.readText())
      assertEquals(3, requests.size)
      assertEquals(requests[1], requests[2])
      var refusals = 0
      val denied =
        PocketWorkClient { _, _, _ ->
          refusals++
          throw PinkieException("已撤销")
        }
      val failure = runCatching { denied.fetch(file, "original", cache.root) {} }.exceptionOrNull()
      assertEquals("已撤销", failure?.message)
      assertEquals(1, refusals)
    }

  @Test
  fun taskIncludesDelegatedWorkButDoesNotAddTheLastTurnTwice() {
    val usage =
      json.decodeFromString(
        PhoneUsage.serializer(),
        """{"calls":1,"totalTokens":1100,"taskUsage":{"id":"job","complete":true,"totalTokens":32500,"parts":[{"phase":"phone","totalTokens":4200},{"phase":"project","totalTokens":24000},{"phase":"retry","totalTokens":3200},{"phase":"summary","totalTokens":1100}]},"today":{"complete":false,"missing":1,"knownTokens":32500},"last7Days":{"missing":1}}""",
      )
    assertEquals(1100L, usage.totalTokens)
    val task = requireNotNull(usage.taskUsage)
    assertEquals("32500 tokens", task.caption())
    assertEquals("电脑执行 · 24000 tokens", task.parts[1].caption())
    assertEquals("重试 · 3200 tokens", task.parts[2].caption())
    assertEquals("已记录 32500 tokens（部分统计）", usage.today?.caption())
    assertEquals("用量待补齐", usage.last7Days?.caption())
  }

  @Test
  fun onlyAnExplicitLivePhoneRouteMaySelectLiteChats() =
    runTest {
      val old = "agent:main:pinkie-phone"
      val lite = "agent:phone:pinkie-phone"
      val valid = """{"routing":"pinkie-phone","liteSession":"$lite"}"""
      var reply = """{"routing":"pinkie-phone"}"""
      val memory = PinkieMemory { _, _, _ -> reply }
      memory.checkRouting()
      assertEquals(MemoryLoadState.READY, memory.routing.value)
      assertEquals(old, memory.newPhoneMain(old))
      reply = valid.replace(lite, "agent:project:main")
      memory.checkRouting()
      assertEquals(old, memory.newPhoneMain(old))
      reply = valid
      memory.checkRouting()
      assertEquals(lite, memory.newPhoneMain(old))
      memory.invalidate()
      assertEquals(old, memory.newPhoneMain(old))
      val started = CompletableDeferred<Unit>()
      val late = CompletableDeferred<String>()
      val other =
        PinkieMemory { _, _, _ ->
          started.complete(Unit)
          late.await()
        }
      val check = launch { other.checkRouting() }
      started.await()
      other.invalidate()
      late.complete(valid)
      check.join()
      assertEquals(old, other.newPhoneMain(old))
    }

  @Test
  fun oldProfilesAndUnreportedUsageAreNotZero() {
    assertNull(json.decodeFromString(PhoneUsage.serializer(), """{"calls":1}""").taskUsage)
    assertEquals("暂无记录", TaskUsage(missing = 0).caption())
    assertEquals("0 tokens", TaskUsage(complete = true, totalTokens = 0).caption())
    assertEquals("用量待补齐", TaskUsage(complete = false, totalTokens = 42).caption())
  }
}
