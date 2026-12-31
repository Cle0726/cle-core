// Chat-owned rendering for the 碧琪 chat timeline: process cards, learning
// slots and the "earlier steps" overflow. Plain groups go to the native
// message-group renderer passed in by the thread.
import { html, nothing, type TemplateResult } from "lit";
import { repeat } from "lit/directives/repeat.js";
import type { MessageGroup } from "../../../lib/chat/chat-types.ts";
import { normalizeRoleForGrouping } from "../../../lib/chat/message-normalizer.ts";
import { extractToolCardsCached } from "../../../lib/chat/tool-cards.ts";
import "./process-status-pill.ts";
import "./process-thinking-box.ts";
import { pinkieChildRunIsActive, processRowDomKey } from "../chat-timeline-rows.ts";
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
  defaultLegacyProcessCardActive,
  type ProcessCardSnapshot,
} from "../process-card-controller.ts";
import {
  normalizeProcessSessionKey,
  processCardKey,
  processStatusPhrase,
  reconcileHistoryAnchors,
  resolvePendingToolAnchors,
  processThoughtLabel,
  resolveThoughtSlotSeg,
} from "../process-card-helpers.ts";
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
  /** Slot drawn after the row instead of before it (the overflow row only). */
  pinkieThinkingAfter?: number;
  pinkieThinkingKey?: string;
};

function flag(value: unknown): string {
  return value ? "1" : "0";
}

function collectToolCallIdsFromMessage(message: unknown, out: Set<string>): void {
  if (!message || typeof message !== "object") {
    return;
  }
  const record = message as Record<string, unknown>;
  for (const field of ["toolCallId", "tool_call_id", "callId"]) {
    const value = record[field];
    if (typeof value === "string" && value.trim()) {
      out.add(value.trim());
    }
  }
  if (!Array.isArray(record.content)) {
    return;
  }
  for (const part of record.content) {
    if (!part || typeof part !== "object") {
      continue;
    }
    const item = part as Record<string, unknown>;
    const type = String(item.type ?? "").toLowerCase();
    for (const field of ["callId", "toolCallId", "tool_call_id"]) {
      const value = item[field];
      if (typeof value === "string" && value.trim()) {
        out.add(value.trim());
      }
    }
    if (
      (type === "tool_call" ||
        type === "toolcall" ||
        type === "tool_use" ||
        type === "tool_result" ||
        type === "toolresult") &&
      typeof item.id === "string" &&
      item.id.trim()
    ) {
      out.add(item.id.trim());
    }
  }
}

function processToolCallIds(card: TimelineProcessCard): string {
  const ids = new Set<string>();
  for (const key of Object.keys(card.processToolAnchors ?? {})) {
    const trimmed = key.trim();
    if (trimmed) {
      ids.add(trimmed);
    }
  }
  for (const row of card.processRows ?? []) {
    for (const entry of row.messages ?? []) {
      collectToolCallIdsFromMessage(entry.message, ids);
    }
  }
  return [...ids].join(" ");
}

/** A history-only fixture without a pane controller still has projected bursts. */
function historyThoughtEpisodes(card: TimelineProcessCard): readonly ProcessThinkingSlotEpisode[] {
  const history = (card.processThinkingSegments ?? []).filter((segment) => segment.text);
  const segments = history.length
    ? history.map(({ text, ms, anchor }) => ({ text, ms, anchor, legacy: false }))
    : card.processThinking
      ? [{ text: card.processThinking, ms: 0, anchor: 0, legacy: true }]
      : [];
  return segments.map((segment, index) => ({
    episode: segment,
    typing: {
      typed: segment.text.length,
      isTyping: false,
      holding: false,
      live: false,
      finishedAt: 0,
      dropTyping: false,
      episodeKey: `${card.key}#${index}`,
      index,
      visibleText: segment.text,
      label: processThoughtLabel({
        episode: segment,
        recordMs: segment.ms,
        recordCount: segments.length,
        thinking: false,
        thinkingSince: 0,
        nowMs: 0,
      }),
    },
  }));
}

/** An overflow row may hide the original anchor. Resolve to the next rendered
 * slot or the tail, as the old DOM-based process-card did. */
