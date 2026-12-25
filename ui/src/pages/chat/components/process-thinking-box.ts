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
 * Keep the live thought in its masked 68px window unless the reader opens
 * the full pane. Wheel/touch input stops auto-follow until explicitly toggled.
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
  @state() private opened = new Set<string>();
  private rendered = new Set<string>();
  private entering = new Set<string>();
  private stoppedFollowing = new Set<string>();
  private lastText = new Map<string, string>();

  private itemId(typing: ProcessCardEpisodeTypingView): string {
    return `${typing.episodeKey}:${typing.index}`;
  }

  override createRenderRoot() {
    return this;
  }

  private placedHere(item: ProcessThinkingSlotEpisode): boolean {
    return resolveThoughtSlotSeg(item.episode, this.rowCount) === this.seg;
  }

  override render(): TemplateResult | typeof nothing {
    const placed = this.episodes.filter((item) => this.placedHere(item) && item.typing.visibleText);
    const current = new Set(placed.map((item) => this.itemId(item.typing)));
    for (const item of placed) {
      const id = this.itemId(item.typing);
      if (!this.rendered.has(id) && item.typing.isTyping) {
        this.entering.add(id);
      }
    }
    for (const id of this.rendered) {
      if (!current.has(id)) {
        this.entering.delete(id);
        this.stoppedFollowing.delete(id);
        this.lastText.delete(id);
      }
    }
    this.rendered = current;
    if (!placed.length) {
      return nothing;
    }
    return html`${placed.map((item, slot) => this.renderBox(item, slot))}`;
  }

  private renderBox(item: ProcessThinkingSlotEpisode, slot: number): TemplateResult {
    // Each light-DOM slot needs its own target, even when panes repeat the same episode.
    const bodyId = `pinkie-thought-${this.boxId}-${slot}`;
    const { typing } = item;
    const id = this.itemId(typing);
    const explicitlyOpen = this.opened.has(id);
    const open = typing.live || explicitlyOpen;
    // Only hide the text: the scrolling body can itself have keyboard focus.
    const hidden = open ? nothing : "true";
    const toggle = (): void => {
      const next = new Set(this.opened);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      this.stoppedFollowing.delete(id);
      this.opened = next;
    };
    return html`
      <div
        class="pinkie-thinking ${typing.live ? "is-live" : ""} ${typing.isTyping
          ? "is-typing"
          : ""} ${explicitlyOpen ? "is-open" : ""} ${this.entering.has(id) ? "is-entering" : ""}"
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
        <div
          class="pinkie-thinking__body"
          id=${bodyId}
          @wheel=${() => this.stoppedFollowing.add(id)}
          @touchmove=${() => this.stoppedFollowing.add(id)}
        >
          <div class="pinkie-thinking__text" aria-hidden=${hidden}>${typing.visibleText}</div>
        </div>
      </div>
    `;
  }

  override updated(): void {
    const placed = this.episodes.filter((item) => this.placedHere(item) && item.typing.visibleText);
    const bodies = this.querySelectorAll<HTMLElement>(".pinkie-thinking__body");
    placed.forEach((item, index) => {
      const id = this.itemId(item.typing);
      const changed = this.lastText.get(id) !== item.typing.visibleText;
      this.lastText.set(id, item.typing.visibleText);
      if (changed && item.typing.live && !this.opened.has(id) && !this.stoppedFollowing.has(id)) {
        const body = bodies[index];
        if (body) {
          body.scrollTop = body.scrollHeight;
        }
      }
    });
  }
}

if (!customElements.get("laolao-process-thinking")) {
  customElements.define("laolao-process-thinking", ProcessThinkingBox);
}
