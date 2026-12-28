package ai.openclaw.app.pinkie.ui

import ai.openclaw.app.NodeApp
import ai.openclaw.app.chat.ChatMessage
import ai.openclaw.app.chat.ChatMessageContent
import ai.openclaw.app.pinkie.PinkieException
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.chrisbanes.haze.rememberHazeState
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.text.DateFormat
import java.time.LocalDate
import java.util.Date

@Serializable
internal data class DeliveryTimes(
  val morning: String = "",
  val evening: String = "",
  val sent: Map<String, String> = emptyMap(),
  val session: String = "",
)

internal data class DailyLetter(
  val title: String,
  val body: String,
  val time: Long?,
)

internal fun latestLetter(messages: List<ChatMessage>): DailyLetter? {
  var pending: String? = null
  var latest: DailyLetter? = null
  for (message in messages) {
    val text =
      message.content
        .filter { it.type == "text" }
        .mapNotNull { it.text }
        .joinToString("\n")
        .trim()
    when (message.role) {
      "user" ->
        pending =
          when {
            text.substringAfter("] ", text).startsWith("【每日早报】") -> "早报"
            text.substringAfter("] ", text).startsWith("【每日晚报】") -> "晚报"
            else -> null
          }
      "assistant" -> {
        val title = pending ?: continue
        if (text.isBlank() || !showsSomething(message)) continue
        latest = DailyLetter(title, text, message.timestampMs)
        pending = null
      }
    }
  }
  return latest
}

internal fun letterFromHistory(raw: String): DailyLetter? {
  val rows = Json.parseToJsonElement(raw).jsonObject["messages"] as? JsonArray ?: return null
  return latestLetter(
    rows.mapIndexedNotNull { i, row ->
      val item = row as? JsonObject ?: return@mapIndexedNotNull null
      val role = item["role"]?.jsonPrimitive?.content ?: return@mapIndexedNotNull null
      val text =
        when (val body = item["content"]) {
          is JsonPrimitive -> body.content
          is JsonArray ->
            body
              .mapNotNull { part ->
                val block = part as? JsonObject ?: return@mapNotNull null
                if (block["type"]?.jsonPrimitive?.content == "text") block["text"]?.jsonPrimitive?.content else null
              }.joinToString("\n")
          else -> ""
        }
      ChatMessage(i.toString(), role, listOf(ChatMessageContent(text = text)), item["timestamp"]?.jsonPrimitive?.longOrNull)
    },
  )
}

/** Retained by the home page for this computer only. The local provider owns the master switch. */
internal class Postbox {
  var times by mutableStateOf<DeliveryTimes?>(null)
  var letter by mutableStateOf<DailyLetter?>(null)
}

