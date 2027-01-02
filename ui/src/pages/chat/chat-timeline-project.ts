import { extractToolCardsCached } from "../../lib/chat/tool-cards.ts";
import {
  attachToolResults,
  collapseFailedAssistantEntries,
  collapseTimelineRows,
  currentSessionKey,
  formatProcessDuration,
  isRealUserGroup,
  pinkieLearningInlineReferences,
  pinkieProcessTurnKey,
  pinkieRehomeSteeredRows,
  pinkieRunIsActive,
  pinkieTurnRunId,
  resultParts,
  timelineEndTimestamp,
  timelineGroup,
  timelineTimestamp,
  type ToolResultIndex,
} from "./chat-timeline-rows.ts";
import { pinkieLegacyHistoryView } from "./chat-timeline-view.ts";
// Control UI chat module: per-turn projection for the 碧琪 chat timeline.
// Each visible user turn becomes the user row, one process card holding the
// narration and tool rows in source order, then the final reply bubble.
import {
  MAX_TIMELINE_ROWS,
  asLoose,
  isInternalUserMessage,
  isRuntimeNoticeMessage,
  isToolCallPart,
  isToolPreamble,
  isToolResultPart,
  lowerRole,
  partCallId,
  partType,
  pinkieSplitTimelineMessage,
  textParts,
  userText,
  type LooseRecord,
  type TimelineEntry,
  type TimelineItem,
  type TimelineProcessCard,
  type TimelineThinkingSegment,
  type TimelineToolParser,
  withoutSavedNarration,
} from "./chat-timeline.ts";

export const FAILED_REASONS = ["error", "aborted", "timeout"];
// Reuse the immutable native snapshot, not a tool id: each stdout change
// replaces the message, even if the call id and timeline key are unchanged.
const projectedTools = new WeakMap<
  object,
  {
    key: string;
    rows: ReturnType<typeof pinkieSplitTimelineMessage>;
  }
>();

function projectEntry(entry: TimelineEntry, parser: TimelineToolParser, tool: boolean) {
  const source = entry.message;
  if (!tool || parser !== extractToolCardsCached || !source || typeof source !== "object") {
    return pinkieSplitTimelineMessage(entry, parser);
  }
  const cached = projectedTools.get(source);
  if (cached?.key === entry.key) {
    return cached.rows;
  }
  const rows = pinkieSplitTimelineMessage(entry, parser);
  projectedTools.set(source, { key: entry.key, rows });
  return rows;
}
const ANSWER_END_REASONS = new Set(["stop", "end_turn", "endturn", "stop_sequence"]);

function isFailedReason(value: unknown): boolean {
  return FAILED_REASONS.includes(lowerRole(value));
}

function isGroupWithRole(item: TimelineItem | undefined, role: string): boolean {
  return item?.kind === "group" && lowerRole(item.role) === role;
}

function routedSessionKey(): string {
  const routed = currentSessionKey();
  if (routed) {
    return routed;
  }
  try {
    const node = globalThis.document?.querySelector?.(
      ".sidebar-recent-session--active[data-session-key]",
    );
    return (node as HTMLElement | null)?.dataset?.sessionKey || "";
  } catch {
    return "";
  }
}

type KeySet = { has(key: string): boolean };

// laolao-process-card keeps these read-only registries on the page.
function processKeepSet(): KeySet | null {
  const value = (globalThis as { __pinkieProcessKeep?: unknown })["__pinkieProcessKeep"];
  return typeof asLoose(value).has === "function" ? (value as KeySet) : null;
}

function savedThinkingMatches(keys: string[]): boolean {
  const card = asLoose((globalThis as { __laolaoProcessCard?: unknown })["__laolaoProcessCard"]);
  return Object.values(asLoose(card.store)).some((raw) => {
    const record = asLoose(raw);
    const turn = asLoose(record.turn);
    return Boolean(
      record.text &&
      turn.id &&
      keys.includes(`pinkie:process:${String(turn.session)}:${String(turn.id)}`),
    );
  });
}

