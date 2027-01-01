package ai.openclaw.app.pinkie

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PinkieMemoryTest {
  @Test
  fun cancelledRoutingCanRetryButAnOldCancellationCannotDisableTheNewHost() =
    runTest {
      var blocked = true
      val memory =
        PinkieMemory { _, _, _ ->
          if (blocked) CompletableDeferred<Unit>().await()
          """{"routing":"pinkie-phone"}"""
        }
      val first = launch(start = CoroutineStart.UNDISPATCHED) { memory.checkRouting() }
      first.cancel()
      first.join()
      assertTrue(first.isCancelled)
      assertEquals(MemoryLoadState.FAILED, memory.routing.value)
      val stale = launch(start = CoroutineStart.UNDISPATCHED) { memory.checkRouting() }
      blocked = false
      memory.checkRouting()
      stale.cancel()
      stale.join()
      assertEquals(MemoryLoadState.READY, memory.routing.value)
    }

  @Test
  fun desktopProfileUsesRevisionAndClearsOnSwitch() =
    runTest {
      val memory =
        PinkieMemory { method, params, _ ->
          if (method == "pinkie.official.profile") {
            """{"displayName":"A","avatar":"","style":"auto","revision":"a","latestUsage":{"calls":3,"inputTokens":1024,"outputTokens":70,"cachedTokens":128,"totalTokens":1094,"tokenSource":"attempt","recent":{"turns":2,"calls":5}}}"""
          } else {
            assertEquals("pinkie.official.profile.save", method)
            assertTrue(!params.contains("latestUsage"))
            assertTrue(params.contains(""""revision":"a""""))
            """{"displayName":"B","avatar":"","style":"steps","revision":"b"}"""
          }
        }
      memory.syncProfile()
      val old = requireNotNull(memory.profile.value)
      val usage = requireNotNull(old.latestUsage)
      assertEquals(1094L, usage.totalTokens)
      assertEquals("模型报告用量 · 1094 tokens（输入 1024 · 输出 70 · 缓存 128）", formatTokenUsage(usage))
      assertEquals("模型报告用量 · 输入 80", formatTokenUsage(PhoneUsage(calls = 1, inputTokens = 80)))
      assertEquals(null, formatTokenUsage(PhoneUsage(calls = 1)))
      assertEquals(5, usage.recent?.calls)
      memory.syncProfile(old.copy(displayName = "B", style = "steps"))
      assertEquals("steps", memory.profile.value?.style)
      memory.invalidate()
      assertEquals(null, memory.profile.value)
      assertTrue(runCatching { memory.syncProfile(old) }.isFailure)
    }

  @Test
  fun cloudProfileWorksOfflineFromComputerAndPreservesOnComputerDisconnect() =
    runTest {
      val memory = PinkieMemory { _, _, _ -> throw PinkieException("电脑未连接") }
      var remote =
        DesktopProfile(
          displayName = "云端名字",
          avatar = "preset:star",
          style = "short",
          revision = "rev-1",
          callName = "小琪",
          bio = "手机端自由编辑",
          accent = "cobalt",
          updatedAt = 1000L,
        )
      memory.syncCloudProfile(
        change = null,
        connected = false,
        fetchCloud = { remote },
        saveCloud = { it },
      )
      assertEquals("云端名字", memory.profile.value?.displayName)
      assertEquals("preset:star", memory.profile.value?.avatar)
      assertEquals("cobalt", memory.profile.value?.accent)

      val edited = requireNotNull(memory.profile.value).copy(callName = "宝子", accent = "#2f6f55")
      memory.syncCloudProfile(
        change = edited,
        connected = false,
        fetchCloud = { remote },
        saveCloud = { incoming ->
          remote = incoming.copy(revision = "rev-2", updatedAt = 2000L)
          remote
        },
      )
      assertEquals("rev-2", memory.profile.value?.revision)
      assertEquals("宝子", memory.profile.value?.callName)

      memory.invalidateComputer()
      assertEquals("rev-2", memory.profile.value?.revision)
      memory.invalidate()
      assertEquals(null, memory.profile.value)
    }

  @Test
  fun phoneMemoryCrudUpdatesStateAndSortsPinnedFirst() =
    runTest {
      val asked = mutableListOf<Pair<String, String>>()
      val memory =
        PinkieMemory { method, params, _ ->
          asked += method to params
          when (method) {
            "pinkie.phone.memory.list" ->
              """{"scope":"phone","count":2,"records":[
                {"id":"b","kind":"fact","text":"柳州职业技术大学","pinned":false,"updatedAt":200},
                {"id":"a","kind":"preference","text":"提交作品用 QQ 邮箱","pinned":true,"updatedAt":100}
              ]}"""
            "pinkie.phone.memory.remember" ->
              """{"scope":"phone","record":{"id":"b","kind":"fact","text":"柳州职业技术大学（周一维护）","pinned":true,"updatedAt":300},"updated":true}"""
            "pinkie.phone.memory.forget" -> """{"scope":"phone","deleted":true,"id":"a"}"""
            "pinkie.phone.memory.clear" -> """{"scope":"phone","deleted":1}"""
            else -> "{}"
          }
        }

      memory.refresh("邮箱")
      assertEquals(MemoryLoadState.READY, memory.state.value)
      assertEquals(listOf("a", "b"), memory.records.value.map { it.id })
      assertEquals("pinkie.phone.memory.list" to """{"query":"邮箱","limit":200}""", asked.last())

      memory.save(text = "柳州职业技术大学（周一维护）", kind = "fact", pinned = true, id = "b")
      val top = memory.records.value.first()
      assertEquals(listOf("b", "a"), memory.records.value.map { it.id })
      assertEquals("柳州职业技术大学（周一维护）", top.text)

      memory.forget("a")
      assertEquals(listOf("b"), memory.records.value.map { it.id })

      memory.clearAll()
      assertEquals("pinkie.phone.memory.clear" to """{"confirm":"CLEAR_PHONE_MEMORY"}""", asked.last())
      assertTrue(memory.records.value.isEmpty())
    }

  @Test
  fun lateMemoryReplyNeverCrossesComputers() =
    runTest {
      val late = CompletableDeferred<String>()
      val memory = PinkieMemory { _, _, _ -> late.await() }
      val task = launch(start = CoroutineStart.UNDISPATCHED) { memory.refresh() }
      memory.invalidate()
      late.complete("""{"records":[{"id":"x","text":"old-host"}]}""")
      task.join()
      assertTrue(memory.records.value.isEmpty())
      assertEquals(MemoryLoadState.IDLE, memory.state.value)
    }

  @Test
  fun olderComputerReportsUpgradeRequiredInsteadOfGenericFailure() =
    runTest {
      val memory = PinkieMemory { _, _, _ -> throw PinkieException("unknown method: pinkie.phone.memory.list") }
      val err = runCatching { memory.refresh() }.exceptionOrNull()
      assertTrue(err is PinkieException)
      assertTrue(err?.message.orEmpty().contains("升级电脑端"))
      assertEquals(MemoryLoadState.UNSUPPORTED, memory.state.value)
    }

  @Test
  fun playbooksLoadSavedFlowsAndIgnoreOlderHostsQuietly() =
    runTest {
      val memory =
        PinkieMemory { method, _, _ ->
          if (method == "pinkie.phone.playbooks.list") {
            """{"playbooks":[{"id":"flow:QQ","kind":"saved","title":"QQ查未读","subtitle":"已存 4 步","draft":"执行 QQ查未读"}]}"""
          } else {
            "{}"
          }
        }
      memory.refreshPlaybooks()
      assertEquals(listOf("QQ查未读"), memory.playbooks.value.map { it.title })

      val oldHost = PinkieMemory { _, _, _ -> throw PinkieException("unknown method") }
      oldHost.refreshPlaybooks()
      assertTrue(oldHost.playbooks.value.isEmpty())
    }
}
