// Renders a single timeline turn-item (K8-3 PR-2, rich wiring PR).
//
// Three structurally distinct item shapes come out of state/thread-store.ts:
//  - session_replaced -> a labeled divider banner;
//  - continuation_wake -> a small inline hint;
//  - event            -> everything else, labeled by its `kind` and then
//    rendered either by a dedicated rich component (agent_thinking ->
//    <metre-thinking-block>, tool_call -> <metre-tool-card>,
//    command_output.delta -> <metre-code-block>) or, for every other kind,
//    the original compact, read-only JSON/string view of the envelope
//    payload. The payload shape for most agent-stream kinds
//    (agent_item/agent_patch/...) is not yet pinned down by the gateway
//    contract (see thread-events-gateway-bridge.ts), so the fallback path
//    intentionally never assumes specific payload fields beyond what
//    rpc-types.ts guarantees -- same forward-compatibility rule as the
//    projection layer upstream. The three dedicated kinds route through a
//    normalizer (below) that accepts either a plain string payload (the
//    scenario/fixture shape) or a structured object payload (the real
//    gateway shape) -- never throws, never assumes more than it checks.
//
// Visual parity pass (1:1 chat-bubble rebuild): the `.kind` label is kept in
// the DOM for every event (tests assert its text unconditionally) but is
// visually hidden via `.sr-only` for conversational bubbles (assistant /
// user / agent_item) -- the real baseline shows no debug label over chat
// bubbles, and screen readers still get it. Non-conversational kinds
// (thinking/tool/code/fallback JSON) keep their visible label unchanged.

import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { keyed } from "lit/directives/keyed.js";
import type { ThreadTurnItem } from "../../state/thread-store.js";
import "../thinking/metre-thinking-block.js";
import "../tool-cards/metre-tool-card.js";
import "../code-block/metre-code-block.js";
import {
  parseApprovalPayload,
  parseBackgroundPayload,
  parseErrorPayload,
  parseLifecyclePayload,
  parsePatchPayload,
  parsePlanPayload,
  parseSubagentPayload,
  patchStatusLabelZh,
  planStepStatusGlyph,
  planStepStatusLabelZh,
} from "./turn-item-formatters.js";
import type { SubagentStopDetail } from "./subagent-stop.js";

const EVENT_KIND_LABELS: Readonly<Record<string, string>> = Object.freeze({
  assistant_message: "消息",
  user_message: "你",
  tool_call: "工具调用",
  agent_item: "条目",
  agent_thinking: "思考",
  "command_output.delta": "命令输出",
  agent_patch: "改文件",
  agent_error: "出错",
  agent_lifecycle: "状态",
  lifecycle: "状态",
  "run.started": "状态",
  "run.completed": "状态",
  "run.aborted": "状态",
  "run.failed": "状态",
  turn_completed: "状态",
  turn_failed: "状态",
  session_closed: "状态",
  "plan.updated": "计划",
  approval_request: "审批",
  pending_request: "审批",
  "subagent.updated": "子会话",
  "subagent.started": "子会话",
  "subagent.completed": "子会话",
  "subagent.failed": "子会话",
  subagent_spawn: "子会话",
  subagent_report: "子会话",
  background_work: "后台任务",
  continuation_cancelled: "后台任务",
});

/** Unknown envelopes remain in the stream but have no timeline presentation. */
export function isVisibleTurnItem(item: ThreadTurnItem): boolean {
  return item.type !== "event" || Object.hasOwn(EVENT_KIND_LABELS, item.kind);
}

const LIFECYCLE_KINDS: ReadonlySet<string> = new Set([
  "agent_lifecycle",
  "lifecycle",
  "run.started",
  "run.completed",
  "run.aborted",
  "run.failed",
  "turn_completed",
  "turn_failed",
  "session_closed",
]);

const SUBAGENT_KINDS: ReadonlySet<string> = new Set([
  "subagent.updated",
  "subagent.started",
  "subagent.completed",
  "subagent.failed",
  "subagent_spawn",
  "subagent_report",
]);

export interface ReadableTurnMessage {
  readonly label: string;
  readonly text: string;
  readonly role: "user" | "assistant" | null;
}