function placeThoughtEpisodes(
  card: TimelineProcessCard,
  episodes: readonly ProcessThinkingSlotEpisode[],
): readonly ProcessThinkingSlotEpisode[] {
  const rowCount = card.processRowCount || 0;
  const anchors = (card.processRows ?? [])
    .map((row) => Number(row.pinkieThinkingAnchor))
    .filter((value) => Number.isInteger(value) && value > 0 && value < rowCount)
    .toSorted((a, b) => a - b);
  return episodes.map((item) => {
    const anchor = resolveThoughtSlotSeg(item.episode, rowCount);
    if (anchor === 0 || anchor === rowCount || anchors.includes(anchor)) {
      return item;
    }
    return {
      ...item,
      episode: { ...item.episode, anchor: anchors.find((value) => value > anchor) ?? rowCount },
    };
  });
}

function renderRow(
  row: TimelineRowItem,
  thinkingKey: string,
  rowCount: number,
  episodes: readonly ProcessThinkingSlotEpisode[],
  render: (group: TimelineItem) => unknown,
): TemplateResult {
  const slot = (anchor: number | undefined) =>
    anchor
      ? html`<laolao-process-thinking
          class="pinkie-process__thinking"
          .seg=${anchor}
          .rowCount=${rowCount}
          .episodes=${episodes}
          data-pinkie-thinking=${thinkingKey}
          data-pinkie-thinking-seg=${anchor}
        ></laolao-process-thinking>`
      : nothing;
  return html`${slot(row.pinkieThinkingAnchor)}${row.kind === "group"
    ? render(row)
    : nothing}${slot(row.pinkieThinkingAfter)}`;
}

/** Thoughts whose row is folded away all land in the first visible slot, and
 * that slot belongs to another row after every step. Let the overflow row own
 * it: same elements in the same order, but the thoughts keep their DOM. */
function pinFoldedThoughtSlot(rows: TimelineRowItem[]): TimelineRowItem[] {
  const [overflow, first, ...rest] = rows;
  if (!overflow?.timelineOverflow || !first?.pinkieThinkingAnchor) {
    return rows;
  }
  return [
    { ...overflow, pinkieThinkingAfter: first.pinkieThinkingAnchor },
    { ...first, pinkieThinkingAnchor: undefined },
    ...rest,
  ];
}

