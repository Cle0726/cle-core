package ai.openclaw.app.pinkie.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.dp
import kotlin.math.abs

/** The pages the dock switches between. [dock] is the word under the finger, [title] the one at the top. */
internal enum class HomeTab(
  val title: String,
  val dock: String,
) {
  CHAT("聊天", "聊天"),
  WORK("工作台", "工作台"),
  MEMORY("手机记忆", "记忆"),
}

/** Pages side by side under a top bar and a dock that stay where they are. */
@Stable
internal class Deck(
  private val at: State<Float>,
  val selected: HomeTab,
  val select: (HomeTab) -> Unit,
) {
  /** Where the pages stand: 0 is the chat, and between two numbers while they slide. */
  val position: Float get() = at.value
}

internal val LocalDeck = compositionLocalOf<Deck?> { null }

@Composable
internal fun rememberDeck(
  selected: HomeTab,
  select: (HomeTab) -> Unit,
): Deck {
  val at = animateFloatAsState(selected.ordinal.toFloat(), Motion.travel(0.001f), label = "deck")
  return remember(selected, select, at) { Deck(at, selected, select) }
}

/** Slides with [tab]'s page. */
@Composable
internal fun Modifier.onPage(tab: HomeTab): Modifier {
  val deck = LocalDeck.current ?: return this
  val width = LocalWindowInfo.current.containerSize.width
  return graphicsLayer { translationX = (tab.ordinal - deck.position) * width }
}

/** A page between the top bar and the dock, there only while it can be seen. */
@Composable
internal fun DeckPage(
  tab: HomeTab,
  content: @Composable () -> Unit,
) {
  val deck = LocalDeck.current ?: return
  val near by remember(deck) { derivedStateOf { abs(deck.position - tab.ordinal) < 0.999f } }
  if (!near && deck.selected != tab) return
  Box(
    Modifier
      .fillMaxSize()
      .onPage(tab)
      .statusBarsPadding()
      .padding(top = 80.dp)
      .windowInsetsPadding(WindowInsets.ime.union(WindowInsets.navigationBars))
      // Room for the dock and the air around it.
      .padding(bottom = 66.dp),
  ) {
    CompositionLocalProvider(LocalSheetPage provides tab.title) { content() }
  }
}
