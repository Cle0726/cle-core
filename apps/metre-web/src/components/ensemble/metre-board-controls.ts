import { LitElement, css, html, type PropertyValues } from "lit";
import { customElement, property } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import {
  BOARD_CONTROL_BUTTON_IDS,
  BoardActionsController,
  type BoardActionsState,
} from "../../controllers/board-actions-controller";

export interface BoardControlVoice {
  readonly threadId: string;
  readonly title: string;
  readonly external: boolean;
  readonly running: boolean;
}

/** Use the displayed title, not the thread ID used as an upstream fallback. */
function voiceLabelTitle(voice: BoardControlVoice): string {
  const title = voice.title.trim();
  if (!title || title === voice.threadId) {
    return "";
  }
  const characters = Array.from(title);
  return characters.length > 80 ? `${characters.slice(0, 79).join("")}…` : title;
}

@customElement("metre-board-controls")
export class MetreBoardControls extends LitElement {
  static override styles = css`
    :host {
      display: block;
      font-family: inherit;
      color: var(--metre-text);
    }

    .board {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      background: var(--metre-card);
      border: 1px solid var(--metre-line);
      border-radius: 0.75rem;
      padding: 1rem;
    }

    .header-row {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }

    .voice-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem;
      background: var(--metre-surface-2);
      border: 1px solid var(--metre-line);
      border-radius: 0.5rem;
      padding: 0.5rem 0.75rem;
    }

    .voice-title {
      color: var(--metre-text);
      font-weight: 600;
      margin-right: auto;
    }

    .voice-input {
      flex: 1 1 10rem;
      min-width: 6rem;
      border: 1px solid var(--metre-line);
      border-radius: 0.375rem;
      background: var(--metre-surface-2);
      color: var(--metre-text);
      padding: 0.35rem 0.5rem;
    }

    button {
      border: 1px solid var(--metre-line);
      border-radius: 0.375rem;
      background: var(--metre-surface-2);
      color: var(--metre-text);
      padding: 0.35rem 0.75rem;
      cursor: pointer;
    }

    button:hover:not(:disabled) {
      border-color: var(--metre-accent);
    }

    button:focus-visible {
      outline: 2px solid var(--metre-accent);
      outline-offset: 2px;
    }

    button:disabled {
      cursor: not-allowed;
      color: var(--metre-muted);
      border-color: var(--metre-line);
      background: var(--metre-surface-2);
    }

    button[data-contract-btn="board-stop-all"] {
      border-color: var(--metre-danger);
      color: var(--metre-danger);
    }

    button[data-contract-btn="voice-stop"] {
      border-color: var(--metre-danger);
      color: var(--metre-danger);
    }

    button[data-contract-btn="board-pause"][aria-pressed="true"] {
      background: var(--metre-accent-soft);
      border-color: var(--metre-accent);
    }

    .disabled-notice {
      color: var(--metre-muted);
      font-size: 0.875rem;
    }

    .inline-error {
      color: var(--metre-danger);
      font-size: 0.875rem;
    }
  `;

  @property({ attribute: false })
  controller: BoardActionsController | null = null;

  @property({ attribute: false })
  voices: readonly BoardControlVoice[] = [];

  @property({ type: Boolean })
  connected = true;

  @property({ type: Boolean })
  locked = false;

  @property({ type: Boolean })
  paused = false;

  @property({ attribute: false })
  inlineError: string | null = null;

  @property({ attribute: false })
  draftByThread: Readonly<Record<string, string>> = {};

  private unsubscribe: (() => void) | null = null;
  private restoreVoiceFocus: string | null = null;

  override willUpdate(changedProperties: PropertyValues): void {
    if (changedProperties.has("controller")) {
      this.unsubscribe?.();
      this.unsubscribe = null;
    }
    if (this.isConnected && this.controller && !this.unsubscribe) {
      const sync = (state: BoardActionsState) => {
        this.connected = state.connected;
        this.locked = state.locked;
        this.paused = state.paused;
        this.inlineError = state.inlineError;
      };
      sync(this.controller.getSnapshot());
      this.unsubscribe = this.controller.subscribe(sync);
    }

    if (!changedProperties.has("voices")) {
      return;
    }
    const active = this.shadowRoot?.activeElement;
    const threadId = active?.matches('[data-contract-btn="voice-stop"]')
      ? active.closest<HTMLElement>(".voice-row")?.dataset.threadId
      : undefined;
    if (threadId && this.voices.some((voice) => voice.threadId === threadId && !voice.running)) {
      this.restoreVoiceFocus = threadId;
    }
  }

  override updated(): void {
    const restore = this.restoreVoiceFocus;
    this.restoreVoiceFocus = null;
    const active = this.ownerDocument.activeElement;
    const root = this.getRootNode();
    const stillOnHost = (root instanceof ShadowRoot ? root.activeElement : active) === this;
    if (
      restore &&
      !this.shadowRoot?.activeElement &&
      (!active || active === this.ownerDocument.body || stillOnHost)
    ) {
      const row = [...this.renderRoot.querySelectorAll<HTMLElement>(".voice-row")].find(
        (voiceRow) => voiceRow.dataset.threadId === restore,
      );
      row?.querySelector<HTMLButtonElement>('[data-contract-btn="voice-open"]')?.focus({
        preventScroll: true,
      });
    }
  }

