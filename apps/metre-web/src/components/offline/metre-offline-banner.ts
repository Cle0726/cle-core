// Offline/reconnecting banner + write-guard surfacing for the host (K8-3-FRONTEND-DESIGN.md
// §5.3 scenario 11 `mw-offline-recover`): a connection banner with a retry countdown and
// manual-retry button, and a list of voice parts annotated with whether each was playing
// right before the gateway dropped. All decision/projection logic lives in
// `../../state/connection-state.ts`; this component only renders that model and forwards the
// manual-retry intent as a `CustomEvent`, so it stays a thin, declarative view and the
// branching stays unit-testable without a DOM.
//
// Scope note: this file and its sibling state module are the full extent of this PR. It is
// intentionally not wired into `metre-app.ts` or any other K8-3 surface -- that integration
// lands with later K8-3 pane work once the thread-store projection (PR-2) is in place.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import {
  canManualRetry,
  isBannerVisible,
  secondsUntilRetry,
  type ConnectionModel,
  type VoicePartDisconnectView,
} from "../../state/connection-state.js";

export interface RetryRequestedEventDetail {
  readonly attempt: number;
}

const STATUS_LABEL: Readonly<Record<ConnectionModel["status"], string>> = {
  online: "已连接",
  reconnecting: "重连中",
  offline: "已断线",
};

@customElement("metre-offline-banner")
export class MetreOfflineBanner extends LitElement {
  @property({ attribute: false }) model: ConnectionModel = {
    status: "online",
    attempt: 0,
    nextRetryAt: null,
  };

  /** Voice parts to annotate with their pre-disconnect playback state; empty when the host has none to show here. */
  @property({ attribute: false }) voiceParts: readonly VoicePartDisconnectView[] = [];

  /** Caller-supplied clock so the countdown is deterministic in tests; defaults to wall-clock time. */
  @property({ attribute: false }) now: () => number = () => Date.now();

  static override styles = css`
    :host {
      display: block;
      font-family: var(--metre-sans);
      color: var(--metre-text);
    }
    .banner {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
      box-sizing: border-box;
      padding: 8px 12px;
      border-bottom: 1px solid var(--metre-line);
      background: var(--metre-sidebar);
      color: var(--metre-text);
      transition: opacity var(--motion-fast, 160ms) ease;
    }
    .banner[data-status="offline"] {
      box-shadow: inset 0 -2px 0 var(--metre-danger);
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      flex-shrink: 0;
      background: var(--metre-muted);
    }
    .banner[data-status="offline"] .dot {
      background: var(--metre-danger);
    }
    .banner[data-status="reconnecting"] .dot {
      background: var(--metre-accent);
    }
    .message {
      flex: 1 0 auto;
      color: var(--metre-text);
    }
    .countdown {
      color: var(--metre-muted);
      font-size: 0.9em;
    }
    .retry-button {
      font: inherit;
      white-space: nowrap;
      margin-inline-start: auto;
      border: 1px solid var(--metre-line);
      background: var(--metre-card);
      color: var(--metre-text);
      border-radius: 999px;
      padding: 4px 12px;
      cursor: pointer;
      transition:
        border-color var(--motion-fast, 160ms) ease,
        background-color var(--motion-fast, 160ms) ease,
        color var(--motion-fast, 160ms) ease;
    }
    .retry-button:disabled {
      cursor: not-allowed;
      color: var(--metre-muted);
      opacity: 0.6;
    }
    .retry-button:not(:disabled):hover {
      background: var(--metre-accent-soft);
      border-color: var(--metre-accent);
      color: var(--metre-accent);
    }
    .retry-button:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: 2px;
    }
    .voice-parts {
      list-style: none;
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin: 0;
      padding: 0;
    }
    .voice-part {
      font-size: 0.85em;
      overflow-wrap: anywhere;
      color: var(--metre-muted);
      background: var(--metre-card);
      border: 1px solid var(--metre-line);
      border-radius: 1em;
      padding: 2px 8px;
    }
    .voice-part[data-was-playing="true"] {
      color: var(--metre-accent);
      background: var(--metre-accent-soft);
      border-color: var(--metre-accent);
    }
  `;

  private handleRetryClick(): void {
    if (!canManualRetry(this.model)) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent<RetryRequestedEventDetail>("retry-requested", {
        detail: { attempt: this.model.attempt },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private renderCountdown(): TemplateResult | typeof nothing {
    const seconds = secondsUntilRetry(this.model, this.now());
    if (seconds === null) {
      return nothing;
    }
    return html`<span class="countdown" aria-live="polite">${seconds} 秒后重试</span>`;
  }

  private renderVoiceParts(): TemplateResult | typeof nothing {
    if (this.voiceParts.length === 0) {
      return nothing;
    }
    return html`
      <ul class="voice-parts" aria-label="声部断线前在奏状态">
        ${this.voiceParts.map(
          (part) => html`
            <li class="voice-part" data-was-playing=${part.wasPlayingBeforeDisconnect}>
              ${part.label}${part.wasPlayingBeforeDisconnect ? html` · 断线前在奏` : nothing}
            </li>
          `,
        )}
      </ul>
    `;
  }

  override render(): TemplateResult | typeof nothing {
    if (!isBannerVisible(this.model)) {
      return nothing;
    }
    return html`
      <div class="banner" data-status=${this.model.status} role="status">
        <span class="dot" aria-hidden="true"></span>
        <span class="message">${STATUS_LABEL[this.model.status]}</span>
        ${this.renderCountdown()}
        <button
          type="button"
          class="retry-button"
          ?disabled=${!canManualRetry(this.model)}
          @click=${() => this.handleRetryClick()}
        >
          立即重试
        </button>
      </div>
      ${this.renderVoiceParts()}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-offline-banner": MetreOfflineBanner;
  }
}
