// Chat-owned rendering for the 碧琪 chat timeline: process cards, learning
// slots and the "earlier steps" overflow. Plain groups go to the native
// message-group renderer passed in by the thread.
import { html, nothing, type TemplateResult } from "lit";
import { repeat } from "lit/directives/repeat.js";
import type { MessageGroup } from "../../../lib/chat/chat-types.ts";
import { normalizeRoleForGrouping } from "../../../lib/chat/message-normalizer.ts";
import { extractToolCardsCached, isToolCardError } from "../../../lib/chat/tool-cards.ts";
import { resolveToolDisplay } from "../../../lib/chat/tool-display.ts";
import "./process-status-pill.ts";
import "./process-thinking-box.ts";
import { pinkieChildRunIsActive, processRowDomKey } from "../chat-timeline-rows.ts";
import {
  pinkieProcessOpen,
  pinkieProcessVirtualWindow,
  pinkieTimelineMore,
  pinkieTimelineRows,
  pinkieTimelineToggle,
  pinkieTimelineView,
  pinkieToolRunIsOpen,
  VIRTUAL_PROCESS_ESTIMATED_ROW_PX,
  VIRTUAL_PROCESS_ROW_THRESHOLD,
  type VirtualToolRunMember,
  type VirtualToolRunMeta,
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
import { resolveToolRowKind } from "../tool-stream-display.ts";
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
  pinkieVirtualRun?: VirtualToolRunMeta | null;
};

function hasNativeCleStageOwner(): boolean {
  const pinkie = (globalThis as { Pinkie?: { cleStage?: unknown } }).Pinkie;
  return Boolean(pinkie?.cleStage);
}

function summarizeToolRowMembers(row: TimelineRowItem): VirtualToolRunMember[] {
  const members: VirtualToolRunMember[] = [];
  for (const entry of row.messages ?? []) {
    const cards = extractToolCardsCached(entry.message, entry.key) || [];
    const msgRec =
      entry.message && typeof entry.message === "object"
        ? (entry.message as Record<string, unknown>)
        : null;
    const rawToolName = typeof msgRec?.toolName === "string" ? msgRec.toolName : "";
    if (!cards.length) {
      const id = String(msgRec?.toolCallId ?? msgRec?.tool_call_id ?? msgRec?.callId ?? entry.key);
      members.push({
        id,
        kind: resolveToolRowKind(null, rawToolName).kind,
        failed: false,
        detail: rawToolName,
      });
      continue;
    }
    for (const card of cards) {
      const id = String(card.callId || card.id || entry.key);
      const display = resolveToolDisplay({
        name: card.name,
        args: card.args,
        detailMode: "explain",
      });
      const kind = resolveToolRowKind(
        null,
        [rawToolName, card.name, display.label, display.detail].filter(Boolean).join(" "),
        card,
      ).kind;
      members.push({
        id,
        kind,
        failed: isToolCardError(card),
        detail: display.detail || display.label || card.name,
      });
    }
  }
  return members;
}

/** Collapse consecutive tool rows that are folded behind one `.cle-run` toggle
 * into a single head DOM row carrying full member metadata so 80+ hidden
 * `display:none` tool DOM trees are never mounted until expanded. */
function virtualizeFoldedToolRuns(rows: TimelineRowItem[], enabled: boolean): TimelineRowItem[] {
  if (!enabled || rows.length < 2) {
    return rows;
  }
  const out: TimelineRowItem[] = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i]!;
    if (
      row.kind !== "group" ||
      row.timelineOverflow ||
      normalizeRoleForGrouping(row.role) !== "tool"
    ) {
      out.push(row);
      i += 1;
      continue;
    }
    let j = i + 1;
    while (
      j < rows.length &&
      rows[j]!.kind === "group" &&
      !rows[j]!.timelineOverflow &&
      normalizeRoleForGrouping(rows[j]!.role) === "tool"
    ) {
      j += 1;
    }
    if (j - i < 2) {
      out.push(row);
      i = j;
      continue;
    }
    const headMembers = summarizeToolRowMembers(row);
    const runKey = headMembers[0]?.id || "";
    if (!runKey || pinkieToolRunIsOpen(runKey)) {
      for (let k = i; k < j; k += 1) {
        out.push(rows[k]!);
      }
      i = j;
      continue;
    }
    const members: VirtualToolRunMember[] = [...headMembers];
    for (let k = i + 1; k < j; k += 1) {
      members.push(...summarizeToolRowMembers(rows[k]!));
    }
    out.push({
      ...row,
      pinkieVirtualRun: { key: runKey, members },
    });
    i = j;
  }
  return out;
}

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