  override connectedCallback(): void {
    super.connectedCallback();
    // Reattaching the same instance does not mark its controller as changed.
    this.requestUpdate();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  override render() {
    const writeDisabled = !this.connected || this.locked;

    return html`
      <div class="board">
        ${this.inlineError
          ? html`<p class="inline-error" role="alert">${this.inlineError}</p>`
          : null}
        ${writeDisabled
          ? html`<p class="disabled-notice">
              ${!this.connected
                ? "当前未连接网关，无法执行总谱操作"
                : "Metre 已锁定，解锁后才能执行总谱操作"}
            </p>`
          : null}
        <div class="header-row">
          <button
            type="button"
            data-contract-btn=${BOARD_CONTROL_BUTTON_IDS[0]}
            aria-pressed=${this.paused ? "true" : "false"}
            ?disabled=${writeDisabled}
            @click=${this.handlePauseClick}
          >
            暂停分谱
          </button>
          <button
            type="button"
            data-contract-btn=${BOARD_CONTROL_BUTTON_IDS[1]}
            ?disabled=${writeDisabled}
            @click=${this.handleStopAllClick}
          >
            全体收住
          </button>
          <button
            type="button"
            data-contract-btn=${BOARD_CONTROL_BUTTON_IDS[2]}
            ?disabled=${writeDisabled}
            @click=${this.handleResumeClick}
          >
            接着奏
          </button>
          <button
            type="button"
            data-contract-btn=${BOARD_CONTROL_BUTTON_IDS[3]}
            @click=${this.handleRefreshClick}
          >
            刷新总谱
          </button>
        </div>
        ${repeat(this.voices, (voice) => voice.threadId, (voice) => this.renderVoiceRow(voice, writeDisabled))}
      </div>
    `;
  }

  private renderVoiceRow(voice: BoardControlVoice, writeDisabled: boolean) {
    const draft = this.draftByThread[voice.threadId] ?? "";
    const name = voiceLabelTitle(voice);
    const messageLabel = name ? `给 ${name} 发消息` : "给声部发消息";

    return html`
      <div class="voice-row" data-thread-id=${voice.threadId}>
        <span class="voice-title">${voice.title}</span>
        <button
          type="button"
          data-contract-btn=${BOARD_CONTROL_BUTTON_IDS[4]}
          aria-label=${`打开 ${name || "声部"}`}
          @click=${() => this.handleOpenVoiceClick(voice)}
        >
          打开
        </button>
        ${voice.running
          ? html`<button
              type="button"
              data-contract-btn=${BOARD_CONTROL_BUTTON_IDS[5]}
              aria-label=${`停止 ${name || "声部"}`}
              ?disabled=${writeDisabled}
              @click=${() => this.handleStopVoiceClick(voice)}
            >
              停止
            </button>`
          : null}
        <input
          class="voice-input"
          aria-label=${messageLabel}
          type="text"
          .value=${draft}
          ?disabled=${writeDisabled}
          @input=${(event: Event) => this.handleDraftInput(voice.threadId, event)}
        />
        <button
          type="button"
          data-contract-btn=${BOARD_CONTROL_BUTTON_IDS[6]}
          aria-label=${messageLabel}
          ?disabled=${writeDisabled}
          @click=${() => this.handleSendVoiceClick(voice)}
        >
          发消息
        </button>
      </div>
    `;
  }

  private handlePauseClick(): void {
    void this.controller?.pause();
  }

  private handleStopAllClick(): void {
    void this.controller?.stopAll();
  }

  private handleResumeClick(): void {
    void this.controller?.resume();
  }

  private handleRefreshClick(): void {
    void this.controller?.refresh();
  }

  private handleOpenVoiceClick(voice: BoardControlVoice): void {
    this.dispatchEvent(
      new CustomEvent("metre-board-open-voice", {
        bubbles: true,
        composed: true,
        detail: { threadId: voice.threadId },
      }),
    );
  }

  private handleStopVoiceClick({ threadId, external }: BoardControlVoice): void {
    // A snapshot can finish, replace or remove the voice before Lit rerenders this button.
    const voice = this.voices.find((row) => row.threadId === threadId);
    if (voice?.running && voice.external === external) {
      void this.controller?.stopVoice({ threadId, external: voice.external });
    }
  }

  private handleSendVoiceClick(voice: BoardControlVoice): void {
    // A stale click must not send the draft to a removed voice or a different engine.
    if (!this.voices.some((row) => row.threadId === voice.threadId && row.external === voice.external)) {
      return;
    }
    const text = this.draftByThread[voice.threadId] ?? "";
    void this.controller?.sendToVoice({ threadId: voice.threadId, external: voice.external }, text);
  }

  private handleDraftInput(threadId: string, event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.draftByThread = { ...this.draftByThread, [threadId]: value };
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "metre-board-controls": MetreBoardControls;
  }
}