const CONVERSATIONAL_KINDS = new Set(["assistant_message", "user_message", "agent_item"]);

function readMessageContent(value: unknown): string | null {
  if (typeof value === "string") {
    return value;
  }
  const blocks = Array.isArray(value) ? value : [value];
  const text = blocks
    .map((block: unknown) =>
      isRecord(block) && block.type === "text" ? (readOptionalString(block, "text") ?? "") : "",
    )
    .join("");
  return text || null;
}

/**
 * Extracts clean prose message text and speaker label for conversational turn
 * events (`assistant_message`, `user_message`, `agent_item`) so real structured
 * gateway payloads (`{ role, text, model }`) render as human-readable chat
 * content instead of raw JSON `<pre>` blocks. Returns `null` for non-chat
 * kinds or payloads lacking a readable text field so unknown shapes keep their
 * safe fallback.
 */
export function extractReadableMessage(
  kind: string,
  payload: unknown,
): ReadableTurnMessage | null {
  if (!CONVERSATIONAL_KINDS.has(kind)) {
    return null;
  }
  if (typeof payload === "string") {
    if (payload.length === 0) {
      return null;
    }
    const role = kind === "user_message" ? "user" : kind === "assistant_message" ? "assistant" : null;
    return { label: describeEventKind(kind), text: payload, role };
  }
  if (!isRecord(payload)) {
    return null;
  }
  const nested = isRecord(payload.data) ? payload.data : null;
  const text =
    readOptionalString(payload, "text") ??
    readMessageContent(payload.content) ??
    readOptionalString(payload, "message") ??
    readOptionalString(payload, "delta") ??
    (nested
      ? (readOptionalString(nested, "text") ??
        readMessageContent(nested.content) ??
        readOptionalString(nested, "message") ??
        readOptionalString(nested, "delta"))
      : null);
  if (!text || text.length === 0) {
    return null;
  }
  const rawRole = readOptionalString(payload, "role") ?? (nested ? readOptionalString(nested, "role") : null);
  const role: "user" | "assistant" | null =
    rawRole === "user" || kind === "user_message"
      ? "user"
      : rawRole === "assistant" || kind === "assistant_message"
        ? "assistant"
        : null;
  const label = role === "user" ? "你" : role === "assistant" ? "回复" : describeEventKind(kind);
  return { label, text, role };
}

