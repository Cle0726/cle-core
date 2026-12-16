// Chat-owned rendering for the 碧琪 chat timeline: process cards, learning
// slots and the "earlier steps" overflow. Plain groups go to the native
// message-group renderer passed in by the thread.
import { html, nothing, type TemplateResult } from "lit";
import type { MessageGroup } from "../../../lib/chat/chat-types.ts";
import { normalizeRoleForGrouping } from "../../../lib/chat/message-normalizer.ts";
import { extractToolCardsCached } from "../../../lib/chat/tool-cards.ts";
import "./process-status-pill.ts";
import "./process-thinking-box.ts";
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
import type { ProcessCardSnapshot } from "../process-card-controller.ts";
import {
  buildGroupedMessageRenderOptions,
  renderGroupedMessage,
  renderMessageGroup,
  type RenderMessageGroupOptions,
} from "./chat-message.ts";
import type { ProcessThinkingSlotEpisode } from "./process-thinking-box.ts";

export type PlainGroupRenderer = (group: TimelineItem) => unknown;

/** Live snapshot lookup for one process card, supplied by the pane's `ProcessCardController`. */
export type ProcessSnapshotGetter = (cardKey: string) => ProcessCardSnapshot | null;

type TimelineRowItem = TimelineItem & {
  pinkieThinkingAnchor?: number;
  pinkieThinkingKey?: string;
};

function flag(value: unknown): string {
  return value ? "1" : "0";
}

/**
 * Episodes for the thinking-box slots of one card, read from the pane's
 * live `ProcessCardController` snapshot. Empty for a card that is not the
 * live one (its history is already shown via the static `.pinkie-process`
 * title/meta text; backfilling its own recorded thinking bursts into these
 * slots needs `hydrateRecord()` wiring, tracked separately — not a
 * regression, these slots render nothing today either).
 */
function liveThoughtEpisodes(
  card: TimelineProcessCard,
  getSnapshot: ProcessSnapshotGetter | undefined,
): readonly ProcessThinkingSlotEpisode[] {
  const snapshot = getSnapshot?.(card.key);
  if (!snapshot || snapshot.cardKey !== card.key) {
    return [];
  }
  return snapshot.typingViews.map((typing, index) => ({
    episode: snapshot.episodes[index] ?? { anchor: 0, legacy: true },
    typing,
  }));
}

function renderRow(
  row: TimelineRowItem,
  thinkingKey: string,
  rowCount: number,
  episodes: readonly ProcessThinkingSlotEpisode[],
  render: (group: TimelineItem) => unknown,
): TemplateResult {
  return html`${row.pinkieThinkingAnchor
    ? html`<laolao-process-thinking
        class="pinkie-process__thinking"
        .seg=${row.pinkieThinkingAnchor}
        .rowCount=${rowCount}
        .episodes=${episodes}
        data-pinkie-thinking=${thinkingKey}
        data-pinkie-thinking-seg=${row.pinkieThinkingAnchor}
      ></laolao-process-thinking>`
    : nothing}${row.kind === "group" ? render(row) : nothing}`;
}

function renderProcessCard(
  card: TimelineProcessCard,
  render: (group: TimelineItem) => unknown,
  getSnapshot?: ProcessSnapshotGetter,
): TemplateResult {
  const open = pinkieProcessOpen(card);
  const rowCount = card.processRowCount || 0;
  const snapshot = getSnapshot?.(card.key);
  const episodes = liveThoughtEpisodes(card, getSnapshot);
  const statusView =
    snapshot && snapshot.cardKey === card.key
      ? { state: snapshot.statusState, phrase: snapshot.statusPhrase, time: snapshot.statusTime }
      : null;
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
          ? html`<laolao-process-thinking
                class="pinkie-process__thinking"
                .seg=${0}
                .rowCount=${rowCount}
                .episodes=${episodes}
                data-pinkie-thinking=${card.key}
                data-pinkie-thinking-seg="0"
                data-pinkie-history-revision=${card.processHistoryVersion || 0}
                .pinkieHistoryThinking=${card.processThinking || ""}
                .pinkieHistorySegments=${card.processThinkingSegments || []}
                .pinkieToolAnchors=${card.processToolAnchors || {}}
                .pinkieLegacyKey=${card.processLegacyKey || ""}
              ></laolao-process-thinking>
              <div class="pinkie-process__rows">
                ${card.processRows.map((row) =>
                  renderRow(row, card.key, rowCount, episodes, render),
                )}
              </div>
              <laolao-process-thinking
                class="pinkie-process__thinking"
                .seg=${rowCount}
                .rowCount=${rowCount}
                .episodes=${episodes}
                data-pinkie-thinking=${card.key}
                data-pinkie-thinking-seg=${rowCount}
                data-pinkie-thinking-tail="1"
              ></laolao-process-thinking>`
          : nothing}
      </details>
      <laolao-process-status
        class="pinkie-process__status"
        .view=${statusView}
        data-pinkie-status=${card.key}
        data-live=${flag(card.processLive)}
        data-state=${card.processState || ""}
      ></laolao-process-status>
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
            renderRow(
              { ...row, timelineOverflow: false },
              row.pinkieThinkingKey || "",
              hidden.length,
              [],
              render,
            ),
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
  getSnapshot?: ProcessSnapshotGetter,
): unknown {
  const render = (group: TimelineItem): unknown =>
    renderTimelineGroup(group, sessionKey, renderPlain, getSnapshot);
  if (item.isProcessCard) {
    return renderProcessCard(item as TimelineProcessCard, render, getSnapshot);
  }
  if (item.isLearningCard) {
    return renderLearningCard(item, sessionKey);
  }
  if (item.timelineOverflow) {
    return renderOverflow(item, render);
  }
  return renderPlain(item);
}