export function projectTimelineTurn(
  entries: TimelineItem[],
  getToolCalls: TimelineToolParser,
  maxRows: number,
  isLatestTurn = false,
  followedByUser = false,
  sessionKey?: string,
): TimelineItem[] {
  if (!entries.length) {
    return [];
  }
  const hasUserHead = isRealUserGroup(entries[0]);
  const firstStepIndex = hasUserHead ? 1 : 0;
  let lastToolIndex = -1;
  for (let index = firstStepIndex; index < entries.length; index += 1) {
    if (isGroupWithRole(entries[index], "tool")) {
      lastToolIndex = index;
    }
  }
  let finalAssistantIndex = -1;
  for (let index = firstStepIndex; index < entries.length; index += 1) {
    const item = entries[index];
    if (
      isGroupWithRole(item, "assistant") &&
      !isToolPreamble(item.messages?.at(-1)?.message) &&
      (item.messages || []).some((entry) =>
        pinkieSplitTimelineMessage(entry, getToolCalls).some((part) => part.role === "assistant"),
      ) &&
      (lastToolIndex < 0 || index > lastToolIndex)
    ) {
      finalAssistantIndex = index;
    }
  }

  const head = hasUserHead ? entries[0] : undefined;
  const steps: TimelineItem[] = [];
  const tail: TimelineItem[] = [];
  const historySegments: TimelineThinkingSegment[] = [];
  // Collect narration already saved in this turn (tool preambles and any
  // non-final assistant prose before a tool call) so live stream segments or
  // materialized fallbacks never paint a second copy across tool rows.
  const durableNarration: string[] = [];
  const savedNarration: string[] = [];
  for (let index = firstStepIndex; index < entries.length; index += 1) {
    const entryItem = entries[index];
    if (
      entryItem?.kind !== "group" ||
      lowerRole(entryItem.role) !== "assistant" ||
      index === finalAssistantIndex
    ) {
      continue;
    }
    for (const msgEntry of entryItem.messages || []) {
      const msg = asLoose(msgEntry?.message);
      if (
        !isToolPreamble(msg) &&
        !(lastToolIndex >= 0 && index < lastToolIndex) &&
        !textParts(msg).some(isToolCallPart)
      ) {
        continue;
      }
      const text = userText(msg);
      if (!text.trim()) {
        continue;
      }
      savedNarration.push(text);
      if (!msg["openclawStreamFallback"]) {
        durableNarration.push(text);
      }
    }
  }
  const emittedNarration: string[] = [];
  const captureHistoryThinking = (entry: TimelineEntry) => {
    const message = asLoose(entry?.message);
    if (lowerRole(message.role) !== "assistant") {
      return;
    }
    for (const part of textParts(message)) {
      if (!["thinking", "reasoning"].includes(partType(part))) {
        continue;
      }
      const text = part.thinking || part.reasoning || part.text || "";
      if (typeof text === "string" && text.trim()) {
        historySegments.push({ text, ms: 0, anchor: steps.length });
      }
    }
  };
  let liveItems = false;
  for (let index = firstStepIndex; index < entries.length; index += 1) {
    let item = entries[index];
    if (item?.kind !== "group") {
      // Live-only entries are emitted by the active user turn. A stale one
      // must not survive as an old native-rendered row after the next send.
      if (item?.kind === "stream" || item?.kind === "reading-indicator") {
        if (!isLatestTurn) {
          continue;
        }
        liveItems = true;
        if (item.kind === "stream") {
          // A persisted last assistant is authoritative. Some adapters send
          // preambles + final as a cumulative stream after it has arrived.
          if (finalAssistantIndex >= 0) {
            continue;
          }
          const text = String(item.text || "");
          const rest = withoutSavedNarration(text, [...savedNarration, ...emittedNarration]);
          if (text.trim() && !rest) {
            continue;
          }
          if (rest !== text) {
            item = { ...item, text: rest };
          }
        }
        // A sentence Pinkie streamed before a later tool call is narration:
        // it must stay visible now, not only after the history sync.
        if (item.kind === "stream" && index < lastToolIndex && String(item.text || "").trim()) {
          const key = String(item.key || `stream:${index}`);
          emittedNarration.push(String(item.text));
          steps.push({
            kind: "group",
            role: "assistant",
            key,
            senderLabel: null,
            messages: [
              {
                message: {
                  role: "assistant",
                  content: [{ type: "text", text: String(item.text) }],
                  timestamp: item.startedAt,
                },
                key,
              },
            ],
            timestamp: item.startedAt,
            isTimelineStep: true,
            narrationText: String(item.text),
          });
          continue;
        }
      }
      tail.push(item);
      continue;
    }
    const role = lowerRole(item.role);
    if (role === "assistant" && index === finalAssistantIndex) {
      // The final response deliberately keeps the normal assistant bubble.
      for (const entry of item.messages || []) {
        captureHistoryThinking(entry);
      }
      tail.push(item);
      continue;
    }
    if (role !== "assistant" && role !== "tool") {
      tail.push(item);
      continue;
    }

    const pairedResultKeys = new Set<string>();
    const results: ToolResultIndex = role === "tool" ? resultParts(item, getToolCalls) : new Map();
    for (const entry of item.messages || []) {
      if (pairedResultKeys.has(entry.key)) {
        continue;
      }
      captureHistoryThinking(entry);
      const augmented =
        role === "tool" ? attachToolResults(entry, results, pairedResultKeys, getToolCalls) : entry;
      for (const part of projectEntry(augmented, getToolCalls, role === "tool")) {
        if (part.role === "assistant") {
          const partText = userText(part.message);
          if (partText.trim()) {
            if (
              asLoose(part.message)["openclawStreamFallback"] &&
              !withoutSavedNarration(partText, [...durableNarration, ...emittedNarration])
            ) {
              continue;
            }
            emittedNarration.push(partText);
          }
        }
        steps.push(timelineGroup(item, { ...part, entry: augmented }));
      }
    }
  }
  const ownerKey = String(
    head?.key ||
      head?.messages?.[0]?.key ||
      entries[0]?.key ||
      entries[0]?.messages?.[0]?.key ||
      "turn",
  );
  const processKey = pinkieProcessTurnKey(head || entries[0], ownerKey, false, sessionKey);
  const processPriorKey = pinkieProcessTurnKey(head || entries[0], ownerKey, true, sessionKey);
  // Metre is not a Pinkie room: its process card carries no Pinkie name.
  const metreSession = (sessionKey ?? routedSessionKey()).startsWith("agent:metre:");
  const historyThinking = historySegments.map((segment) => segment.text).join("\n\n");
  const toolAnchors: Record<string, number> = {};
  steps.forEach((row, index) => {
    for (const entry of row.messages || []) {
      for (const part of textParts(entry.message)) {
        if (!isToolCallPart(part)) {
          continue;
        }
        const id = partCallId(part, asLoose(entry.message));
        if (id) {
          toolAnchors[id] = index + 1;
        }
      }
    }
  });
  // A property-only Lit update is invisible to MutationObserver. Expose a
  // compact revision so the injection notices history arriving after mount.
  let historyVersion = 2166136261;
  for (const char of JSON.stringify([historySegments, toolAnchors])) {
    historyVersion = Math.imul(historyVersion ^ char.charCodeAt(0), 16777619) >>> 0;
  }
  const live = isLatestTurn && (liveItems || pinkieRunIsActive(sessionKey));
  // The live turn always gets its card, so thinking has a place before the
  // first step. A finished plain answer keeps one only when the page recorded
  // its thinking.
  const keep = processKeepSet();
  const legacyOwner = String(head?.pinkieLegacyOwnerKey || ownerKey);
  const legacyKey = `pinkie:process:${legacyOwner}`;
  const kept =
    Boolean(
      keep &&
      (keep.has(processKey) ||
        keep.has(processPriorKey) ||
        keep.has(legacyKey) ||
        keep.has(pinkieProcessTurnKey(undefined, legacyOwner, false, sessionKey))),
    ) || savedThinkingMatches([processKey, processPriorKey]);
  if (!steps.length && !live && !kept && !historyThinking) {
    return [...(head ? [head] : []), ...tail];
  }

  const finalMessage =
    finalAssistantIndex >= 0
      ? asLoose(entries[finalAssistantIndex]?.messages?.at(-1)?.message)
      : {};
  const finalReason = lowerRole(finalMessage.stopReason);
  const processInterrupted =
    steps.length > 0 &&
    (finalAssistantIndex < 0 ||
      finalAssistantIndex <= lastToolIndex ||
      isFailedReason(finalReason) ||
      finalMessage["__pinkieFailureSummary"] === true);
  // Interrupted only because the user sent a follow-up while it ran: nothing
  // failed, the next card carries on. Errors, timeouts and Stop stay "stopped".
  const processSuperseded =
    processInterrupted &&
    followedByUser &&
    hasUserHead &&
    finalAssistantIndex < 0 &&
    !isFailedReason(finalReason) &&
    !entries.some((item) =>
      (item?.messages || []).some((entry) => {
        const message = asLoose(entry?.message);
        return (
          (message["__pinkieFailureSummary"] === true &&
            message["__pinkieFailureCarried"] !== true) ||
          isFailedReason(message.stopReason)
        );
      }),
    );

  const toolCount = steps.filter((row) => lowerRole(row.role) === "tool").length;
  const lastItem = tail.length ? tail[tail.length - 1] : steps[steps.length - 1];
  // From the user's message to the moment the last piece of this turn was
  // written, so thinking before the first visible word is counted too.
  const started = Number(timelineTimestamp(head || entries[0]));
  const ended = Math.max(
    Number(timelineTimestamp(lastItem)) || 0,
    timelineEndTimestamp(entries.slice(head ? 1 : 0)),
  );
  const duration = started > 0 && ended > started ? formatProcessDuration(ended - started) : "";
  const card: TimelineProcessCard = {
    kind: "group",
    key: processKey,
    processRunId: pinkieTurnRunId(head),
    processPriorKey: processPriorKey === processKey ? "" : processPriorKey,
    processSuperseded,
    processUnfinished: processInterrupted,
    role: "assistant",
    messages: [],
    timestamp: timelineTimestamp(steps[0]),
    isProcessCard: true,
    processLive: live,
    processCurrent: isLatestTurn,
    processThinking: historyThinking,
    processThinkingSegments: historySegments,
    processToolAnchors: toolAnchors,
    processHistoryVersion: historyVersion,
    processLegacyKey: legacyKey,
    // Live narration stays in the card, interleaved with tools (like the finished card).
    processLiveRows: [],
    processState: !live && processInterrupted && !processSuperseded ? "oops" : "",
    processRowCount: steps.length,
    processRows: collapseTimelineRows(
      steps.map((row, index) => ({
        ...row,
        pinkieThinkingAnchor: index,
        pinkieThinkingKey: processKey,
      })),
      maxRows,
      ownerKey,
    ),
    processSteps: toolCount,
    processTitle: !hasUserHead
      ? "接着之前的工作"
      : live
        ? metreSession
          ? "正在处理"
          : "碧琪正在干活"
        : processSuperseded
          ? "这一轮被你的新消息接上了"
          : processInterrupted
            ? "这一轮停下来了"
            : metreSession
              ? "工作过程"
              : "碧琪的工作过程",
    processMeta: live
      ? toolCount
        ? `已做 ${toolCount} 步`
        : ""
      : [
          toolCount ? `${toolCount} 个步骤` : "",
          duration ? `用时 ${duration}` : "",
          processSuperseded ? "已接上" : processInterrupted ? "已中断" : "",
        ]
          .filter(Boolean)
          .join(" · "),
  };
  // Tool-created activities are part of this reply, not its folded work log.
  // Give them a stable row after the answer so a long reply cannot leave the
  // card above the viewport while telling the student to answer below.
  const learningCards = pinkieLearningInlineReferences(steps, getToolCalls);
  const learningRow: TimelineItem[] = learningCards.length
    ? [
        {
          kind: "group",
          role: "assistant",
          key: `${processKey}:learning`,
          messages: [],
          isLearningCard: true,
          learningCards,
        },
      ]
    : [];
  return [...(head ? [head] : []), card, ...tail, ...learningRow];
}

