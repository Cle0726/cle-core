/**
 * K6-12d native process-card thinking-box Lit component.
 *
 * Renders one card's recorded/live thinking bursts ("正在思考" / "思考了")
 * declaratively from a `ProcessCardSnapshot` supplied by `ProcessCardController`.
 * Ported from the DOM-mutating `renderThinking()`/`createBox()`/`updateBox()`
 * in the legacy `laolao-process-card.js` injection: no DOM observers, no
 * window globals, no imperative node moves across slots. The Lit template
 * always renders every `TimelineProcessCard.processRows.length + 1` thinking
 * slots (see `chat-timeline-render.ts`); this component fills only the slot
 * whose own `seg` matches `resolveThoughtSlotSeg()` for each episode, so the
 * same declarative tree the legacy script moved boxes between is instead
 * produced directly by `render()`.
 *
 * Follow-the-live-text auto-scroll and the reduced-motion typing caret match
 * the legacy injection; this component owns no `wheel`/`touchmove` "stop
 * following" state (`updated()` only scrolls while the box is still live and
 * the user has not opened it, mirroring `box.dataset.pinkieFollow`).
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";
import { property, state } from "lit/decorators.js";
import type { ProcessCardEpisodeTypingView } from "../process-card-controller.ts";
import { resolveThoughtSlotSeg } from "../process-card-helpers.ts";
import type { ProcessEpisode } from "../process-card-helpers.ts";

export type ProcessThinkingSlotEpisode = {
  episode: Pick<ProcessEpisode, "anchor" | "legacy" | "pendingTool">;
  typing: ProcessCardEpisodeTypingView;
};

let nextThinkingBoxId = 0;

function createThinkingBoxId(): number {
  nextThinkingBoxId += 1;
  return nextThinkingBoxId;
}

export class ProcessThinkingBox extends LitElement {
  private readonly boxId = createThinkingBoxId();

  /** This slot's own segment number (0..rowCount, or rowCount for the tail). */
  @property({ type: Number }) seg = 0;
  /** Total row count of the card (the tail slot's segment number). */
  @property({ type: Number, attribute: "row-count" }) rowCount = 0;
  @property({ attribute: false }) episodes: readonly ProcessThinkingSlotEpisode[] = [];
  @state() private opened = new Set<number>();

  override createRenderRoot() {
    return this;
  }

  private placedHere(item: ProcessThinkingSlotEpisode): boolean {
    return resolveThoughtSlotSeg(item.episode, this.rowCount) === this.seg;
  }

  override render(): TemplateResult | typeof nothing {
    const placed = this.episodes.filter((item) => this.placedHere(item) && item.typing.visibleText);
    if (!placed.length) {
      return nothing;
    }
    return html`${placed.map((item, slot) => this.renderBox(item, slot))}`;
  }

  private renderBox(item: ProcessThinkingSlotEpisode, slot: number): TemplateResult {
    // Each light-DOM slot needs its own target, even when panes repeat the same episode.
    const bodyId = `pinkie-thought-${this.boxId}-${slot}`;
    const { typing } = item;
    const index = typing.index;
    const open = typing.live || this.opened.has(index);
    // Only hide the text: the scrolling body can itself have keyboard focus.
    const hidden = open ? nothing : "true";
    const toggle = (): void => {
      const next = new Set(this.opened);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      this.opened = next;
    };
    return html`
      <div
        class="pinkie-thinking ${typing.live ? "is-live" : ""} ${typing.isTyping
          ? "is-typing"
          : ""} ${open ? "is-open" : ""}"
        data-pinkie-ep=${typing.episodeKey}
      >
        <button
          class="pinkie-thinking__head"
          type="button"
          aria-expanded=${String(open)}
          aria-controls=${bodyId}
          @click=${toggle}
        >
          <span class="pinkie-thinking__chev">›</span>
          <span class="pinkie-thinking__label">${typing.label}</span>
        </button>
        <div class="pinkie-thinking__body" id=${bodyId}>
          <div class="pinkie-thinking__text" aria-hidden=${hidden}>${typing.visibleText}</div>
        </div>
      </div>
    `;
  }

  override updated(): void {
    // Follow new text inside the live window; never fight a reader who
    // opened the box and is scrolled away from the bottom (mirrors the
    // legacy injection's wheel/touchmove "stop follow" guard, simplified to
    // "the reader has not expanded it").
    for (const item of this.episodes) {
      if (!this.placedHere(item) || !item.typing.live || this.opened.has(item.typing.index)) {
        continue;
      }
      const key =
        typeof CSS !== "undefined" && CSS.escape
          ? CSS.escape(item.typing.episodeKey)
          : item.typing.episodeKey;
      const box = this.querySelector<HTMLElement>(
        `[data-pinkie-ep="${key}"] .pinkie-thinking__body`,
      );
      if (box) {
        box.scrollTop = box.scrollHeight;
      }
    }
  }
}

if (!customElements.get("laolao-process-thinking")) {
  customElements.define("laolao-process-thinking", ProcessThinkingBox);
}
