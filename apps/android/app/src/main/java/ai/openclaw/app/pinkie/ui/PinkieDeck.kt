package ai.openclaw.app.pinkie.ui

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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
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

internal val LocalDeck = compositionLocalOf<Deck?> { null }

@Composable
internal fun rememberDeck(
  selected: () -> HomeTab,
  select: (HomeTab) -> Unit,
): Deck {
  val scope = rememberCoroutineScope()
  val haptics = LocalHapticFeedback.current
  val deck = remember { Deck(selected(), scope, select) { haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove) } }
  // A reversal can update the saved tab twice before a frame commits. Never replay
  // an older composition's destination over the new gesture.
  LaunchedEffect(deck) { snapshotFlow { selected() }.collect { deck.select(selected()) } }
  return deck
}

@Composable
internal fun Modifier.deckPaper(): Modifier {
  val deck = LocalDeck.current ?: return this
  return graphicsLayer {
    val shift = deck.position * 0.025f
    scaleX = 1f + 2f * abs(shift)
    translationX = -size.width * shift
  }
}

/** Slides with [tab]'s page. */
@Composable
internal fun Modifier.onPage(tab: HomeTab): Modifier {
  val deck = LocalDeck.current ?: return this
  val width = LocalWindowInfo.current.containerSize.width
  return graphicsLayer { translationX = (tab.ordinal - deck.position) * width }
    .drawWithContent { if (abs(tab.ordinal - deck.position) < 1f) drawContent() }
}

/** A page between the top bar and the dock, there only while it can be seen. */
@Composable
internal fun DeckPage(
  tab: HomeTab,
  content: @Composable () -> Unit,
) {
  val deck = LocalDeck.current ?: return
  val state = rememberSaveableStateHolder()
  val near by remember(deck) { derivedStateOf { abs(deck.position - tab.ordinal) < 1f } }
  if (!near) return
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
    state.SaveableStateProvider(tab.name) { CompositionLocalProvider(LocalSheetPage provides tab.title) { content() } }
  }
}
