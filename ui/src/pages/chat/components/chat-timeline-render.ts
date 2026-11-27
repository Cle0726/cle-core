// Chat-owned rendering for the 碧琪 chat timeline: process cards, learning
// slots and the "earlier steps" overflow. Plain groups go to the native
// message-group renderer passed in by the thread.
import { html, nothing, type TemplateResult } from "lit";
import type { MessageGroup } from "../../../lib/chat/chat-types.ts";
import { normalizeRoleForGrouping } from "../../../lib/chat/message-normalizer.ts";
import { extractToolCardsCached } from "../../../lib/chat/tool-cards.ts";
import {
  pinkieProcessOpen,
  pinkieTimelineMore,
  pinkieTimelineRows,
  pinkieTimelineToggle,
  pinkieTimelineView,
} from "../chat-timeline-view.ts";
import {
  pinkieSplitTimelineMessage,
  type TimelineItem,
  type TimelineProcessCard,
  type TimelineToolParser,
} from "../chat-timeline.ts";
import {
  buildGroupedMessageRenderOptions,
  renderGroupedMessage,
  renderMessageGroup,
  type RenderMessageGroupOptions,
} from "./chat-message.ts";

export type PlainGroupRenderer = (group: TimelineItem) => unknown;

type TimelineRowItem = TimelineItem & {
  pinkieThinkingAnchor?: number;
  pinkieThinkingKey?: string;
};

function flag(value: unknown): string {
  return value ? "1" : "0";
}

function renderRow(
  row: TimelineRowItem,
  thinkingKey: string,
  render: (group: TimelineItem) => unknown,
): TemplateResult {
  return html`${row.pinkieThinkingAnchor
    ? html`<div
        class="pinkie-process__thinking"
        data-pinkie-thinking=${thinkingKey}
        data-pinkie-thinking-seg=${row.pinkieThinkingAnchor}
      ></div>`
    : nothing}${row.kind === "group" ? render(row) : nothing}`;
}

function renderProcessCard(
  card: TimelineProcessCard,
  render: (group: TimelineItem) => unknown,
): TemplateResult {
  const open = pinkieProcessOpen(card);
  const rowCount = card.processRowCount || 0;
  return html`<div
    class="chat-group assistant chat-group--process"
    data-pinkie-process=${card.key}
    data-pinkie-row-count=${rowCount}
    data-pinkie-run=${card.processRunId || ""}
    data-pinkie-prior=${card.processPriorKey || ""}
    data-superseded=${flag(card.processSuperseded)}
  >
    <div class="chat-group-messages">
      <details class="pinkie-process" .open=${open} data-live=${flag(card.processLive)}>
        <summary
          class="pinkie-process__summary"
          @click=${(event: Event) => pinkieTimelineToggle(event, card.key)}
        >
          <span class="pinkie-process__title">${card.processTitle}</span>
          <span class="pinkie-process__meta">${card.processMeta}</span>
        </summary>
        ${open
          ? html`<div
                class="pinkie-process__thinking"
                data-pinkie-thinking=${card.key}
                data-pinkie-thinking-seg="0"
                data-pinkie-history-revision=${card.processHistoryVersion || 0}
                .pinkieHistoryThinking=${card.processThinking || ""}
                .pinkieHistorySegments=${card.processThinkingSegments || []}
                .pinkieToolAnchors=${card.processToolAnchors || {}}
                .pinkieLegacyKey=${card.processLegacyKey || ""}
              ></div>
              <div class="pinkie-process__rows">
                ${card.processRows.map((row) => renderRow(row, card.key, render))}
              </div>
              <div
                class="pinkie-process__thinking"
                data-pinkie-thinking=${card.key}
                data-pinkie-thinking-seg=${rowCount}
                data-pinkie-thinking-tail="1"
              ></div>`
          : nothing}
      </details>
      <div
        class="pinkie-process__status"
        data-pinkie-status=${card.key}
        data-live=${flag(card.processLive)}
        data-state=${card.processState || ""}
      ></div>
    </div>
  </div>`;
}

