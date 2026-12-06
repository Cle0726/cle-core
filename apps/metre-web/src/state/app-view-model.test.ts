import { describe, expect, it } from "vitest";
import type { GatewayConnectionState } from "../transport/gateway-client.js";
import type { PendingRequestRecord, SessionRow, ThreadEventEnvelope } from "../transport/rpc-types.js";
import type { ComposerQueueItem } from "./composer-queue-store.js";
import type { ThreadTurnItem } from "./thread-store.js";
import {
  buildAppViewModel,
  computeWriteDisabled,
  redactTimelineForLock,
  type AppViewModelInput,
} from "./app-view-model.js";

function baseInput(overrides: Partial<AppViewModelInput> = {}): AppViewModelInput {
  return {
    connection: "connected",
    lockStatus: null,
    sessions: [],
    sessionFilter: "all",
    selectedKey: null,
    timelineItems: [],
    pinBar: { items: [] },
    homeStage: null,
    recapBar: null,
    composerQueueItems: [],
    quotedReply: null,
    scoreEvents: [],
    diffFiles: [],
    workbench: { tabs: [], activeTabId: null },
    sideAsk: { status: "idle" },
    memoryItems: [],
    memoryEdit: { editingId: null, draft: "" },
    sidePanelLayout: { mode: "dock", panelWidth: 480 },
    ownPendingRecords: [],
    descendantPendingRecords: [],
    toastQueue: { items: [] },
    ...overrides,
  };
}

function session(key: string, extra: Partial<SessionRow> = {}): SessionRow {
  return { key, label: key, ...extra };
}

function pendingRecord(id: string, extra: Partial<PendingRequestRecord> = {}): PendingRequestRecord {
  return {
    id,
    threadId: "t1",
    source: "user_question",
    state: "pending",
    createdAt: 0,
    ...extra,
  };
}

function eventTurnItem(id: string, sequence: number, threadId = "t1"): ThreadTurnItem {
  return {
    type: "event",
    id,
    sequence,
    threadId,
    kind: "agent_patch",
    envelope: { sequence, threadId, kind: "agent_patch" },
  };
}

describe("computeWriteDisabled", () => {
  it("is false only when fully connected", () => {
    expect(computeWriteDisabled("connected")).toBe(false);
  });

  it.each<GatewayConnectionState>(["disconnected", "connecting", "reconnecting"])(
    "is true for %s",
    (state) => {
      expect(computeWriteDisabled(state)).toBe(true);
    },
  );
});

describe("redactTimelineForLock", () => {
  it("returns the same reference when unlocked", () => {
    const items = [eventTurnItem("a", 1)];
    expect(redactTimelineForLock(items, false)).toBe(items);
  });

  it("clears every item when locked", () => {
    const items = [eventTurnItem("a", 1), eventTurnItem("b", 2)];
    expect(redactTimelineForLock(items, true)).toEqual([]);
  });

  it("returns the same empty-array reference regardless of lock state", () => {
    const empty: readonly ThreadTurnItem[] = [];
    expect(redactTimelineForLock(empty, true)).toBe(empty);
    expect(redactTimelineForLock(empty, false)).toBe(empty);
  });
});