function hasVisibleAssistantPayload(message: Record<string, unknown>): boolean {
  return (
    textParts(message).some((part) => {
      const type = partType(part);
      if (type === "text" || type === "inputtext" || type === "outputtext") {
        return typeof part.text === "string" && Boolean(part.text.trim());
      }
      return Boolean(part.type);
    }) ||
    Boolean(message.toolName || message.tool_name || message.toolCallId || message.tool_call_id)
  );
}

// A notice that lands after a finished answer becomes an invisible turn
// boundary; one that lands mid-run stays folded into that run.
function withNoticeBoundaries(entries: TimelineItem[]): TimelineItem[] {
  const visible: TimelineItem[] = [];
  let answerEnded = false;
  for (const item of entries) {
    if (isGroupWithRole(item, "user")) {
      const notice = (item.messages || []).some((entry) =>
        isRuntimeNoticeMessage(entry?.message || {}),
      );
      const messages = (item.messages || []).filter(
        (entry) =>
          !isInternalUserMessage(entry?.message || {}) &&
          !isRuntimeNoticeMessage(entry?.message || {}),
      );
      if (messages.length) {
        visible.push({ ...item, messages });
        answerEnded = false;
      } else if (notice && answerEnded) {
        visible.push({
          kind: "pinkie-notice-boundary",
          key: `${item.key}:notice`,
          timestamp: item.timestamp,
        });
        answerEnded = false;
      }
      continue;
    }
    for (const entry of item?.messages || []) {
      const message = asLoose(entry?.message);
      const role = lowerRole(message.role || item.role);
      if (role === "assistant") {
        answerEnded =
          !textParts(message).some(isToolCallPart) &&
          ANSWER_END_REASONS.has(lowerRole(message.stopReason));
      } else if (role) {
        answerEnded = false;
      }
    }
    visible.push(item);
  }
  return visible;
}

