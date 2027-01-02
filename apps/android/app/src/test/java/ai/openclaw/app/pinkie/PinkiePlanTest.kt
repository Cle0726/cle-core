package ai.openclaw.app.pinkie

import ai.openclaw.app.chat.ChatPendingToolCall
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PinkiePlanTest {
  @Test
  fun noPreviousPlanOnFreshDispatchOrLateReceipt() =
    runTest {
      val room = "agent:main:pinkie-phone"

      fun snapshot(
        stamp: Long,
        key: String = room,
      ) = """{"plan":{"sessionKey":"$key","updatedAt":$stamp,"items":[{"text":"任务 $stamp"}]}}"""
      var reply = snapshot(100)
      val store = PinkieWorkPlanStore { _, _, _ -> reply }
      store.refresh(room)
      store.beginDirectTask(room, "task", 200)
      assertNull(store.directPlan(store.plan.value, "task"))
      reply = snapshot(150)
      store.refresh(room)
      assertNull(store.directPlan(store.plan.value, "task"))
      reply = snapshot(201, "other")
      store.refresh(room)
      assertNull(store.directPlan(store.plan.value, "task"))
      reply = snapshot(210)
      store.refresh(room)
      assertNotNull(store.directPlan(store.plan.value, "task"))
      assertNotNull(store.directPlan(store.plan.value, "task:message", 230))
      assertNull(store.directPlan(store.plan.value, "task2:message", 230))
      reply = snapshot(250)
      store.refresh(room)
      assertNull(store.directPlan(store.plan.value, "task:message", 230))
      store.beginDirectTask(room, "next", 240)
      assertNull(store.directPlan(store.plan.value, "next"))
    }

  @Test
  fun lateSnapshotCannotReplaceAPlanToolEvent() =
    runTest {
      val sent = CompletableDeferred<Unit>()
      val answer = CompletableDeferred<String>()
      val store =
        PinkieWorkPlanStore { _, _, _ ->
          sent.complete(Unit)
          answer.await()
        }
      store.beginDirectTask("room", "task", 100)
      val refresh = launch { store.refresh("room") }
      sent.await()
      val args = Json.parseToJsonElement("""{"items":[{"text":"新步骤"}]}""").jsonObject
      store.applyLiveToolCalls(listOf(ChatPendingToolCall("live", "plan_update", args, 101)), "room")
      answer.complete("""{"plan":null}""")
      refresh.join()
      assertEquals(
        "新步骤",
        store
          .directPlan(store.plan.value, "task")
          ?.items
          ?.single()
          ?.text,
      )
      store.select("other")
      assertNull(store.directPlan(store.plan.value, "task"))
    }

  @Test
  fun progressCountsOnlyCompletedStepsEvenWhenPausedOrEmpty() {
    val empty = PinkieWorkPlan()
    assertEquals(0f, empty.progressFraction, 0f)
    assertFalse(empty.isFinished)
    val items = listOf("completed", "in_progress", "pending").map { PinkieWorkPlanItem(text = it, status = it) }
    val plan = empty.copy(items = items)
    assertEquals(1f / 3f, plan.progressFraction, 0f)
    assertFalse(plan.isFinished)
    val finished = plan.copy(items = items.map { it.copy(status = "completed") })
    assertEquals(1f, finished.progressFraction, 0f)
    assertTrue(finished.isFinished)
  }

  @Test
  fun refreshesPlanProjectsLiveToolArgsAndResetsOnSessionSwitch() =
    runTest {
      val asked = mutableListOf<Pair<String, String>>()
      val store =
        PinkieWorkPlanStore { method, params, _ ->
          asked += method to params
          """{"plan":{"title":"整理课表","explanation":"同步并核对下周安排","items":[{"id":"1","text":"读取教务课表","status":"completed"},{"id":"2","text":"同步到电脑端","status":"in_progress"}],"sessionKey":"agent:main:pinkie-phone"}}"""
        }

      store.refresh("agent:main:pinkie-phone")
      assertEquals("pinkie.plan.get", asked.single().first)
      val loaded = store.plan.value
      assertNotNull(loaded)
      assertEquals("整理课表", loaded?.title)
      assertEquals(1, loaded?.doneCount)
      assertEquals(2, loaded?.totalCount)
      assertFalse(loaded?.isFinished ?: true)

      val args =
        Json
          .parseToJsonElement(
            """{"title":"整理课表","items":[{"id":"1","text":"读取教务课表","status":"completed"},{"id":"2","text":"同步到电脑端","status":"completed"}]}""",
          ).jsonObject
      store.applyLiveToolCalls(
        listOf(ChatPendingToolCall(toolCallId = "t1", name = "plan_update", args = args, startedAtMs = 1L)),
        "agent:main:pinkie-phone",
      )
      val updated = store.plan.value
      assertTrue(updated?.isFinished == true)
      assertTrue(updated?.headline?.contains("2 项都完成了") == true)

      store.select("agent:main:other")
      assertNull(store.plan.value)
    }

  @Test
  fun handlesUnknownMethodGracefullyWithoutCrashing() =
    runTest {
      var calls = 0
      val store =
        PinkieWorkPlanStore { _, _, _ ->
          calls++
          throw IllegalStateException("unknown method: pinkie.plan.get")
        }
      store.refresh("agent:main:pinkie-phone")
      store.refresh("agent:main:pinkie-phone")
      assertEquals(1, calls)
      assertNull(store.plan.value)

      store.clear()
      store.refresh("agent:main:pinkie-phone")
      assertEquals(2, calls)
    }
}
