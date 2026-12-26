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
import { keyed } from "lit/directives/keyed.js";
import { repeat } from "lit/directives/repeat.js";
import type { ChatViewportApi } from "../chat-viewport.ts";
import { scheduleProcessCardConfetti } from "../process-card-confetti.ts";
import { claimProcessCardCompletion } from "../process-card-controller.ts";
import { processStickerPath, type ProcessState } from "../process-card-helpers.ts";

export type ProcessStatusPillView = {
  state: ProcessState | "";
  phrase: string;
  time: string;
};

type VisibleView = ProcessStatusPillView & { state: ProcessState };
type Sticker = { id: number; state: ProcessState; phase: "entering" | "current" | "outgoing" };

export class ProcessStatusPill extends LitElement {
  @property({ attribute: false }) view: ProcessStatusPillView | null = null;
  private stopConfetti: (() => void) | null = null;
  private confettiKey = "";
  private displayed: VisibleView | null = null;
  private cardKey: string | null = null;
  private gone = false;
  private stickers: Sticker[] = [];
  private stickerSeq = 0;
  private presentationEpoch = 0;
  private pillTimer: number | null = null;
  private exitTimers = new Map<number, number>();
  private enterFrames = new Map<number, number>();

  private clearPresentation(): void {
    this.presentationEpoch += 1;
    const win = this.ownerDocument.defaultView;
    if (this.pillTimer !== null) {
      win?.clearTimeout(this.pillTimer);
      this.pillTimer = null;
    }
    for (const timer of this.exitTimers.values()) {
      win?.clearTimeout(timer);
    }
    this.exitTimers.clear();
    for (const frame of this.enterFrames.values()) {
      win?.cancelAnimationFrame(frame);
    }
    this.enterFrames.clear();
    this.displayed = null;
    this.gone = false;
    this.stickers = [];
  }

  private changeSticker(state: ProcessState): void {
    const win = this.ownerDocument.defaultView;
    const previous = this.stickers.find((item) => item.phase !== "outgoing");
    if (previous && win) {
      const frame = this.enterFrames.get(previous.id);
      if (frame !== undefined) {
        win.cancelAnimationFrame(frame);
        this.enterFrames.delete(previous.id);
      }
      previous.phase = "outgoing";
      this.exitTimers.set(
        previous.id,
        win.setTimeout(() => {
          if (!this.exitTimers.delete(previous.id)) {
            return;
          }
          this.stickers = this.stickers.filter((item) => item.id !== previous.id);
          this.requestUpdate();
        }, 380),
      );
    }
    const sticker: Sticker = {
      id: ++this.stickerSeq,
      state,
      phase: win ? "entering" : "current",
    };
    this.stickers.push(sticker);
    if (win) {
      this.enterFrames.set(
        sticker.id,
        win.requestAnimationFrame(() => {
          if (!this.enterFrames.delete(sticker.id)) {
            return;
          }
          sticker.phase = "current";
          this.requestUpdate();
        }),
      );
    }
  }

  override willUpdate(): void {
    const key = this.dataset.pinkieStatus ?? "";
    if (key !== this.cardKey) {
      this.clearPresentation();
      this.cardKey = key;
    }
    const view = this.view;
    if (!view?.state) {
      if (!this.displayed || this.gone) {
        return;
      }
      const win = this.ownerDocument.defaultView;
      if (!win) {
        this.clearPresentation();
        return;
      }
      // Keep the old content and layout until the original 450ms exit has
      // finished. Reduced motion disables the CSS, not the layout lifetime.
      this.gone = true;
      const epoch = this.presentationEpoch;
      this.pillTimer = win.setTimeout(() => {
        const removePill = () => {
          // An asynchronous compatibility viewport must not remove a new pill
          // when the same slot has already been rebound or activated again.
          if (
            !this.isConnected ||
            this.presentationEpoch !== epoch ||
            !this.gone ||
            this.view?.state ||
            (this.dataset.pinkieStatus ?? "") !== key
          ) {
            return this.updateComplete;
          }
          this.clearPresentation();
          this.requestUpdate();
          return this.updateComplete;
        };
        const viewport = (win as Window & { __pinkieChatViewport?: ChatViewportApi })[
          "__pinkieChatViewport"
        ];
        // Like the legacy slot, removing its height must not move the reader.
        if (viewport?.preserve) {
          void viewport.preserve(this.closest("openclaw-chat-pane"), removePill);
        } else {
          void removePill();
        }
      }, 450);
      return;
    }
    // A new active status must never be removed by a retiring pill's timer.
    if (this.gone) {
      this.clearPresentation();
    }
    if (this.displayed?.state !== view.state) {
      this.changeSticker(view.state);
    }
    this.displayed = { ...view, state: view.state };
  }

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

  override connectedCallback(): void {
    super.connectedCallback();
    this.requestUpdate();
  }

  override disconnectedCallback(): void {
    this.clearPresentation();
    this.cardKey = null;
    this.stopConfetti?.();
    this.stopConfetti = null;
    this.confettiKey = "";
    super.disconnectedCallback();
  }

  override createRenderRoot() {
    return this;
  }

  override render(): TemplateResult | typeof nothing {
    const view = this.displayed;
    if (!view) {
      return nothing;
    }
    const { state, phrase, time } = view;
    const shimmer = state !== "done" && state !== "oops";
    return html`${keyed(
      this.presentationEpoch,
      html`<div class="pinkie-status-pill${this.gone ? " is-gone" : ""}" data-state=${state}>
        <span class="pinkie-status__face">
          ${repeat(
            this.stickers,
            (sticker) => sticker.id,
            (sticker) => html`<img
              class=${sticker.phase === "outgoing"
                ? "is-out"
                : sticker.phase === "entering"
                  ? "is-current is-in"
                  : "is-current"}
              src=${processStickerPath(sticker.state)}
              alt=""
            />`,
          )}
        </span>
        <span class="pinkie-status__phrase ${shimmer ? "is-shimmer" : ""}">${phrase}</span>
        <span class="pinkie-status__time">${time}</span>
      </div>`,
    )}`;
  }
}

if (!customElements.get("laolao-process-status")) {
  customElements.define("laolao-process-status", ProcessStatusPill);
}