function lastEntryKey(item: TimelineItem | undefined): string {
  return String(item?.messages?.at(-1)?.key || "");
}

/** Pure timeline projection, also exercised directly by unit tests. */
export function pinkieBuildTimeline(
  entries: TimelineItem[] = [],
  getToolCalls: TimelineToolParser = () => [],
  maxRows = MAX_TIMELINE_ROWS,
  options?: unknown,
  sessionKey?: string,
): TimelineItem[] {
  const pageIsLive = !options || !pinkieLegacyHistoryView(options).browsing;
  const pagePresentation = (timeline: TimelineItem[]) =>
    pageIsLive
      ? timeline
      : timeline.map((item) =>
          item?.isProcessCard
            ? {
                ...item,
                processLive: false,
                processCurrent: false,
                processState: "",
                processTitle: "本页工作过程",
                processMeta: "分页查看",
              }
            : item,
        );
  const nativeEntries = Array.isArray(entries) ? entries : [];
  const visibleEntries = withNoticeBoundaries(nativeEntries);
  // Failure summaries can be collapsed past the next user row; remember which
  // turns failed before that, so a failed run never reads as "接上了".
  const failedHeads = new Set<string>();
  let currentHead = "";
  for (const item of visibleEntries) {
    if (isRealUserGroup(item)) {
      currentHead = lastEntryKey(item);
      continue;
    }
    if (
      currentHead &&
      (item?.messages || []).some((entry) => isFailedReason(asLoose(entry?.message).stopReason))
    ) {
      failedHeads.add(currentHead);
    }
  }
  let safeEntries = collapseFailedAssistantEntries(visibleEntries).flatMap(
    (item): TimelineItem[] => {
      if (item?.kind !== "group") {
        return [item];
      }
      const messages = (item.messages || []).filter((entry) => {
        const message = asLoose(entry?.message);
        const role = lowerRole(message.role || item.role);
        return (
          role !== "assistant" ||
          message["__pinkieFailureSummary"] === true ||
          hasVisibleAssistantPayload(message)
        );
      });
      if (!messages.length) {
        return [];
      }
      if (item.role === "assistant" || item.role === "user") {
        return messages.map((entry) => ({
          ...item,
          key: entry.key,
          pinkieLegacyOwnerKey: item.key,
          messages: [entry],
          timestamp: asLoose(entry.message).timestamp ?? item.timestamp,
        }));
      }
      return [{ ...item, messages }];
    },
  );
  if (pageIsLive) {
    safeEntries = pinkieRehomeSteeredRows(safeEntries);
  }
  const turnStarts: number[] = [];
  const isBoundary = (item: TimelineItem | undefined) => item?.kind === "pinkie-notice-boundary";
  for (let index = 0; index < safeEntries.length; index += 1) {
    if (isRealUserGroup(safeEntries[index]) || isBoundary(safeEntries[index])) {
      turnStarts.push(index);
    }
  }
  if (turnStarts.length && !safeEntries.some(isRealUserGroup)) {
    safeEntries = safeEntries.filter((item) => !isBoundary(item));
    turnStarts.length = 0;
  }
  if (!turnStarts.length) {
    if (!safeEntries.length) {
      return [];
    }
    // When a fresh page's native ten-message tail has no user head, the
    // selected session's backend run state still tells us whether this orphan
    // chunk is live. Earlier chunks separated by compaction remain historical.
    return markOpenJobs(
      pagePresentation(
        projectOrphanEntries(
          safeEntries,
          getToolCalls,
          maxRows,
          pageIsLive && pinkieRunIsActive(sessionKey),
          sessionKey,
        ),
      ),
      pageIsLive && backgroundJobsPending(nativeEntries),
    );
  }

  const timeline = projectOrphanEntries(
    safeEntries.slice(0, turnStarts[0]),
    getToolCalls,
    maxRows,
    false,
    sessionKey,
  );
  for (let turnIndex = 0; turnIndex < turnStarts.length; turnIndex += 1) {
    const start = turnStarts[turnIndex];
    const end = turnStarts[turnIndex + 1] ?? safeEntries.length;
    const latest = turnIndex === turnStarts.length - 1;
    if (isBoundary(safeEntries[start])) {
      timeline.push(
        ...projectOrphanEntries(
          safeEntries.slice(start + 1, end),
          getToolCalls,
          maxRows,
          pageIsLive && latest && pinkieRunIsActive(sessionKey),
          sessionKey,
        ),
      );
      continue;
    }
    timeline.push(
      ...projectTimelineTurn(
        safeEntries.slice(start, end),
        getToolCalls,
        maxRows,
        pageIsLive && latest,
        !latest &&
          isRealUserGroup(safeEntries[turnStarts[turnIndex + 1]]) &&
          !failedHeads.has(lastEntryKey(safeEntries[start])),
        sessionKey,
      ),
    );
  }
  if (pageIsLive) {
    keepUnfinishedChainOpen(timeline);
  }
  return markOpenJobs(
    pagePresentation(timeline),
    pageIsLive && backgroundJobsPending(nativeEntries),
  );
}

