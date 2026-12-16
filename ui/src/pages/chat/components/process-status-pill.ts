/**
 * K6-12d native process-card status pill Lit component.
 *
 * Renders the "碧琪的工作过程" status pill (sticker + phrase + elapsed time)
 * declaratively from a `ProcessCardSnapshot` supplied by `ProcessCardController`.
 * Ported from the DOM-mutating `renderStatus()` in the legacy
 * `laolao-process-card.js` injection: no DOM observers, no window globals, no
 * imperative node surgery. The crossfade between stickers and the confetti
 * burst on "done" are intentionally not reproduced here (animation-only
 * flourishes out of scope for this pass); the sticker, phrase and timer
 * content matches the legacy injection exactly.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";
import { property } from "lit/decorators.js";
import { processStickerPath, type ProcessState } from "../process-card-helpers.ts";

export type ProcessStatusPillView = {
  state: ProcessState | "";
  phrase: string;
  time: string;
};

export class ProcessStatusPill extends LitElement {
  @property({ attribute: false }) view: ProcessStatusPillView | null = null;

  override createRenderRoot() {
    return this;
  }

  override render(): TemplateResult | typeof nothing {
    const view = this.view;
    if (!view || !view.state) {
      return nothing;
    }
    const { state, phrase, time } = view;
    const shimmer = state !== "done" && state !== "oops";
    return html`
      <div class="pinkie-status-pill" data-state=${state}>
        <span class="pinkie-status__face">
          <img class="is-current" src=${processStickerPath(state)} alt="" />
        </span>
        <span class="pinkie-status__phrase ${shimmer ? "is-shimmer" : ""}">${phrase}</span>
        <span class="pinkie-status__time">${time}</span>
      </div>
    `;
  }
}

if (!customElements.get("laolao-process-status")) {
  customElements.define("laolao-process-status", ProcessStatusPill);
}