function renderProcessCard(
  card: TimelineProcessCard,
  sessionKey: string,
  render: (group: TimelineItem) => unknown,
  getSnapshot?: ProcessSnapshotGetter,
): TemplateResult {
  const open = pinkieProcessOpen(
    card,
    Boolean(card.processJob) && pinkieChildRunIsActive(sessionKey),
  );
  const rowCount = card.processRowCount || 0;
  // A retained legacy script owns the light-DOM slots and their storage.
  // Do not paint a second native set from cached history in coexistence.
  const legacyOwner = defaultLegacyProcessCardActive();
  const session = normalizeProcessSessionKey(sessionKey);
  const prefix = processCardKey(session, "");
  // The gateway's short "main" alias identifies the same session as
  // "agent:main:main". Other bare legacy keys remain untrusted.
  const shortMainPrefix = processCardKey("main", "");
  const isOwnKey = (key: string): boolean =>
    Boolean(session) &&
    (key.startsWith(prefix) ||
      (session === normalizeProcessSessionKey("main") && key.startsWith(shortMainPrefix)));
  const hasOwnScope = isOwnKey(card.key);
  const snapshot = legacyOwner || !hasOwnScope ? null : getSnapshot?.(card.key);
  const matchesRecordSession = (record: ProcessCardSnapshot["record"]): boolean =>
    !record?.turn || normalizeProcessSessionKey(record.turn.session) === session;
  const ownSnapshot =
    hasOwnScope && snapshot?.cardKey === card.key && matchesRecordSession(snapshot.record)
      ? snapshot
      : null;
  let historySnapshot = ownSnapshot;
  if (hasOwnScope && !legacyOwner && !historySnapshot?.record?.text && getSnapshot) {
    // Read only already-scoped keys; a bare legacy owner key can collide
    // between sessions. Never hydrate/persist during rendering.
    const legacyKey = card.processLegacyKey ?? "";
    const scopedLegacyKey = isOwnKey(legacyKey)
      ? legacyKey
      : legacyKey.startsWith("pinkie:process:") && !legacyKey.startsWith("pinkie:process:agent:")
        ? prefix + legacyKey.slice("pinkie:process:".length)
        : "";
    for (const key of new Set([card.processPriorKey, scopedLegacyKey])) {
      if (!key || key === card.key || !isOwnKey(key)) {
        continue;
      }
      const prior = getSnapshot(key);
      if (prior?.cardKey === key && prior.record?.text && matchesRecordSession(prior.record)) {
        historySnapshot = prior;
        break;
      }
    }
  }
  const storedRecord = historySnapshot?.record;
  const reconciled = storedRecord
    ? { ...storedRecord, eps: storedRecord.eps?.map((episode) => ({ ...episode })) }
    : null;
  if (reconciled) {
    resolvePendingToolAnchors(reconciled, card.processToolAnchors ?? {});
    reconcileHistoryAnchors(
      reconciled,
      card.processThinkingSegments ?? [],
      Boolean(ownSnapshot?.run.startedAt),
    );
  }
  const episodes = legacyOwner
    ? []
    : placeThoughtEpisodes(
        card,
        historySnapshot?.typingViews.length
          ? historySnapshot.typingViews.map((typing, index) => ({
              episode: reconciled?.eps?.[index] ??
                historySnapshot!.episodes[index] ?? {
                  anchor: 0,
                  legacy: true,
                },
              typing:
                historySnapshot === ownSnapshot
                  ? typing
                  : {
                      ...typing,
                      episodeKey: `${card.key}#${index}`,
                      visibleText: historySnapshot!.episodes[index]?.text ?? typing.visibleText,
                      live: false,
                      isTyping: false,
                      holding: false,
                      label: processThoughtLabel({
                        episode: historySnapshot!.episodes[index] ?? { ms: 0 },
                        recordMs: storedRecord?.ms ?? 0,
                        recordCount: storedRecord?.count ?? 0,
                        thinking: false,
                        thinkingSince: 0,
                        nowMs: 0,
                      }),
                    },
            }))
          : historyThoughtEpisodes(card),
      );
  const snapshotState = ownSnapshot?.statusState ?? "";
  const state =
    snapshotState === "done" || snapshotState === "oops"
      ? snapshotState
      : card.processLive && (hasOwnScope || !getSnapshot) && (!snapshot || ownSnapshot)
        ? snapshotState || "thinking"
        : card.processState === "oops"
          ? "oops"
          : "";
  const statusView =
    legacyOwner || !state
      ? null
      : {
          state,
          phrase: processStatusPhrase(state),
          time: state === "oops" ? "" : (ownSnapshot?.statusTime ?? ""),
        };
  const toolCallIds = processToolCallIds(card);
  return html`<div
    class="chat-group assistant chat-group--process"
    data-pinkie-process=${card.key}
    data-pinkie-row-count=${rowCount}
    data-pinkie-run=${card.processRunId || ""}
    data-pinkie-tool-calls=${toolCallIds || nothing}
    data-pinkie-prior=${card.processPriorKey || ""}
    data-superseded=${flag(card.processSuperseded)}
  >
    <div class="chat-group-messages">
      <details
        class="pinkie-process"
        .open=${open}
        data-live=${flag(card.processLive)}
        data-pinkie-rows=${rowCount || nothing}
        data-pinkie-has-thinking=${!legacyOwner && episodes.length ? "1" : nothing}
      >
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
                ${repeat(pinFoldedThoughtSlot(card.processRows), processRowDomKey(), (row) =>
                  renderRow(row, card.key, rowCount, episodes, render),
                )}
              </div>
              ${rowCount > 0 || legacyOwner
                ? html`<laolao-process-thinking
                    class="pinkie-process__thinking"
                    .seg=${rowCount}
                    .rowCount=${rowCount}
                    .episodes=${episodes}
                    data-pinkie-thinking=${card.key}
                    data-pinkie-thinking-seg=${rowCount}
                    data-pinkie-thinking-tail="1"
                  ></laolao-process-thinking>`
                : nothing}`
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
          ${repeat(pinkieTimelineRows(item, hidden), processRowDomKey(), (row) =>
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
    return renderProcessCard(item as TimelineProcessCard, sessionKey, render, getSnapshot);
  }
  if (item.isLearningCard) {
    return renderLearningCard(item, sessionKey);
  }
  if (item.timelineOverflow) {
    return renderOverflow(item, render);
  }
  return renderPlain(item);
}