/** The job still in progress is the latest turn plus every unfinished run
 * leading into it: runs the user's follow-ups superseded, and runs that
 * stopped (abort, error, timeout) before the user carried on. Those cards
 * stay open like the latest one: the 碧琪 skin hides closed finished cards,
 * so a collapsed one would take its commands and text off the screen right
 * after the next message. A turn that ended in a real answer ends the chain. */
function keepUnfinishedChainOpen(timeline: TimelineItem[]): void {
  let pastLatestHead = false;
  let answered = false;
  for (let index = timeline.length - 1; index >= 0; index -= 1) {
    const item = timeline[index];
    if (item?.isProcessCard) {
      if (!pastLatestHead || item.processCurrent) {
        continue;
      }
      if (!item.processSuperseded && !item.processUnfinished) {
        break;
      }
      item.processCurrent = true;
      answered = false;
      continue;
    }
    if (isRealUserGroup(item)) {
      if (pastLatestHead && answered) {
        break;
      }
      pastLatestHead = true;
      answered = false;
      continue;
    }
    if (
      pastLatestHead &&
      isGroupWithRole(item, "assistant") &&
      !item.isLearningCard &&
      (item.messages || []).some((entry) => {
        const message = asLoose(entry?.message);
        return message["__pinkieFailureSummary"] !== true && !isFailedReason(message.stopReason);
      })
    ) {
      answered = true;
    }
  }
}

