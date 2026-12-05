// Renders a single timeline turn-item (K8-3 PR-2).
//
// Three structurally distinct item shapes come out of state/thread-store.ts:
//  - session_replaced -> a labeled divider banner;
//  - continuation_wake -> a small inline hint;
//  - event            -> everything else, rendered by its `kind` label with a
//    compact, read-only view of the envelope payload. The payload shape for
//    most agent-stream kinds (agent_item/agent_thinking/agent_patch/...) is
//    not yet pinned down by the gateway contract (see
//    thread-events-gateway-bridge.ts), so this intentionally never assumes
//    specific payload fields beyond what rpc-types.ts guarantees -- same
//    forward-compatibility rule as the projection layer upstream.

import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import type { ThreadTurnItem } from "../../state/thread-store.js";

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
    const printable = toPrintablePayload(item.envelope.payload);
    return html`
      <div class="event">
        <span class="kind">${describeEventKind(item.kind)}</span>
        ${printable ? html`<pre>${printable}</pre>` : nothing}
      </div>
    `;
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