@Composable
internal fun BriefingScreen(
  app: NodeApp,
  box: Postbox,
  connected: Boolean,
  pull: SheetPull,
  connect: () -> Unit,
  close: () -> Unit,
) {
  val colors = LocalGlass.current
  val enabled by app.pinkieCards.briefing.collectAsState()
  val action = rememberAction()
  var attempt by remember { mutableIntStateOf(0) }
  var reading by remember { mutableStateOf(true) }
  var failed by remember { mutableStateOf(false) }
  var notice by remember { mutableStateOf("") }
  var choose by remember { mutableStateOf(false) }
  var edit by remember { mutableStateOf<Pair<GrowFrom, String>?>(null) }
  val codec = remember { Json { ignoreUnknownKeys = true } }

  suspend fun request(
    method: String,
    params: String,
  ): String =
    try {
      app.ensureRuntime().operatorRequest(method, params, 12000L)
    } catch (cancel: CancellationException) {
      throw cancel
    } catch (_: Exception) {
      throw PinkieException("没能完成，请重试")
    }

  LaunchedEffect(box, connected, attempt) {
    reading = true
    failed = false
    try {
      quietly { app.pinkieCards.refreshBriefing() }
      if (connected) {
        val times = codec.decodeFromString<DeliveryTimes>(request("pinkie.briefing.status", "{}"))
        if (box.times?.session != times.session) box.letter = null
        box.times = times
        reading = false
        if (times.session.isNotBlank()) {
          val params =
            buildJsonObject {
              put("sessionKey", times.session)
              put("limit", 100)
            }
          box.letter = letterFromHistory(request("chat.history", params.toString()))
        }
      }
    } catch (cancel: CancellationException) {
      throw cancel
    } catch (_: Exception) {
      failed = true
    } finally {
      reading = false
    }
  }
  Backdrop {
    Column(
      Modifier
        .fillMaxSize()
        .statusBarsPadding()
        .navigationBarsPadding()
        .padding(horizontal = Space.L),
    ) {
      LetterHeader("早晚报", "Post", pull, close)
      Column(Modifier.verticalScroll(rememberScrollState()).padding(vertical = Space.L), verticalArrangement = Arrangement.spacedBy(Space.XL)) {
        box.letter?.let { LetterEnvelope(it) }
        if (reading && box.times == null) PageSkeleton()
        val times = box.times
        if (enabled != null || times != null) {
          Column(Modifier.fillMaxWidth().letterPaper()) {
            SwitchRow("每日早晚报", enabled, !action.busy && !reading && (connected || times == null), action.busy) { wanted ->
              action.run { app.pinkieCards.setBriefing(wanted) }
            }
            if (enabled == true && times != null) {
              for ((slot, clock) in listOf("morning" to times.morning, "evening" to times.evening)) {
                StitchLine(Modifier.padding(horizontal = Space.L))
                val entry = if (connected && !action.busy) Modifier.letterEntry { edit = it to slot } else Modifier
                Row(Modifier.fillMaxWidth().then(entry).padding(Space.L), verticalAlignment = Alignment.CenterVertically) {
                  Text(if (slot == "morning") "早报" else "晚报", fontFamily = songti, fontWeight = FontWeight.Bold, color = colors.ink)
                  Text(clock.ifBlank { "不送" }, Modifier.weight(1f).padding(horizontal = Space.M), fontFamily = songti, fontSize = 24.sp, color = colors.ink)
                  if (times.sent[slot] == LocalDate.now().toString()) {
                    Text("今天已送", Modifier.rotate(-7f).border(1.dp, colors.primary, Radii.paper).padding(Space.XS), style = MaterialTheme.typography.bodySmall, color = colors.primary)
                  } else if (connected) {
                    Text("修改 ›", color = colors.primary, style = MaterialTheme.typography.labelLarge)
                  }
                }
              }
            }
          }
        }
        if (!connected) {
          QuietPill("电脑未连接 · 去连接", Modifier.fillMaxWidth(), onClick = connect)
        } else if (failed) {
          QuietPill("没读到早晚报 · 重试", Modifier.fillMaxWidth()) { attempt++ }
        }
        Problem(action.problem)
        if (notice.isNotEmpty()) Text(notice, color = colors.inkSoft)
        if (connected && times != null && enabled == true) {
          SealButton("送信", "现在送", !action.busy, Modifier.align(Alignment.End)) { choose = !choose }
          AnimatedVisibility(choose) {
            Row(Modifier.fillMaxWidth().letterPaper().padding(Space.M), horizontalArrangement = Arrangement.spacedBy(Space.M)) {
              for (slot in listOf("morning", "evening")) {
                val label = if (slot == "morning") "早报" else "晚报"
                StampChip("送" + label, false, Modifier.weight(1f)) {
                  choose = false
                  notice = ""
                  action.run {
                    request("pinkie.briefing.run", buildJsonObject { put("slot", slot) }.toString())
                    notice = "已请 Pinkie 写" + label
                  }
                }
              }
            }
          }
        }
      }
    }
    Presence(edit) { (from, slot) ->
      val morning = slot == "morning"
      val times = box.times ?: return@Presence
      val time = if (morning) times.morning else times.evening
      val dismiss = { edit = null }
      CompositionLocalProvider(LocalGrowFrom provides from) {
        GlassSheet(rememberHazeState(), dismiss, if (morning) "早报几点" else "晚报几点") {
          val save = { value: String ->
            action.run {
              val params = buildJsonObject { put(slot, value) }
              box.times = codec.decodeFromString<DeliveryTimes>(request("pinkie.briefing.set", params.toString()))
              dismiss()
            }
          }
          Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(Space.M)) {
            var at by remember { mutableStateOf(time.ifBlank { if (morning) "08:30" else "21:30" }) }
            GlassField(at, { at = it.take(5) }, "时:分")
            if (time.isNotBlank() && times.morning.isNotBlank() && times.evening.isNotBlank()) {
              QuietPill(if (morning) "不送早报" else "不送晚报", Modifier.fillMaxWidth(), enabled = connected && !action.busy) { save("") }
            }
            Problem(action.problem)
            Row(horizontalArrangement = Arrangement.spacedBy(Space.M)) {
              QuietPill("取消", Modifier.weight(1f), onClick = dismiss)
              MainPill("好", Modifier.weight(1f), enabled = connected && at.matches(Regex("([01][0-9]|2[0-3]):[0-5][0-9]")), busy = action.busy) { save(at) }
            }
          }
        }
      }
    }
  }
}

@Composable
private fun LetterEnvelope(letter: DailyLetter) {
  val colors = LocalGlass.current
  val gold = stationeryGold()
  val front = lerp(sheetPaper(), gold, 0.12f)
  var open by remember(letter) { mutableStateOf(false) }
  Column(Modifier.fillMaxWidth().clickable { open = !open }.animateContentSize()) {
    Column(
      Modifier
        .padding(horizontal = Space.M)
        .fillMaxWidth()
        .letterPaper()
        .padding(20.dp),
      verticalArrangement = Arrangement.spacedBy(Space.M),
    ) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Text(letter.title, Modifier.weight(1f), fontFamily = songti, fontWeight = FontWeight.Bold, color = colors.ink)
        letter.time?.let { Text(DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(Date(it)), color = colors.inkSoft, style = MaterialTheme.typography.bodySmall) }
      }
      Text(letter.body, fontFamily = songti, color = colors.ink, maxLines = if (open) Int.MAX_VALUE else 3, overflow = TextOverflow.Ellipsis, lineHeight = 26.sp)
    }
    Box(Modifier.fillMaxWidth().height(100.dp), contentAlignment = Alignment.BottomCenter) {
      Canvas(Modifier.matchParentSize()) {
        val flap = Offset(center.x, size.height * 0.55f)
        val edge =
          Path().apply {
            moveTo(0f, 0f)
            lineTo(flap.x, flap.y)
            lineTo(size.width, 0f)
            lineTo(size.width, size.height)
            lineTo(0f, size.height)
            close()
          }
        drawPath(edge, front)
        drawLine(gold, Offset.Zero, flap)
        drawLine(gold, Offset(size.width, 0f), flap)
        drawLine(gold, Offset(0f, size.height), Offset(size.width * 0.42f, size.height * 0.46f))
        drawLine(gold, Offset(size.width, size.height), Offset(size.width * 0.58f, size.height * 0.46f))
      }
      Text(if (open) "收起" else "看全文 ›", Modifier.padding(Space.M), color = colors.primary, fontFamily = songti)
    }
  }
}
