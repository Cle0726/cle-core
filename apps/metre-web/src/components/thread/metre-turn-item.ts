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

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { ThreadTurnItem } from "../../state/thread-store.js";
import "../thinking/metre-thinking-block.js";
import "../tool-cards/metre-tool-card.js";
import "../code-block/metre-code-block.js";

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
  "plan.updated": "计划",
});

export interface ReadableTurnMessage {
  readonly label: string;
  readonly text: string;
  readonly role: "user" | "assistant" | null;
}

const CONVERSATIONAL_KINDS = new Set(["assistant_message", "user_message", "agent_item"]);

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
  const text =
    readOptionalString(payload, "text") ??
    readOptionalString(payload, "content") ??
    readOptionalString(payload, "message") ??
    readOptionalString(payload, "delta");
  if (!text || text.length === 0) {
    return null;
  }
  const rawRole = readOptionalString(payload, "role");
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
 * through unchanged since the block already reads its own fields
 * defensively. Never throws.
 */
export function normalizeThinkingPayload(payload: unknown): unknown {
  if (typeof payload === "string") {
    return payload.length > 0 ? { text: payload } : payload;
  }
  return payload;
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
  const code =
    readOptionalString(payload, "code") ??
    readOptionalString(payload, "text") ??
    readOptionalString(payload, "output") ??
    readOptionalString(payload, "stdout") ??
    readOptionalString(payload, "stderr") ??
    "";
  return { code, language: readOptionalString(payload, "language") };
}

@customElement("metre-turn-item")
export class MetreTurnItem extends LitElement {
  @property({ attribute: false }) item!: ThreadTurnItem;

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
      <div class="event">
        <span class=${kindClass}>${readable ? readable.label : describeEventKind(item.kind)}</span>
        ${this.renderEventBody(item, readable)}
      </div>
    `;
  }

  private renderEventBody(
    item: Extract<ThreadTurnItem, { type: "event" }>,
    readable: ReadableTurnMessage | null,
  ): TemplateResult | typeof nothing {
    switch (item.kind) {
      case "agent_thinking":
        return html`<metre-thinking-block
          block-id=${item.id}
          .payload=${normalizeThinkingPayload(item.envelope.payload)}
        ></metre-thinking-block>`;
      case "tool_call":
        return html`<metre-tool-card
          .id=${item.id}
          .payload=${normalizeToolCardPayload(item.envelope.payload)}
        ></metre-tool-card>`;
      case "command_output.delta": {
        const { code, language } = normalizeCodeBlockPayload(item.envelope.payload);
        return html`<metre-code-block .code=${code} .language=${language}></metre-code-block>`;
      }
      default: {
        if (readable) {
          const cls = readable.role === "user" ? "message-body message-body--user" : "message-body";
          return html`<div class=${cls}>${readable.text}</div>`;
        }
        const printable = toPrintablePayload(item.envelope.payload);
        return printable ? html`<pre>${printable}</pre>` : nothing;
      }
    }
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