const BACKGROUND_STARTED_RE = /Background task started for \w+ generation\b/u;

/** Picture or video jobs started since the user's last message that have not
 * reported back. Their turn has already answered, but the job is not done. */
function backgroundJobsPending(entries: TimelineItem[]): boolean {
  let started = 0;
  let reported = 0;
  let delivered = 0;
  for (const item of entries) {
    for (const entry of item?.messages || []) {
      const message = asLoose(entry?.message);
      const role = lowerRole(message.role || item.role);
      const parts = textParts(message);
      const read = (wanted: LooseRecord[]) =>
        wanted.map((part) => (typeof part.text === "string" ? part.text : "")).join("\n");
      if (role === "user") {
        if (isRuntimeNoticeMessage(message)) {
          reported += 1;
        } else if (!isInternalUserMessage(message)) {
          started = reported = delivered = 0;
        }
        continue;
      }
      // A single call and its result are shown as one assistant message.
      const results = role === "assistant" ? parts.filter(isToolResultPart) : parts;
      if (BACKGROUND_STARTED_RE.test(read(results))) {
        started += 1;
      }
      if (role === "assistant") {
        const said = parts.filter((part) => !isToolResultPart(part));
        delivered += (read(said).match(/^MEDIA:/gmu) || []).length;
      }
    }
  }
  return started > Math.max(reported, delivered);
}