/** Human-readable label for an event kind. Falls back to the raw kind string. */
export function describeEventKind(kind: string): string {
  return EVENT_KIND_LABELS[kind] ?? kind;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Normalizes an `agent_thinking` event payload for `<metre-thinking-block>`.
 * A plain string payload (the scenario/fixture summary shape) is wrapped as
 * `{ text }` so the block's own defensive payload reader has a field to
 * find; a structured object payload (the real gateway shape) passes
 * through unchanged when already readable, with a fallback for legacy
 * `thinking` text. Never throws.
 */
export function normalizeThinkingPayload(payload: unknown): unknown {
  if (typeof payload === "string") {
    return payload.length > 0 ? { text: payload } : payload;
  }
  if (!isRecord(payload)) {
    return payload;
  }
  const normalized =
    isRecord(payload.data) && payload.text === undefined ? { ...payload, ...payload.data } : payload;
  if (
    typeof normalized.text !== "string" &&
    typeof normalized.summary !== "string" &&
    typeof normalized.thinking === "string"
  ) {
    return { ...normalized, text: normalized.thinking };
  }
  return normalized;
}

/**
 * Normalizes a `tool_call` event payload for `<metre-tool-card>`. A plain
 * string payload is wrapped as `{ name }` so the card's title and kind
 * classification have something to read; a structured object payload
 * passes through unchanged. Never throws.
 */
export function normalizeToolCardPayload(payload: unknown): unknown {
  if (typeof payload === "string") {
    return payload.length > 0 ? { name: payload } : payload;
  }
  if (isRecord(payload) && isRecord(payload.data) && payload.name === undefined && payload.toolName === undefined) {
    return { ...payload, ...payload.data };
  }
  return payload;
}

export interface NormalizedCodeBlockPayload {
  readonly code: string;
  readonly language: string | null;
}

function readOptionalString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

/**
 * Normalizes a `command_output.delta` event payload into
 * `<metre-code-block>`'s `code`/`language` properties. A plain string
 * payload becomes the code text verbatim with no language hint; a
 * structured object payload is read defensively for its first present
 * text-shaped field (`code`, `text`, `output`, `stdout`, `stderr`, in that
 * order) and an optional `language` field. Never throws; a missing or
 * unrecognized shape clamps to an empty block rather than a crash.
 */
export function normalizeCodeBlockPayload(payload: unknown): NormalizedCodeBlockPayload {
  if (typeof payload === "string") {
    return { code: payload, language: null };
  }
  if (!isRecord(payload)) {
    return { code: "", language: null };
  }
  const nested = isRecord(payload.data) ? payload.data : null;
  const code =
    readOptionalString(payload, "code") ??
    readOptionalString(payload, "text") ??
    readOptionalString(payload, "output") ??
    readOptionalString(payload, "stdout") ??
    readOptionalString(payload, "stderr") ??
    (nested
      ? (readOptionalString(nested, "code") ??
        readOptionalString(nested, "text") ??
        readOptionalString(nested, "output") ??
        readOptionalString(nested, "stdout") ??
        readOptionalString(nested, "stderr"))
      : null) ??
    readOptionalString(payload, "delta") ??
    (nested ? readOptionalString(nested, "delta") : null) ??
    "";
  return {
    code,
    language:
      readOptionalString(payload, "language") ??
      (nested ? readOptionalString(nested, "language") : null),
  };
}

/** Fired (bubbles, composed) when a message's pin button is pressed. */
export const TURN_PIN_TOGGLE_EVENT = "metre-turn-pin-toggle";

export interface TurnPinToggleDetail {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
}

@customElement("metre-turn-item")
export class MetreTurnItem extends LitElement {
  @property({ attribute: false }) item!: ThreadTurnItem;
  /** Stable pin id for a conversational message; empty means no pin button. */
  @property({ attribute: false }) pinId = "";
  @property({ attribute: false }) pinned = false;

  @state() private pinFlash = false;
  /** A metre.subagent.stop request from this card is in flight. */
  @state() private stopBusy = false;
  /** Why the last stop did not take effect; null after a successful stop. */
  @state() private stopNotice: string | null = null;

  private stopTarget: string | null = null;
  private stopGeneration = 0;

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (!changed.has("item")) {
      return;
    }
    const item = this.item;
    const card = item?.type === "event" && SUBAGENT_KINDS.has(item.kind)
      ? parseSubagentPayload(item.kind, item.envelope.payload)
      : null;
    const target = card?.stopThreadId && (card.phase === "started" || card.phase === "running")
      ? JSON.stringify([item.threadId, card.stopThreadId])
      : null;
    if (target !== this.stopTarget) {
      this.stopTarget = target;
      this.stopGeneration += 1;
      this.stopBusy = false;
      this.stopNotice = null;
    }
  }

  /** Focus this message's pin button (used after the last pin is removed from the bar). */
  focusPinButton(): void {
    this.renderRoot.querySelector<HTMLButtonElement>(".pin")?.focus({ preventScroll: true });
  }

  /** Briefly highlight this message after jumping to it from the pinned list. */
  flashPin(): void {
    this.pinFlash = false;
    void this.updateComplete.then(() => {
      this.pinFlash = true;
    });
  }

  static override styles = css`
    :host {
      display: block;
      padding: 4px 0;
    }
    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
      border: 0;
    }
    .banner {
      display: flex;
      align-items: baseline;
      gap: 8px;
      padding: 8px 12px;
      border-radius: 6px;
      background: var(--metre-accent-soft);
      color: var(--metre-text);
    }
    .banner .label {
      font-weight: 600;
      color: var(--metre-accent);
    }
    .hint {
      display: flex;
      align-items: baseline;
      gap: 6px;
      color: var(--metre-muted);
      font-size: 13px;
    }
    .event {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .event .kind {
      font-size: 12px;
      color: var(--metre-muted);
    }
    .event pre {
      margin: 0;
      font-family: var(--metre-mono);
      font-size: 12px;
      white-space: pre-wrap;
      word-break: break-word;
      color: var(--metre-text);
    }
    .message-body {
      margin: 0;
      font-family: var(--metre-sans);
      font-size: 15px;
      line-height: 1.7;
      white-space: pre-wrap;
      word-break: break-word;
      color: var(--metre-text);
      max-width: 100%;
      background: transparent;
      border: none;
      padding: 4px 0;
    }
    .message-body--user {
      align-self: flex-end;
      margin-left: auto;
      width: fit-content;
      max-width: min(85%, 600px);
      padding: 9px 16px;
      border-radius: 14px;
      background: var(--metre-sidebar-active);
      border: none;
    }
    .event:has(.message-body--user) {
      align-items: flex-end;
    }
    .pin-footer {
      display: flex;
    }
    .pin {
      margin-left: -5px;
      padding: 0 5px;
      min-height: 22px;
      border: 0;
      border-radius: 3px;
      background: transparent;
      color: var(--metre-muted);
      font: 11px/1.2 var(--metre-sans);
      cursor: pointer;
      opacity: 0;
    }
    :host(:hover) .pin,
    :host(:focus-within) .pin,
    .pin[aria-pressed="true"] {
      opacity: 1;
    }
    .pin[aria-pressed="true"] {
      color: var(--metre-accent);
    }
    .pin:is(:hover, :focus-visible) {
      background: var(--metre-sidebar-hover);
      color: var(--metre-text);
      opacity: 1;
    }
    .event.pin-flash {
      animation: pin-flash 1.2s ease-out;
    }
    @keyframes pin-flash {
      from {
        box-shadow: inset 2px 0 0 var(--metre-accent);
      }
      to {
        box-shadow: inset 2px 0 0 transparent;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .event.pin-flash {
        animation-duration: 1ms;
      }
    }
    .patch-card,
    .plan-card,
    .subagent-card,
    .error-inline {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 8px 12px;
      border-radius: 6px;
      border: 1px solid var(--metre-line);
      background: var(--metre-surface);
      color: var(--metre-text);
      font-size: 13px;
    }
    .error-inline {
      border-color: var(--metre-danger);
    }
    .error-inline__title {
      font-weight: 600;
      color: var(--metre-danger);
    }
    .error-inline__suggestion {
      color: var(--metre-muted);
      font-size: 12.5px;
    }
    .error-inline__detail {
      color: var(--metre-text);
      font-family: var(--metre-mono);
      font-size: 12px;
      word-break: break-word;
    }
    .patch-list,
    .plan-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .patch-file,
    .plan-step {
      display: flex;
      align-items: baseline;
      gap: 8px;
      font-size: 12.5px;
    }
    .patch-path {
      font-family: var(--metre-mono);
      word-break: break-all;
    }
    .patch-tag,
    .plan-progress,
    .subagent-phase {
      font-size: 11.5px;
      color: var(--metre-accent);
      font-weight: 600;
    }
    .patch-stats {
      font-family: var(--metre-mono);
      font-size: 11.5px;
      color: var(--metre-muted);
    }
    .patch-summary,
    .subagent-summary {
      color: var(--metre-muted);
      font-size: 12.5px;
    }
    .status-strip {
      display: inline-flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 6px;
      padding: 4px 10px;
      border-radius: 6px;
      border: 1px solid var(--metre-line);
      background: var(--metre-surface);
      color: var(--metre-muted);
      font-size: 12.5px;
    }
    .status-strip--fail {
      border-color: var(--metre-danger);
      color: var(--metre-danger);
    }
    .status-strip--done {
      color: var(--metre-text);
    }
    .plan-header,
    .subagent-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .subagent-actions {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .subagent-stop {
      padding: 2px 8px;
      border-radius: 6px;
      border: 1px solid var(--metre-danger, #d14343);
      background: transparent;
      color: var(--metre-danger, #d14343);
      cursor: pointer;
      font: inherit;
    }
    .subagent-stop:disabled {
      cursor: default;
      opacity: 0.6;
    }
    .subagent-stop-notice {
      color: var(--metre-danger, #d14343);
      font-size: 12.5px;
    }

    .subagent-jump {
      border: 1px solid var(--metre-line-strong);
      background: transparent;
      color: var(--metre-accent);
      border-radius: 6px;
      padding: 2px 8px;
      font-size: 12px;
      cursor: pointer;
    }
  `;

  override render(): TemplateResult {
    switch (this.item.type) {
      case "session_replaced":
        return this.renderSessionReplaced();
      case "continuation_wake":
        return this.renderContinuationWake();
      case "event":
        return this.renderEvent();
    }
  }

  private renderSessionReplaced(): TemplateResult {
    const item = this.item as Extract<ThreadTurnItem, { type: "session_replaced" }>;
    return html`
      <div class="banner" role="separator" aria-label=${item.label}>
        <span class="label">${item.label}</span>
        <span>${item.text}</span>
      </div>
    `;
  }

  private renderContinuationWake(): TemplateResult {
    const item = this.item as Extract<ThreadTurnItem, { type: "continuation_wake" }>;
    return html`
      <div class="hint" role="status">
        <span>后台任务已唤醒</span>
        ${item.jobId ? html`<span>· ${item.jobId}</span>` : nothing}
      </div>
    `;
  }

  private renderEvent(): TemplateResult {
    const item = this.item as Extract<ThreadTurnItem, { type: "event" }>;
    const readable = extractReadableMessage(item.kind, item.envelope.payload);
    const kindClass = readable?.role ? "kind sr-only" : "kind";
    return html`
      <div
        class=${this.pinFlash ? "event pin-flash" : "event"}
        @animationend=${(event: AnimationEvent) => {
          if (event.animationName === "pin-flash") {
            this.pinFlash = false;
          }
        }}
      >
        <span class=${kindClass}>${readable ? readable.label : describeEventKind(item.kind)}</span>
        ${this.renderEventBody(item, readable)}
        ${readable?.role && this.pinId
          ? keyed(JSON.stringify([item.threadId, this.pinId]), this.renderPinFooter(readable.role, readable.text))
          : nothing}
      </div>
    `;
  }

  private renderPinFooter(role: "user" | "assistant", text: string): TemplateResult {
    const on = this.pinned;
    return html`
      <div class="pin-footer">
        <button
          type="button"
          class="pin"
          aria-pressed=${String(on)}
          aria-label=${on ? "取消置顶这条" : "置顶这条"}
          @click=${() => this.emitPinToggle(role, text)}
        >${on ? "已置顶" : "置顶"}</button>
      </div>
    `;
  }

  private emitPinToggle(role: "user" | "assistant", text: string): void {
    this.dispatchEvent(
      new CustomEvent<TurnPinToggleDetail>(TURN_PIN_TOGGLE_EVENT, {
        detail: { id: this.pinId, role, text },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private renderEventBody(
    item: Extract<ThreadTurnItem, { type: "event" }>,
    readable: ReadableTurnMessage | null,
  ): TemplateResult | typeof nothing {
    switch (item.kind) {
      case "agent_thinking":
        // Replay sequence IDs are scoped to a thread, but the timeline reuses its rows.
        return html`${keyed(
          item.threadId,
          html`<metre-thinking-block
            block-id=${item.id}
            .payload=${normalizeThinkingPayload(item.envelope.payload)}
          ></metre-thinking-block>`,
        )}`;
      case "tool_call":
        // The timeline reuses row positions; keep disclosure state with this event.
        return html`${keyed(
          JSON.stringify([item.threadId, item.id]),
          html`<metre-tool-card
            .id=${item.id}
            .payload=${normalizeToolCardPayload(item.envelope.payload)}
          ></metre-tool-card>`,
        )}`;
      case "command_output.delta": {
        const { code, language } = normalizeCodeBlockPayload(item.envelope.payload);
        return html`${keyed(
          JSON.stringify([item.threadId, item.id]),
          html`<metre-code-block .code=${code} .language=${language}></metre-code-block>`,
        )}`;
      }
      case "agent_patch": {
        const parsed = parsePatchPayload(item.envelope.payload);
        if (!parsed) {
          const printable = toPrintablePayload(item.envelope.payload);
          return printable ? html`<pre>${printable}</pre>` : nothing;
        }
        return this.renderPatchCard(parsed);
      }
      case "agent_error":
        return this.renderErrorInline(item.envelope.payload);
      case "plan.updated": {
        const parsed = parsePlanPayload(item.envelope.payload);
        if (!parsed) {
          const printable = toPrintablePayload(item.envelope.payload);
          return printable ? html`<pre>${printable}</pre>` : nothing;
        }
        return this.renderPlanCard(parsed);
      }
      case "approval_request":
      case "pending_request": {
        const parsed = parseApprovalPayload(item.envelope.payload);
        if (!parsed) {
          return nothing;
        }
        return html`
          <div class="status-strip" role="status">
            <span>${parsed.statusLabelZh}</span>
            ${parsed.detail ? html`<span>· ${parsed.detail}</span>` : nothing}
          </div>
        `;
      }
      case "background_work":
      case "continuation_cancelled": {
        const parsed = parseBackgroundPayload(item.kind, item.envelope.payload);
        if (!parsed) {
          return nothing;
        }
        return html`
          <div class="hint" role="status">
            <span>${parsed.statusLabelZh}</span>
            ${parsed.jobId ? html`<span>· ${parsed.jobId}</span>` : nothing}
            ${parsed.detail ? html`<span>· ${parsed.detail}</span>` : nothing}
          </div>
        `;
      }
      default: {
        if (LIFECYCLE_KINDS.has(item.kind)) {
          return this.renderLifecycleStrip(item.kind, item.envelope.payload);
        }
        if (SUBAGENT_KINDS.has(item.kind)) {
          const parsed = parseSubagentPayload(item.kind, item.envelope.payload);
          if (parsed) {
            // Progress updates change the event id. Keep focus only while
            // the reused timeline row still controls the same child.
            return html`${keyed(
              JSON.stringify([item.threadId, parsed.childThreadId]),
              this.renderSubagentCard(parsed),
            )}`;
          }
        }
        if (readable) {
          const cls = readable.role === "user" ? "message-body message-body--user" : "message-body";
          return html`<div class=${cls}>${readable.text}</div>`;
        }
        const printable = toPrintablePayload(item.envelope.payload);
        return printable ? html`<pre>${printable}</pre>` : nothing;
      }
    }
  }

  private renderPatchCard(parsed: NonNullable<ReturnType<typeof parsePatchPayload>>): TemplateResult {
    const hasTotals = parsed.totalInsertions !== null || parsed.totalDeletions !== null;
    return html`
      <div class="patch-card" data-testid="turn-patch-card">
        ${parsed.summary ? html`<div class="patch-summary">${parsed.summary}</div>` : nothing}
        ${hasTotals
          ? html`<div class="patch-stats">
              ${parsed.totalInsertions !== null ? `+${parsed.totalInsertions}` : ""}
              ${parsed.totalDeletions !== null ? ` -${parsed.totalDeletions}` : ""}
            </div>`
          : nothing}
        ${parsed.files.length > 0
          ? html`<ul class="patch-list">
              ${parsed.files.map(
                (file) => html`
                  <li class="patch-file">
                    <span class="patch-tag">${patchStatusLabelZh(file.status)}</span>
                    <span class="patch-path">${file.path}</span>
                    ${file.insertions !== null || file.deletions !== null
                      ? html`<span class="patch-stats">
                          ${file.insertions !== null ? `+${file.insertions}` : ""}
                          ${file.deletions !== null ? ` -${file.deletions}` : ""}
                        </span>`
                      : nothing}
                  </li>
                `,
              )}
            </ul>`
          : nothing}
      </div>
    `;
  }

  private renderErrorInline(payload: unknown): TemplateResult {
    const mapped = parseErrorPayload(payload);
    return html`
      <div class="error-inline" role="alert" data-testid="turn-error-card">
        <div class="error-inline__title">${mapped.title}</div>
        <div class="error-inline__suggestion">${mapped.suggestion}</div>
        ${mapped.sanitizedDetail !== "无可用详情"
          ? html`<div class="error-inline__detail">${mapped.sanitizedDetail}</div>`
          : nothing}
      </div>
    `;
  }

  private renderLifecycleStrip(kind: string, payload: unknown): TemplateResult {
    const parsed = parseLifecyclePayload(kind, payload);
    const toneClass =
      parsed.tone === "fail"
        ? "status-strip status-strip--fail"
        : parsed.tone === "done"
          ? "status-strip status-strip--done"
          : "status-strip";
    return html`
      <div class=${toneClass} role="status" data-testid="turn-lifecycle-strip" data-tone=${parsed.tone}>
        <span>${parsed.labelZh}</span>
        ${parsed.durationZh ? html`<span>· 用时 ${parsed.durationZh}</span>` : nothing}
        ${parsed.detailZh ? html`<span>· ${parsed.detailZh}</span>` : nothing}
      </div>
    `;
  }

  private renderPlanCard(parsed: NonNullable<ReturnType<typeof parsePlanPayload>>): TemplateResult {
    return html`
      <div class="plan-card" data-testid="turn-plan-card">
        <div class="plan-header">
          <span>${parsed.title ?? "执行计划"}</span>
          ${parsed.steps.length > 0
            ? html`<span class="plan-progress">${parsed.completedCount}/${parsed.steps.length}</span>`
            : nothing}
        </div>
        ${parsed.steps.length > 0
          ? html`<ul class="plan-list">
              ${parsed.steps.map(
                (step) => html`
                  <li class="plan-step" data-status=${step.status}>
                    <span aria-label=${planStepStatusLabelZh(step.status)}>${planStepStatusGlyph(step.status)}</span>
                    <span>${step.text}</span>
                  </li>
                `,
              )}
            </ul>`
          : nothing}
      </div>
    `;
  }

  private renderSubagentCard(parsed: NonNullable<ReturnType<typeof parseSubagentPayload>>): TemplateResult {
    return html`
      <div class="subagent-card" data-testid="turn-subagent-card" data-phase=${parsed.phase}>
        <div class="subagent-header">
          <div>
            <span class="subagent-phase">${parsed.phaseLabelZh}</span>
            <span> · ${parsed.title}</span>
          </div>
          <div class="subagent-actions">
            ${parsed.childThreadId
              ? html`<button
                  type="button"
                  class="subagent-jump"
                  @click=${() => this.emitSessionJump(parsed.childThreadId!)}
                >
                  打开子会话
                </button>`
              : nothing}
            ${parsed.stopThreadId && (parsed.phase === "started" || parsed.phase === "running")
              ? html`<button
                  type="button"
                  class="subagent-stop"
                  data-testid="turn-subagent-stop"
                  ?disabled=${this.stopBusy}
                  aria-busy=${this.stopBusy ? "true" : "false"}
                  @click=${() => this.emitSubagentStop(parsed.stopThreadId!)}
                >
                  停止
                </button>`
              : nothing}
          </div>
        </div>
        ${parsed.summary ? html`<div class="subagent-summary">${parsed.summary}</div>` : nothing}
        ${this.stopNotice
          ? html`<div class="subagent-stop-notice" role="alert" data-testid="turn-subagent-stop-notice">
              ${this.stopNotice}
            </div>`
          : nothing}
      </div>
    `;
  }

  private emitSubagentStop(childThreadId: string): void {
    if (this.stopBusy) {
      return;
    }
    this.stopBusy = true;
    this.stopNotice = null;
    const generation = this.stopGeneration;
    let settled = false;
    const settle = (notice: string | null) => {
      if (settled || generation !== this.stopGeneration) {
        return;
      }
      settled = true;
      this.stopBusy = false;
      this.stopNotice = notice;
    };
    this.dispatchEvent(
      new CustomEvent<SubagentStopDetail>("metre-subagent-stop", {
        detail: { childThreadId, settle },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private emitSessionJump(key: string): void {
    this.dispatchEvent(
      new CustomEvent<{ key: string }>("metre-session-jump", {
        detail: { key },
        bubbles: true,
        composed: true,
      }),
    );
  }
}

/** Renders a payload as compact text without assuming its shape. Never throws. */
function toPrintablePayload(payload: unknown): string | null {
  if (payload === undefined || payload === null) {
    return null;
  }
  if (typeof payload === "string") {
    return payload.length > 0 ? payload : null;
  }
  try {
    return JSON.stringify(payload);
  } catch {
    return null;
  }
}
