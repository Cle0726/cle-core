/**
 * K6-12d native process-card status pill Lit component.
 *
 * Renders the "碧琪的工作过程" status pill (sticker + phrase + elapsed time)
 * declaratively from a `ProcessCardSnapshot` supplied by `ProcessCardController`.
 * Ported from the DOM-mutating `renderStatus()` in the legacy
 * `laolao-process-card.js` injection: no DOM observers, no window globals, no
 * imperative node surgery. Completion confetti is owned by the rendered
 * active native card; the controller claims each successful run only once.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";
import { property } from "lit/decorators.js";
import { scheduleProcessCardConfetti } from "../process-card-confetti.ts";
import { claimProcessCardCompletion } from "../process-card-controller.ts";
import { processStickerPath, type ProcessState } from "../process-card-helpers.ts";

export type ProcessStatusPillView = {
  state: ProcessState | "";
  phrase: string;
  time: string;
};

export class ProcessStatusPill extends LitElement {
  @property({ attribute: false }) view: ProcessStatusPillView | null = null;
  private stopConfetti: (() => void) | null = null;
  private confettiKey = "";

  override updated(): void {
    const cardKey = this.dataset.pinkieStatus ?? "";
    if (this.view?.state !== "done" || !cardKey || this.confettiKey !== cardKey) {
      this.stopConfetti?.();
      this.stopConfetti = null;
      this.confettiKey = "";
    }
    if (this.view?.state !== "done" || !cardKey) {
      return;
    }
    const anchor = this.querySelector(".pinkie-status__face");
    const ownsCompletion = anchor && claimProcessCardCompletion(cardKey);
    if (!anchor || !ownsCompletion) {
      return;
    }
    this.stopConfetti?.();
    this.confettiKey = cardKey;
    this.stopConfetti = scheduleProcessCardConfetti(
      anchor,
      () =>
        this.view?.state === "done" && this.dataset.pinkieStatus === cardKey && ownsCompletion(),
    );
  }

  override disconnectedCallback(): void {
    this.stopConfetti?.();
    this.stopConfetti = null;
    this.confettiKey = "";
    super.disconnectedCallback();
  }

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