/** Which run cards start open. The process stays on screen for as long as the
 * job is going and folds only once it is done, not between its turns. A job is
 * everything since the user's last message (follow-up turns woken by
 * background work included) plus the unfinished runs it carried on from. */
function markOpenJobs(timeline: TimelineItem[], waiting: boolean): TimelineItem[] {
  let lastHead = -1;
  timeline.forEach((item, index) => {
    if (isRealUserGroup(item)) {
      lastHead = index;
    }
  });
  const going =
    waiting || timeline.some((item, index) => index > lastHead && item?.processLive === true);
  let answered = false;
  let earlierJob = false;
  for (let index = timeline.length - 1; index >= 0; index -= 1) {
    const item = timeline[index];
    if (!item?.isProcessCard) {
      continue;
    }
    const current = index > lastHead;
    if (!current && !item.processUnfinished) {
      earlierJob = true;
    }
    item.processJob = current || !earlierJob;
    if (going && current) {
      item.processOpen = true;
    } else if (item.processLive || item.processUnfinished) {
      // A stopped or superseded run folds once a later run reached the answer.
      item.processOpen = Boolean(item.processLive) || !answered;
    } else {
      item.processOpen = false;
      answered = true;
    }
  }
  return timeline;
}

export function isCompactionEntry(item: TimelineItem | undefined): boolean {
  return (
    item?.kind === "group" &&
    (item.messages || []).some(
      (entry) => asLoose(asLoose(entry?.message)["__openclaw"]).kind === "compaction",
    )
  );
}

export function projectOrphanEntries(
  entries: TimelineItem[],
  getToolCalls: TimelineToolParser,
  maxRows: number,
  latestChunkIsLive = false,
  sessionKey?: string,
): TimelineItem[] {
  if (!entries.length) {
    return [];
  }
  // Compaction changes model context, not the run's completion state. After a
  // refresh its retained history can lack a user head; keep that active task's
  // narration visible on both sides of the divider rather than folding the
  // prefix as if it were already finished.
  if (latestChunkIsLive) {
    return projectTimelineTurn(entries, getToolCalls, maxRows, true, false, sessionKey);
  }
  const output: TimelineItem[] = [];
  let chunk: TimelineItem[] = [];
  const flush = () => {
    if (chunk.length) {
      output.push(...projectTimelineTurn(chunk, getToolCalls, maxRows, false, false, sessionKey));
    }
    chunk = [];
  };
  for (const entry of entries) {
    if (isCompactionEntry(entry)) {
      flush();
      output.push(entry);
    } else {
      chunk.push(entry);
    }
  }
  flush();
  return output;
}