/** An overflow row or virtualized tool run may hide the original anchor. Resolve
 * to the next rendered slot or the tail, as the old DOM-based process-card did. */
function placeThoughtEpisodes(
  rowCount: number,
  visibleRows: readonly TimelineRowItem[],
  episodes: readonly ProcessThinkingSlotEpisode[],
): readonly ProcessThinkingSlotEpisode[] {
  const anchors = visibleRows
    .flatMap((row) => [Number(row.pinkieThinkingAnchor), Number(row.pinkieThinkingAfter)])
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
  occupiedAnchors?: ReadonlySet<number>,
): TemplateResult {
  const slot = (anchor: number | undefined) =>
    anchor && (!occupiedAnchors || occupiedAnchors.has(anchor))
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
  // `.cle-run` folding is owned by native `cleStage`, orthogonal to whether
  // legacy `laolao-process-card.js` still owns thinking slots (`data-pinkie-row-count`
  // keeps its row anchor exact). Enable virtualization whenever `cleStage` is active.
  const virtualizeEnabled = hasNativeCleStageOwner();
  const pinnedRows = pinFoldedThoughtSlot(card.processRows);
  const foldedRows = virtualizeFoldedToolRuns(pinnedRows, virtualizeEnabled);
  const hasOverflowHead = Boolean(foldedRows[0]?.timelineOverflow);
  const overflowHead = hasOverflowHead ? foldedRows[0]! : null;
  const bodyRows = hasOverflowHead ? foldedRows.slice(1) : foldedRows;
  const useWindow = virtualizeEnabled && bodyRows.length > VIRTUAL_PROCESS_ROW_THRESHOLD;
  const virtualWindow = useWindow
    ? pinkieProcessVirtualWindow(card.key, bodyRows.length)
    : { start: 0, end: bodyRows.length };
  const windowedBodyRows = useWindow
    ? bodyRows.slice(virtualWindow.start, virtualWindow.end)
    : bodyRows;
  const visibleRows = overflowHead ? [overflowHead, ...windowedBodyRows] : windowedBodyRows;
  const topHidden = useWindow ? virtualWindow.start : 0;
  const bottomHidden = useWindow ? Math.max(0, bodyRows.length - virtualWindow.end) : 0;

  const episodes = legacyOwner
    ? []
    : placeThoughtEpisodes(
        rowCount,
        visibleRows,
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
  const occupiedAnchors = legacyOwner
    ? undefined
    : new Set(episodes.map((item) => resolveThoughtSlotSeg(item.episode, rowCount)));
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
              <div
                class="pinkie-process__rows"
                data-pinkie-virtual-card=${useWindow ? card.key : nothing}
                data-pinkie-virtual-total=${useWindow ? bodyRows.length : nothing}
                data-pinkie-virtual-start=${useWindow ? virtualWindow.start : nothing}
                data-pinkie-virtual-end=${useWindow ? virtualWindow.end : nothing}
              >
                ${overflowHead
                  ? renderRow(overflowHead, card.key, rowCount, episodes, render, occupiedAnchors)
                  : nothing}
                ${topHidden > 0
                  ? html`<div
                      class="pinkie-process__virtual-spacer"
                      data-pinkie-virtual-pos="top"
                      data-pinkie-virtual-hidden=${topHidden}
                      style=${`height:${topHidden * VIRTUAL_PROCESS_ESTIMATED_ROW_PX}px`}
                    ></div>`
                  : nothing}
                ${repeat(windowedBodyRows, processRowDomKey(), (row) =>
                  renderRow(row, card.key, rowCount, episodes, render, occupiedAnchors),
                )}
                ${bottomHidden > 0
                  ? html`<div
                      class="pinkie-process__virtual-spacer"
                      data-pinkie-virtual-pos="bottom"
                      data-pinkie-virtual-hidden=${bottomHidden}
                      style=${`height:${bottomHidden * VIRTUAL_PROCESS_ESTIMATED_ROW_PX}px`}
                    ></div>`
                  : nothing}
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
    const virtualRun = (group as TimelineRowItem).pinkieVirtualRun ?? null;
    return html`<div
      class="chat-group tool chat-group--timeline-step chat-group--timeline-tools"
      .pinkieVirtualRun=${virtualRun}
    >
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