function renderLearningCard(item: TimelineItem, sessionKey: string): TemplateResult {
  return html`<div class="chat-group assistant chat-group--learning">
    <div class="chat-group-messages">
      <div
        class="pinkie-learning-inline-slot"
        data-pinkie-learning-slot=${item.key}
        .pinkieLearningCards=${Array.isArray(item.learningCards) ? item.learningCards : []}
        .pinkieLearningSession=${sessionKey}
      ></div>
    </div>
  </div>`;
}

function renderOverflow(
  item: TimelineItem,
  render: (group: TimelineItem) => unknown,
): TemplateResult {
  const view = pinkieTimelineView(item.key);
  const hidden = (Array.isArray(item.overflowItems) ? item.overflowItems : []) as TimelineRowItem[];
  return html`<details class="chat-timeline-overflow" .open=${view.open}>
    <summary @click=${(event: Event) => pinkieTimelineToggle(event, item.key)}>
      前面还有 ${item.overflowCount} 步
    </summary>
    ${view.open
      ? html`<div class="chat-timeline-overflow__body">
          ${pinkieTimelineRows(item, hidden).map((row) =>
            renderRow({ ...row, timelineOverflow: false }, row.pinkieThinkingKey || "", render),
          )}
          ${view.count < hidden.length
            ? html`<button
                type="button"
                @click=${(event: Event) => pinkieTimelineMore(event, item.key)}
              >
                再显示前面 80 步
              </button>`
            : nothing}
        </div>`
      : nothing}
  </details>`;
}

export type StepMessageRenderer = (
  entry: { message: unknown; key: string; duplicateCount?: number },
  index: number,
) => unknown;

/** Timeline steps render without avatar or footer: a tool step splits into one
 * row per call, an interim assistant step is bare bubbles. Returns null for
 * every group the native renderer keeps. */
export function renderTimelineStep(
  group: TimelineItem,
  role: string,
  getToolCalls: TimelineToolParser,
  renderMessage: StepMessageRenderer,
): TemplateResult | null {
  if (group.isTimelineStep !== true) {
    return null;
  }
  const messages = Array.isArray(group.messages) ? group.messages : [];
  if (role === "tool") {
    const rows = messages.flatMap((entry, index) =>
      pinkieSplitTimelineMessage(entry, getToolCalls).map(
        (row) =>
          html`<div
            class=${row.role === "tool" ? "chat-timeline-tool-row" : "chat-timeline-text-row"}
          >
            ${renderMessage({ ...entry, message: row.message, key: row.key }, index)}
          </div>`,
      ),
    );
    return html`<div class="chat-group tool chat-group--timeline-step chat-group--timeline-tools">
      <div class="chat-group-messages">${rows}</div>
    </div>`;
  }
  if (role === "assistant") {
    return html`<div class="chat-group assistant chat-group--timeline-step">
      <div class="chat-group-messages">
        ${messages.map((entry, index) => renderMessage(entry, index))}
      </div>
    </div>`;
  }
  return null;
}

/** Native group renderer with the timeline-step branch in front of it, so
 * chat-message.ts (over the line cap) gains no code. The hidden-tool guard
 * still wins over a tool step. */
export function renderTimelineMessageGroup(
  group: MessageGroup,
  opts: RenderMessageGroupOptions,
): unknown {
  const role = normalizeRoleForGrouping(group.role);
  if (role === "tool" && opts.showToolCalls === false) {
    return nothing;
  }
  const step = renderTimelineStep(
    group as unknown as TimelineItem,
    role,
    extractToolCardsCached,
    (entry, index) =>
      renderGroupedMessage(
        entry.message,
        entry.key,
        buildGroupedMessageRenderOptions(group, entry, index, opts),
        opts.onOpenSidebar,
      ),
  );
  return step ?? renderMessageGroup(group, opts);
}

/** Render one thread group. Timeline-only kinds are drawn here; nested rows
 * come back through this function so a step can itself be special. */
export function renderTimelineGroup(
  item: TimelineItem,
  sessionKey: string,
  renderPlain: PlainGroupRenderer,
): unknown {
  const render = (group: TimelineItem): unknown =>
    renderTimelineGroup(group, sessionKey, renderPlain);
  if (item.isProcessCard) {
    return renderProcessCard(item as TimelineProcessCard, render);
  }
  if (item.isLearningCard) {
    return renderLearningCard(item, sessionKey);
  }
  if (item.timelineOverflow) {
    return renderOverflow(item, render);
  }
  return renderPlain(item);
}
