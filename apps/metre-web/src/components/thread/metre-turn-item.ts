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

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { ThreadTurnItem } from "../../state/thread-store.js";
import "../thinking/metre-thinking-block.js";
import "../tool-cards/metre-tool-card.js";
import "../code-block/metre-code-block.js";

const EVENT_KIND_LABELS: Readonly<Record<string, string>> = Object.freeze({
  assistant_message: "消息",
  tool_call: "工具调用",
  agent_item: "条目",
  agent_thinking: "思考",
  "command_output.delta": "命令输出",
  agent_patch: "改文件",
  agent_error: "出错",
  agent_lifecycle: "状态",
  "plan.updated": "计划",
});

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

/**
 * Normalizes an `assistant_message`/`agent_item` event payload down to its
 * plain chat text. A plain string payload (the scenario/fixture shape)
 * passes through verbatim; a structured object payload (the real gateway
 * shape, e.g. `{ text, model }` for an assistant reply or `{ role, text }`
 * for an echoed user turn -- see hy4-live-bridge.mjs's
 * appendAndBroadcastEvent("assistant_message", { text, model }) and
 * appendAndBroadcastEvent("agent_item", { role, text })) is read
 * defensively for its `text` field only -- every other field (notably
 * `model`/`role`) is intentionally dropped so the chat surface never
 * leaks the raw envelope shape, escaped newlines, or a model identifier
 * to the user. Returns null (render nothing) when there is no text to
 * show. Never throws.
 */
export function normalizeMessagePayload(payload: unknown): string | null {
  if (typeof payload === "string") {
    return payload.length > 0 ? payload : null;
  }
  if (!isRecord(payload)) {
    return null;
  }
  return readOptionalString(payload, "text");
}

@customElement("metre-turn-item")
export class MetreTurnItem extends LitElement {
  @property({ attribute: false }) item!: ThreadTurnItem;

  static override styles = css`
    :host {
      display: block;
      padding: 6px 12px;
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
    return html`
      <div class="event">
        <span class="kind">${describeEventKind(item.kind)}</span>
        ${this.renderEventBody(item)}
      </div>
    `;
  }

  private renderEventBody(
    item: Extract<ThreadTurnItem, { type: "event" }>,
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
      case "assistant_message":
      case "agent_item": {
        // These two kinds carry a structured { text, ... } payload on the real
        // gateway path (see hy4-live-bridge.mjs's appendAndBroadcastEvent
        // calls), not the opaque blob the `default` branch below is for --
        // falling through to JSON.stringify leaked the raw envelope (escaped
        // \n, the `model` field, markdown fences) straight into the chat
        // surface. Render just the text, same <pre> shape as before so a
        // plain string payload (scenario/fixture mode) keeps rendering
        // exactly as it did.
        const text = normalizeMessagePayload(item.envelope.payload);
        return text ? html`<pre>${text}</pre>` : nothing;
      }
      default: {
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
