# Pinkie · engraved signature

Both clients read the same drawing score locally. `engraving/portrait.webp` is the unmodified hero illustration from cle0726.cv (assets/pinkie.webp). The italic outlines use the bundled Cormorant face (see apps/ios/Pinkie/Fonts/Cormorant-OFL.txt). No photo, account data, remote scripting or network loading.

The 1200 × 470 signature uses 12 pen strokes clipped to the italic glyphs, the ribbon and two stars. The 1122 × 1402 engraving uses 185 timed strokes, then the colour plate. Each line stores path and optional clip as numeric commands (0 move, 1 line, 2 quadratic, 3 cubic, 4 close), stroke width w, colour/fill, start t and duration d in milliseconds. origin and target are corresponding contour samples for the cursor turn. Never use them as remote input coordinates.

Test by dragging the title, beginning a reply, starting a computer action, taking control during the transition and interrupting with another chat. A real pending tool or live work (not a timer) determines when the pointer appears.

### Live title

The chat title keeps the full **Super Pinkie** italic word visible. Its caption, pen mark and highlight change with the action. The introduction still uses the original signature; the portrait and flourish assets are not the chat animation.

- The 15 state keys are the priority and timing layer. After it selects the current state, the two native InkCue definitions distinguish 22 tool actions and 9 conversation states (31 presentations). The 34 explicit tool names include aliases, not every tool the gateway can load. Memory reads and maintenance share one tool name but use different cues.
- Each mark uses x/y digit pairs on a 0–9 grid with a space to lift the pen. Related actions can share a wave; the mark, direction and period distinguish them. A zero period is a held state, not a running timer. Reduced motion keeps the mark and caption.
- Change both clients together. The shared score test compares wave, period, mark and alias expectations. Native tests check actual state selection.

Only the active conversation's pending work is eligible for tool pictures. Raw tool names and the memory tool's action select a picture; question/approval, control and disconnection override work. A short gap need not replace the last stable tool. A terminal drawing requires an owned outcome, not an empty queue. Switching chats drops the old drawing. The welcome signature takes 2.88 s; the small idle signature still takes 1.18 s.

Run `node --test apps/shared/PinkieInk/score.test.mjs` for cross-client keys, path arity and handwriting order. The phone tests cover state priorities, memory reads versus writes, endings and debounce thresholds.