describe("buildAppViewModel", () => {
  it("derives writeDisabled from connection state", () => {
    expect(buildAppViewModel(baseInput({ connection: "connected" })).writeDisabled).toBe(false);
    expect(buildAppViewModel(baseInput({ connection: "reconnecting" })).writeDisabled).toBe(true);
    expect(buildAppViewModel(baseInput({ connection: "disconnected" })).writeDisabled).toBe(true);
  });

  it("treats a missing lock status as unlocked", () => {
    expect(buildAppViewModel(baseInput({ lockStatus: null })).locked).toBe(false);
  });

  it("reads locked strictly off lockStatus.locked", () => {
    const locked = buildAppViewModel(
      baseInput({
        lockStatus: { locked: true, required: true, unlocked: false, lockedUntil: 0, configured: true },
      }),
    );
    expect(locked.locked).toBe(true);

    const unlocked = buildAppViewModel(
      baseInput({
        lockStatus: { locked: false, required: true, unlocked: true, lockedUntil: 0, configured: true },
      }),
    );
    expect(unlocked.locked).toBe(false);
  });

  it("filters the sidebar session tree by the active filter", () => {
    const sessions = [session("running-1", { hasActiveRun: true }), session("done-1", { hasActiveRun: false })];
    const vm = buildAppViewModel(baseInput({ sessions, sessionFilter: "running", selectedKey: "running-1" }));
    expect(vm.sidebar.tree.map((node) => node.session.key)).toEqual(["running-1"]);
    expect(vm.sidebar.filter).toBe("running");
    expect(vm.sidebar.selectedKey).toBe("running-1");
  });

  it("passes the timeline and pin bar through unchanged while unlocked", () => {
    const timelineItems = [eventTurnItem("a", 1)];
    const pinBar = { items: [{ turnId: "a", sequence: 1, pinnedAt: 0, preview: "hello" }] };
    const vm = buildAppViewModel(baseInput({ timelineItems, pinBar, lockStatus: null }));
    expect(vm.session.timeline).toBe(timelineItems);
    expect(vm.session.pinBar).toBe(pinBar);
  });

  it("blanks the timeline and masks the pin bar while locked", () => {
    const timelineItems = [eventTurnItem("a", 1)];
    const pinBar = { items: [{ turnId: "a", sequence: 1, pinnedAt: 0, preview: "hello" }] };
    const vm = buildAppViewModel(
      baseInput({
        timelineItems,
        pinBar,
        lockStatus: { locked: true, required: true, unlocked: false, lockedUntil: 0, configured: true },
      }),
    );
    expect(vm.session.timeline).toEqual([]);
    expect(vm.session.pinBar).not.toBe(pinBar);
    // Identity (turnId/sequence) must survive redaction even though the preview is masked.
    expect(vm.session.pinBar.items.map((item) => ({ turnId: item.turnId, sequence: item.sequence }))).toEqual([
      { turnId: "a", sequence: 1 },
    ]);
  });

  it("redacts the toast queue only while locked", () => {
    const toastQueue = {
      items: [
        {
          id: "t1",
          message: "hello",
          kind: "info" as const,
          createdAt: 0,
          durationMs: 4000,
          expiresAt: 4000,
          pausedAt: null,
        },
      ],
    };
    const unlocked = buildAppViewModel(baseInput({ toastQueue, lockStatus: null }));
    expect(unlocked.toast).toBe(toastQueue);

    const locked = buildAppViewModel(
      baseInput({
        toastQueue,
        lockStatus: { locked: true, required: true, unlocked: false, lockedUntil: 0, configured: true },
      }),
    );
    expect(locked.toast).not.toBe(toastQueue);
    expect(locked.toast.items).toHaveLength(1);
  });

  it("narrows the composer queue to the selected session", () => {
    const composerQueueItems: ComposerQueueItem[] = [
      { id: "1", text: "for a", sessionKey: "a" },
      { id: "2", text: "for b", sessionKey: "b" },
      { id: "3", text: "global" },
    ];
    const vm = buildAppViewModel(baseInput({ composerQueueItems, selectedKey: "a" }));
    expect(vm.composer.queue.map((item) => item.id)).toEqual(["1", "3"]);
  });

  it("passes the quoted reply through unchanged", () => {
    const quotedReply = { messageId: "m1", excerpt: "quoted text" };
    const vm = buildAppViewModel(baseInput({ quotedReply }));
    expect(vm.composer.quotedReply).toBe(quotedReply);
  });

  it("merges own and descendant pending records into the approval queue, pending-only", () => {
    const ownPendingRecords = [
      pendingRecord("own-pending", { source: "exec_approval", createdAt: 10 }),
      pendingRecord("own-resolved", { source: "exec_approval", state: "resolved", createdAt: 5 }),
    ];
    const descendantPendingRecords = [pendingRecord("desc-pending", { source: "exec_approval", createdAt: 1 })];
    const vm = buildAppViewModel(baseInput({ ownPendingRecords, descendantPendingRecords }));
    const allIds = [vm.approval.primary, ...vm.approval.queued].filter((item) => item !== null).map((item) => item!.id);
    expect(allIds.toSorted()).toEqual(["desc-pending", "own-pending"]);
    // The oldest pending item (by createdAt) is primary.
    expect(vm.approval.primary?.id).toBe("desc-pending");
  });

  it("feeds the merged pending records (own + descendant) into the score's pending section", () => {
    const sessions = [session("child-1")];
    const ownPendingRecords = [
      pendingRecord("own-q", { source: "user_question", payload: { sessionKey: "child-1", summary: "own?" } }),
    ];
    const descendantPendingRecords = [
      pendingRecord("desc-q", { source: "user_question", payload: { sessionKey: "child-1", summary: "desc?" } }),
    ];
    const vm = buildAppViewModel(baseInput({ sessions, ownPendingRecords, descendantPendingRecords }));
    expect(vm.sidePanel.score.pending.map((item) => item.id).toSorted()).toEqual(["desc-q", "own-q"]);
  });

  it("builds the score view from sessions and scoreEvents", () => {
    const sessions = [session("child-1", { hasActiveRun: true })];
    const scoreEvents: ThreadEventEnvelope[] = [
      { sequence: 1, threadId: "child-1", kind: "agent_patch", payload: { path: "a.ts", added: 3, removed: 1 } },
    ];
    const vm = buildAppViewModel(baseInput({ sessions, scoreEvents }));
    expect(vm.sidePanel.score.voices.map((voice) => voice.key)).toEqual(["child-1"]);
    expect(vm.sidePanel.score.changes).toEqual([{ sessionKey: "child-1", path: "a.ts", added: 3, removed: 1 }]);
  });

  it("builds an empty diff tree and zeroed summary when there are no diff files", () => {
    const vm = buildAppViewModel(baseInput({ diffFiles: [] }));
    expect(vm.sidePanel.diff.tree).toEqual([]);
    expect(vm.sidePanel.diff.summary.fileCount).toBe(0);
  });

  it("passes through home stage, recap bar, workbench, side-ask, memory, and layout unchanged", () => {
    const homeStage = { catStatus: "idle", guideText: "hi" };
    const recapBar = { month: "2026-12", lines: ["did stuff"], short: true };
    const workbench = { tabs: [], activeTabId: null };
    const sideAsk = { status: "idle" as const };
    const memoryItems = [{ id: "m1", category: "c", categoryName: "C", text: "note", pinned: false, updatedAt: 0 }];
    const memoryEdit = { editingId: null, draft: "" };
    const sidePanelLayout = { mode: "dock" as const, panelWidth: 500 };
    const vm = buildAppViewModel(
      baseInput({ homeStage, recapBar, workbench, sideAsk, memoryItems, memoryEdit, sidePanelLayout }),
    );
    expect(vm.session.homeStage).toBe(homeStage);
    expect(vm.session.recapBar).toBe(recapBar);
    expect(vm.sidePanel.workbench).toBe(workbench);
    expect(vm.sidePanel.sideAsk).toBe(sideAsk);
    expect(vm.sidePanel.memory.items).toBe(memoryItems);
    expect(vm.sidePanel.memory.edit).toBe(memoryEdit);
    expect(vm.sidePanel.layout).toBe(sidePanelLayout);
  });
});
