package ai.openclaw.app.pinkie.ui

import kotlin.math.abs

internal enum class InkWave { Sweep, Scan, Inward, Reverse, Step, Ripple, Tap, Orbit, Outward, Still }

/** One pen drawing per action, not per alias. Pairs are x/y on a 0–9 grid; spaces lift the pen. */
internal enum class InkCue(
  val wave: InkWave,
  val periodMs: Int,
  val mark: String,
) {
  Idle(InkWave.Sweep, 2850, "0423365476859664826334251404"),
  Think(InkWave.Sweep, 2850, "053450649566593605"),
  Web(InkWave.Scan, 2460, "031130516355361503 5599"),
  Code(InkWave.Inward, 2020, "210528 719578 6049"),
  Recall(InkWave.Reverse, 3100, "1331618386683816 101343"),
  File(InkWave.Step, 3300, "106093891910 606393 3565 3767"),
  Page(InkWave.Scan, 3220, "0191980801 0393 1121"),
  Schedule(InkWave.Step, 2570, "0292990902 2023 7073 0494 2636 6676"),
  Draw(InkWave.Ripple, 3460, "1090991910 1825466388 6263"),
  Computer(InkWave.Tap, 2320, "1119457511 4579"),
  Terminal(InkWave.Step, 1540, "124518 5898"),
  Compose(InkWave.Sweep, 1970, "0770922907 6193 5999"),
  Organize(InkWave.Inward, 2750, "0350935603 055895 075995"),
  Card(InkWave.Tap, 2570, "0191980801 244663"),
  Ask(InkWave.Ripple, 2360, "124071825456 5859"),
  Brief(InkWave.Step, 3050, "0181880801 2333362623 5373 5575 2777"),
  Timer(InkWave.Orbit, 3500, "30609297895929070330 515576"),
  Start(InkWave.Outward, 2320, "1595 5159"),
  Consult(InkWave.Inward, 2420, "123518 725578"),
  Send(InkWave.Sweep, 1650, "0590794605 4690"),
  Sessions(InkWave.Scan, 2700, "0212 3292 0515 3595 0818 3898"),
  Todo(InkWave.Step, 2230, "012341 6191 062846 6696"),
  Room(InkWave.Outward, 2680, "0181855547251501 7696996878"),
  Watch(InkWave.Ripple, 3060, "052352729577582705 4546"),
  Respond(InkWave.Outward, 2000, "300539 0595"),
  Confirm(InkWave.Still, 0, "0191980801 5255 5758"),
  Manual(InkWave.Still, 0, "181442465072858918 4145 6165"),
  Away(InkWave.Still, 0, "062343 637396 1746 647789 0099"),
  Complete(InkWave.Still, 0, "052891"),
  Error(InkWave.Still, 0, "1188 8118"),
  Stop(InkWave.Still, 0, "2128 7178"),
  ;

  fun light(
    x: Float,
    phase: Float,
  ): Float {
    val arc = 1f - abs(phase * 2f - 1f)
    val edge = abs(x * 2f - 1f)
    return when (wave) {
      InkWave.Sweep -> inkLight(x, phase)
      InkWave.Scan -> inkLight(x, inkEase(arc))
      InkWave.Inward -> inkLight(1f - edge, phase)
      InkWave.Reverse -> inkLight(1f - x, phase)
      InkWave.Step -> inkLight((x * 5f).toInt() / 5f, phase)
      InkWave.Ripple -> inkLight(edge, inkEase(arc))
      InkWave.Tap -> inkLight(if (x < 0.5f) 0.2f else 0.8f, phase)
      InkWave.Orbit -> maxOf(inkLight(x, phase), inkLight(1f - x, phase) * 0.38f)
      InkWave.Outward -> inkLight(edge, phase)
      InkWave.Still -> 0f
    }
  }
}

// Resolve after the signature priority gates: stale tools must never override a handoff or ending.
internal fun inkCue(
  state: Signature,
  tool: String?,
): InkCue =
  when (state) {
    Signature.Name -> InkCue.Idle
    Signature.Thinking -> InkCue.Think
    Signature.Search ->
      when (tool) {
        "code_search" -> InkCue.Code
        else -> InkCue.Web
      }
    Signature.Memory -> InkCue.Recall
    Signature.Read ->
      when (tool) {
        "web_fetch", "browser" -> InkCue.Page
        "school_timetable" -> InkCue.Schedule
        "pinkie_session_list" -> InkCue.Sessions
        "watch_changes" -> InkCue.Watch
        else -> InkCue.File
      }
    Signature.Paint -> InkCue.Draw
    Signature.Pointer -> InkCue.Computer
    Signature.Write ->
      when (tool) {
        "exec", "process", "bash" -> InkCue.Terminal
        "clekk_memory" -> InkCue.Organize
        "phone_card" -> InkCue.Card
        "ask_user" -> InkCue.Ask
        "daily_briefing" -> InkCue.Brief
        "cron" -> InkCue.Timer
        "pinkie_session_start" -> InkCue.Start
        "pinkie_mode_ask" -> InkCue.Consult
        "pinkie_session_message" -> InkCue.Send
        "phone_todo" -> InkCue.Todo
        "phone_room" -> InkCue.Room
        else -> InkCue.Compose
      }
    Signature.Reply -> InkCue.Respond
    Signature.Waiting -> InkCue.Confirm
    Signature.Control -> InkCue.Manual
    Signature.Offline -> InkCue.Away
    Signature.Done -> InkCue.Complete
    Signature.Failed -> InkCue.Error
    Signature.Stopped -> InkCue.Stop
  }
