package ai.openclaw.app.pinkie.ui

import androidx.compose.animation.core.animate
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.systemGestures
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt

internal enum class DeckAxis { Pending, Page, Child }

internal fun deckAxis(
  x: Float,
  y: Float,
  slop: Float,
): DeckAxis =
  when {
    x * x + y * y < slop * slop -> DeckAxis.Pending
    abs(x) >= abs(y) * 1.55f -> DeckAxis.Page
    else -> DeckAxis.Child
  }

// Velocity is in pages per second. On a reversal, stop at the nearer edge of this interval.
internal fun deckTarget(
  start: Int,
  position: Float,
  velocity: Float,
): Int {
  if (abs(position - start) >= 1f) return position.roundToInt().coerceIn(0, HomeTab.entries.lastIndex)
  val projected = position + velocity.coerceIn(-4f, 4f) * 0.14f
  val page =
    when {
      velocity > 1.15f -> floor(position).toInt() + 1
      velocity < -1.15f -> ceil(position).toInt() - 1
      else -> projected.roundToInt()
    }
  return page.coerceIn(start - 1, start + 1).coerceIn(0, HomeTab.entries.lastIndex)
}

// On a busy UI thread the UP can be much farther along than the last delivered MOVE.
internal fun deckSample(
  initial: Float,
  displacement: Float,
  width: Float,
): Float = initial - displacement / width

internal fun deckStretch(
  raw: Float,
  start: Int,
): Float {
  val limit = raw.coerceIn(start - 1f, start + 1f)
  val edge = limit.coerceIn(0f, HomeTab.entries.lastIndex.toFloat())
  val extra = limit - edge
  return edge + extra / (3f + 6f * abs(extra))
}

private val wideMarkdown = Regex("""(?m)^(?: {0,3}(```|~~~)|    \S|.*\|[ :|-]*---|[ :|-]*---[ :|-]*\|)|!\[""")

internal fun ownsHorizontal(text: String): Boolean = wideMarkdown.containsMatchIn(text)

internal const val DRAWER_WIDTH = 0.86f

@Stable
internal class Deck(
  initial: HomeTab,
  private val scope: CoroutineScope,
  private val choose: (HomeTab) -> Unit,
  private val tick: () -> Unit,
) {
  var position by mutableFloatStateOf(initial.ordinal.toFloat())
    private set
  var selected by mutableStateOf(initial)
    private set
  var drawer by mutableStateOf<Float?>(null)
  var drawerVelocity = 0f
  var excludedDown = Long.MIN_VALUE
  private var spring: Job? = null
  private var origin = initial.ordinal
  private var felt = false

  private fun move(value: Float) {
    position = value
    if (!felt && abs(position - origin) >= 0.5f) {
      felt = true
      tick()
    }
  }

  fun catchPage(): Int {
    spring?.cancel()
    origin = position.roundToInt().coerceIn(0, HomeTab.entries.lastIndex)
    felt = false
    return origin
  }

  fun drag(raw: Float) = move(deckStretch(raw, origin))

  fun select(
    tab: HomeTab,
    beforeMove: () -> Unit = {},
  ) {
    if (tab == selected) return
    beforeMove()
    catchPage()
    settle(tab, 0f)
  }

  fun settle(
    tab: HomeTab,
    speed: Float,
  ) {
    spring?.cancel()
    if (selected != tab) {
      selected = tab
      choose(tab)
    }
    val target = tab.ordinal.toFloat()
    spring =
      scope.launch {
        animate(position, target, speed.coerceIn(-5f, 5f), Motion.travel(0.001f)) { value, _ -> move(value) }
        move(target)
      }
  }
}

// Descendants mark the initial pass without consuming it. Selection, scrolling and taps
// then use the normal dispatch path, including at the end of a horizontal scroll range.
@Composable
internal fun Modifier.keepHorizontal(): Modifier {
  val deck = LocalDeck.current ?: return this
  return pointerInput(deck) {
    awaitEachGesture {
      deck.excludedDown = awaitFirstDown(false, PointerEventPass.Initial).uptimeMillis
    }
  }
}

@Composable
internal fun Modifier.deckGesture(
  enabled: Boolean,
  menu: ((Boolean) -> Unit)?,
): Modifier {
  val deck = LocalDeck.current ?: return this
  val cover = LocalCover.current
  val density = LocalDensity.current
  val direction = LocalLayoutDirection.current
  val system = WindowInsets.systemGestures
  val keyboard = LocalSoftwareKeyboardController.current
  val focus = LocalFocusManager.current
  val allowed by rememberUpdatedState(enabled)
  val drawer by rememberUpdatedState(menu)
  return pointerInput(deck, density, direction) {
    awaitEachGesture {
      val down = awaitFirstDown(requireUnconsumed = false)
      if (!allowed || (cover?.depth ?: 0f) > 0f || deck.excludedDown == down.uptimeMillis) return@awaitEachGesture
      val edge = 16.dp.roundToPx()
      if (down.position.x < maxOf(edge, system.getLeft(density, direction)) ||
        down.position.x > size.width - maxOf(edge, system.getRight(density, direction))
      ) {
        return@awaitEachGesture
      }
      val width = size.width.coerceAtLeast(1).toFloat()
      val initial = deck.position
      val start = deck.catchPage()
      val tracking = VelocityTracker()
      tracking.addPosition(down.uptimeMillis, down.position)
      var axis = DeckAxis.Pending
      var opening = false
      var speed = 0f
      var released = false
      try {
        while (true) {
          val event = awaitPointerEvent()
          val change = event.changes.singleOrNull() ?: break
          if (change.id != down.id || (!opening && !allowed)) break
          if (change.isConsumed && (change.pressed || axis != DeckAxis.Page)) break
          tracking.addPosition(change.uptimeMillis, change.position)
          val delta = change.position - down.position
          if (axis == DeckAxis.Pending) {
            if (change.uptimeMillis - down.uptimeMillis >= viewConfiguration.longPressTimeoutMillis) break
            axis = deckAxis(delta.x, delta.y, viewConfiguration.touchSlop)
            if (axis == DeckAxis.Child) break
            if (axis == DeckAxis.Pending) {
              if (!change.pressed) break
              continue
            }
            keyboard?.hide()
            focus.clearFocus()
            opening = initial <= 0.001f && delta.x > 0f && drawer != null
            if (opening) {
              deck.drawer = 0f
              drawer?.invoke(true)
            }
          }
          change.consume()
          if (opening) {
            deck.drawer = (delta.x / (width * DRAWER_WIDTH)).coerceIn(0f, 1f)
          } else {
            deck.drag(deckSample(initial, delta.x, width))
          }
          if (!change.pressed) {
            speed = tracking.calculateVelocity().x / width
            released = true
            break
          }
        }
      } finally {
        if (opening) {
          val amount = deck.drawer ?: 0f
          deck.drawerVelocity = speed / DRAWER_WIDTH
          if (!released || deckTarget(0, amount, deck.drawerVelocity) != 1) drawer?.invoke(false)
          deck.drawer = null
        } else if (axis == DeckAxis.Page) {
          // On cancellation, settle from the last sample instead of reviving the interrupted spring.
          deck.settle(HomeTab.entries[deckTarget(start, deck.position, -speed)], -speed)
        } else if (deck.position != deck.selected.ordinal.toFloat()) {
          deck.settle(deck.selected, 0f)
        }
      }
    }
  }
}
