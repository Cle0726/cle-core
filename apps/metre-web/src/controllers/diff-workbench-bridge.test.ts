// Tests for the K8-3 diff + workbench real-data bridge. See the module
// header in `diff-workbench-bridge.ts` for scope.

import { describe, expect, it } from "vitest";
import {
  createDiffWorkbenchBridge,
  type DiffWorkbenchBridgeRpc,
  type DiffWorkbenchBridgeSnapshot,
} from "./diff-workbench-bridge.js";
import type { ThreadEventEnvelope } from "../transport/rpc-types.js";

class FakeRpc implements DiffWorkbenchBridgeRpc {
  readonly calls: Array<{ method: string; params: Readonly<Record<string, unknown>> | undefined }> = [];
  private readonly handlers = new Map<string, () => Promise<unknown>>();

  setHandler(method: string, handler: () => Promise<unknown>): void {
    this.handlers.set(method, handler);
  }

  async request(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown> {
    this.calls.push({ method, params });
    const handler = this.handlers.get(method);
    if (!handler) {
      throw new Error(`FakeRpc: no handler registered for "${method}"`);
    }
    return handler();
  }
}

let nextSequence = 1;

function patchEnvelope(
  threadId: string,
  payload: Readonly<Record<string, unknown>>,
  kind: "agent_patch" | "provider_event" = "agent_patch",
): ThreadEventEnvelope {
  return { sequence: nextSequence++, threadId, kind, payload };
}

describe("diff aggregation", () => {
  const quotedPatch = [
    String.raw`diff --git "a/\346\226\207.txt" "b/\346\226\207.txt"`,
    String.raw`--- "a/\346\226\207.txt"`,
    String.raw`+++ "b/\346\226\207.txt"`,
    "@@ -1 +1 @@",
    "-old",
    "+new",
  ].join("\n");

  it("retains a Git-quoted patch and replaces it by decoded path on a later event", () => {
    const bridge = createDiffWorkbenchBridge();
    bridge.setActiveThread("t1");
    bridge.ingestThreadEvent(patchEnvelope("t1", { diff: quotedPatch }));
    expect(bridge.getSnapshot().parsedDiff.files.map((file) => file.newPath)).toEqual(["文.txt"]);

    bridge.ingestThreadEvent(patchEnvelope("t1", { path: "文.txt", before: "new", after: "latest" }));
    expect(bridge.getSnapshot().parsedDiff.files).toHaveLength(1);
    expect(bridge.getSnapshot().diffText).toContain("+latest");
    expect(bridge.getSnapshot().diffText).not.toContain("+new");
  });

  it("keeps quoted files independent when a neighboring file is refreshed", () => {
    const bridge = createDiffWorkbenchBridge();
    bridge.setActiveThread("t1");
    const diff = ["diff --git a/a.txt b/a.txt", "--- a/a.txt", "+++ b/a.txt", "@@ -1 +1 @@", "-a", "+b", quotedPatch].join("\n");
    bridge.ingestThreadEvent(patchEnvelope("t1", { adapterKind: "turn_item.updated", diff }, "provider_event"));
    bridge.ingestThreadEvent(patchEnvelope("t1", { path: "a.txt", before: "b", after: "c" }));
    expect(bridge.getSnapshot().parsedDiff.files.map((file) => file.newPath)).toEqual(["a.txt", "文.txt"]);
    expect(bridge.getSnapshot().diffText).toContain(quotedPatch);
  });

  it("aggregates an agent_patch raw unified diff (possibly multi-file) into diffText and parsedDiff.files", () => {
    const rawDiff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,2 +1,2 @@",
      "-foo",
      "+bar",
      " baz",
      "diff --git a/src/b.ts b/src/b.ts",
      "--- a/src/b.ts",
      "+++ b/src/b.ts",
      "@@ -1,1 +1,1 @@",
      "-old",
      "+new",
    ].join("\n");

    const bridge = createDiffWorkbenchBridge();
    bridge.ingestThreadEvent(patchEnvelope("t1", { diff: rawDiff }));
    bridge.setActiveThread("t1");

    const snapshot = bridge.getSnapshot();
    expect(snapshot.diffText).toContain("src/a.ts");
    expect(snapshot.diffText).toContain("src/b.ts");
    expect(snapshot.parsedDiff.files).toHaveLength(2);

    const fileA = snapshot.parsedDiff.files.find((file) => file.newPath === "src/a.ts");
    expect(fileA?.status).toBe("modified");
    expect(fileA?.additions).toBe(1);
    expect(fileA?.deletions).toBe(1);

    const fileB = snapshot.parsedDiff.files.find((file) => file.newPath === "src/b.ts");
    expect(fileB?.additions).toBe(1);
    expect(fileB?.deletions).toBe(1);
  });

  it("synthesizes a valid diff from a structured turn_item.updated hunks payload", () => {
    const bridge = createDiffWorkbenchBridge();
    bridge.ingestThreadEvent(
      patchEnvelope(
        "t1",
        {
          adapterKind: "turn_item.updated",
          kind: "patch",
          path: "src/bar.ts",
          hunks: [
            {
              oldStart: 5,
              newStart: 5,
              header: "function foo() {",
              lines: [
                { type: "context", content: "  const x = 1;" },
                { type: "del", content: "  return x;" },
                { type: "add", content: "  return x + 1;" },
              ],
            },
          ],
        },
        "provider_event",
      ),
    );
    bridge.setActiveThread("t1");

    const snapshot = bridge.getSnapshot();
    expect(snapshot.parsedDiff.files).toHaveLength(1);
    const [file] = snapshot.parsedDiff.files;
    expect(file?.newPath).toBe("src/bar.ts");
    expect(file?.oldPath).toBe("src/bar.ts");
    expect(file?.status).toBe("modified");
    expect(file?.additions).toBe(1);
    expect(file?.deletions).toBe(1);
    expect(file?.hunks).toHaveLength(1);
    expect(file?.hunks[0]?.header).toBe("function foo() {");
    expect(file?.hunks[0]?.oldStart).toBe(5);
    expect(file?.hunks[0]?.newStart).toBe(5);
  });

  it("synthesizes a valid diff from a structured addedLines/removedLines payload", () => {
    const bridge = createDiffWorkbenchBridge();
    bridge.ingestThreadEvent(
      patchEnvelope("t1", {
        path: "src/baz.ts",
        addedLines: ["line one", "line two"],
        removedLines: ["old line"],
      }),
    );
    bridge.setActiveThread("t1");

    const snapshot = bridge.getSnapshot();
    expect(snapshot.parsedDiff.files).toHaveLength(1);
    const [file] = snapshot.parsedDiff.files;
    expect(file?.newPath).toBe("src/baz.ts");
    expect(file?.additions).toBe(2);
    expect(file?.deletions).toBe(1);
  });

  it("synthesizes a valid diff from a structured before/after payload", () => {
    const bridge = createDiffWorkbenchBridge();
    bridge.ingestThreadEvent(
      patchEnvelope("t1", {
        path: "src/qux.ts",
        before: "a\nb",
        after: "a\nb\nc",
      }),
    );
    bridge.setActiveThread("t1");

    const snapshot = bridge.getSnapshot();
    expect(snapshot.parsedDiff.files).toHaveLength(1);
    const [file] = snapshot.parsedDiff.files;
    expect(file?.newPath).toBe("src/qux.ts");
    expect(file?.additions).toBe(3);
    expect(file?.deletions).toBe(2);
  });

  it("ingests a batch of envelopes with ingestThreadEvents and merges per-file blocks for the same thread", () => {
    const bridge = createDiffWorkbenchBridge();
    bridge.ingestThreadEvents([
      patchEnvelope("t1", { path: "src/one.ts", before: "x", after: "y" }),
      patchEnvelope("t1", { path: "src/two.ts", before: "p", after: "q" }),
    ]);
    bridge.setActiveThread("t1");

    const snapshot = bridge.getSnapshot();
    expect(snapshot.parsedDiff.files).toHaveLength(2);
  });

  it("ignores envelopes that carry no recognizable diff payload", () => {
    const bridge = createDiffWorkbenchBridge();
    bridge.ingestThreadEvent({ sequence: nextSequence++, threadId: "t1", kind: "agent_patch", payload: {} });
    bridge.ingestThreadEvent({
      sequence: nextSequence++,
      threadId: "t1",
      kind: "provider_event",
      payload: { adapterKind: "turn_item.updated", kind: "message" },
    });
    bridge.ingestThreadEvent({ sequence: nextSequence++, threadId: "t1", kind: "unrelated_kind", payload: { diff: "ignored" } });
    bridge.setActiveThread("t1");

    expect(bridge.getSnapshot().diffText).toBe("");
    expect(bridge.getSnapshot().parsedDiff.files).toHaveLength(0);
  });
});

describe("per-thread isolation", () => {
  it("keeps diff state isolated per thread when switching active thread", () => {
    const bridge = createDiffWorkbenchBridge();
    bridge.ingestThreadEvent(patchEnvelope("t1", { path: "src/one.ts", before: "", after: "line" }));
    bridge.ingestThreadEvent(patchEnvelope("t2", { path: "src/two.ts", before: "", after: "other" }));

    bridge.setActiveThread("t1");
    const snapshotT1 = bridge.getSnapshot();
    expect(snapshotT1.activeThreadId).toBe("t1");
    expect(snapshotT1.diffText).toContain("src/one.ts");
    expect(snapshotT1.diffText).not.toContain("src/two.ts");

    bridge.setActiveThread("t2");
    const snapshotT2 = bridge.getSnapshot();
    expect(snapshotT2.activeThreadId).toBe("t2");
    expect(snapshotT2.diffText).toContain("src/two.ts");
    expect(snapshotT2.diffText).not.toContain("src/one.ts");

    bridge.setActiveThread("t1");
    expect(bridge.getSnapshot().diffText).toContain("src/one.ts");
  });

  it("returns empty diff text and no diffError for a thread with no active selection", () => {
    const bridge = createDiffWorkbenchBridge();
    bridge.ingestThreadEvent(patchEnvelope("t1", { path: "src/one.ts", before: "", after: "line" }));

    const snapshot = bridge.getSnapshot();
    expect(snapshot.activeThreadId).toBeNull();
    expect(snapshot.diffText).toBe("");
    expect(snapshot.diffError).toBeNull();
  });
});

describe("diff RPC refresh", () => {
  it("overrides aggregated diff text with the RPC result and clears diffError on success", async () => {
    const rpc = new FakeRpc();
    const rpcDiff = ["diff --git a/x b/x", "--- a/x", "+++ b/x", "@@ -1,1 +1,1 @@", "-old", "+new"].join("\n");
    rpc.setHandler("pinkie.engines.diff", async () => ({ diffText: rpcDiff }));

    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: false, terminal: false, diffRpc: true }, rpc });
    bridge.ingestThreadEvent(patchEnvelope("t1", { path: "src/aggregated.ts", before: "", after: "aggregated" }));
    bridge.setActiveThread("t1");

    await bridge.refreshDiff("t1");

    const snapshot = bridge.getSnapshot();
    expect(snapshot.diffText).toBe(rpcDiff);
    expect(snapshot.diffError).toBeNull();
    expect(rpc.calls).toHaveLength(1);
    expect(rpc.calls[0]?.method).toBe("pinkie.engines.diff");
  });

  it("falls back to the aggregated diff text and records diffError on RPC failure", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("pinkie.engines.diff", async () => {
      throw new Error("network down");
    });

    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: false, terminal: false, diffRpc: true }, rpc });
    bridge.ingestThreadEvent(patchEnvelope("t1", { path: "src/aggregated.ts", before: "", after: "aggregated" }));
    bridge.setActiveThread("t1");
    const aggregatedBefore = bridge.getSnapshot().diffText;

    await bridge.refreshDiff("t1");

    const snapshot = bridge.getSnapshot();
    expect(snapshot.diffText).toBe(aggregatedBefore);
    expect(snapshot.diffError).toBe("刷新差异失败，已回退到事件聚合结果：network down");
  });

  it("records diffError when the RPC result shape is unrecognized", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("pinkie.engines.diff", async () => 42);

    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: false, terminal: false, diffRpc: true }, rpc });
    bridge.ingestThreadEvent(patchEnvelope("t1", { path: "src/aggregated.ts", before: "", after: "aggregated" }));
    bridge.setActiveThread("t1");

    await bridge.refreshDiff("t1");

    expect(bridge.getSnapshot().diffError).toContain("diff RPC 返回了无法识别的结果");
  });

  it("is a no-op when diffRpc capability is disabled, even with an rpc port provided", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("pinkie.engines.diff", async () => ({ diffText: "ignored" }));

    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: false, terminal: false, diffRpc: false }, rpc });
    bridge.ingestThreadEvent(patchEnvelope("t1", { path: "src/aggregated.ts", before: "", after: "aggregated" }));
    bridge.setActiveThread("t1");
    const before = bridge.getSnapshot();

    await bridge.refreshDiff("t1");

    expect(rpc.calls).toHaveLength(0);
    expect(bridge.getSnapshot()).toEqual(before);
  });

  it("is a no-op when diffRpc capability is enabled but no rpc port is provided", async () => {
    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: false, terminal: false, diffRpc: true } });
    bridge.ingestThreadEvent(patchEnvelope("t1", { path: "src/aggregated.ts", before: "", after: "aggregated" }));
    bridge.setActiveThread("t1");

    await expect(bridge.refreshDiff("t1")).resolves.toBeUndefined();
    expect(bridge.getSnapshot().diffError).toBeNull();
  });

  it("clears a cached RPC override once fresher event data arrives for the same thread", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("pinkie.engines.diff", async () => ({
      diffText: ["diff --git a/x b/x", "--- a/x", "+++ b/x", "@@ -1,1 +1,1 @@", "-old", "+new"].join("\n"),
    }));

    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: false, terminal: false, diffRpc: true }, rpc });
    bridge.ingestThreadEvent(patchEnvelope("t1", { path: "src/one.ts", before: "", after: "first" }));
    bridge.setActiveThread("t1");

    await bridge.refreshDiff("t1");
    expect(bridge.getSnapshot().diffText).toContain("diff --git a/x b/x");

    bridge.ingestThreadEvent(patchEnvelope("t1", { path: "src/two.ts", before: "", after: "second" }));

    const snapshot = bridge.getSnapshot();
    expect(snapshot.diffText).not.toContain("diff --git a/x b/x");
    expect(snapshot.diffText).toContain("src/one.ts");
    expect(snapshot.diffText).toContain("src/two.ts");
  });
});

describe("unsupported capability guard", () => {
  it("never adds a tab when fileRead and terminal capabilities are both disabled", async () => {
    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: false, terminal: false } });

    const fileOutcome = await bridge.openFileTab("src/readme.md");
    expect(fileOutcome).toEqual({ opened: false, reason: "unsupported" });

    const terminalOutcome = bridge.openTerminalTab("sess1");
    expect(terminalOutcome).toEqual({ opened: false, reason: "unsupported" });

    const dataOutcome = bridge.ingestTerminalEvent("terminal.data", { sessionId: "sess1", data: "x" });
    expect(dataOutcome).toEqual({ opened: false, reason: "unsupported" });

    const exitOutcome = bridge.ingestTerminalEvent("terminal.exit", { sessionId: "sess1", exitCode: 0 });
    expect(exitOutcome).toEqual({ opened: false, reason: "unsupported" });

    const snapshot = bridge.getSnapshot();
    expect(snapshot.tabsState.tabs).toEqual([]);
    expect(snapshot.tabsState.activeTabId).toBeNull();
    expect(snapshot.capabilities.fileRead).toBe(false);
    expect(snapshot.capabilities.terminal).toBe(false);
  });

  it("gates openFileTab alone when only fileRead is disabled, independent of a valid path", async () => {
    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: false, terminal: true } });
    const outcome = await bridge.openFileTab("src/readme.md");
    expect(outcome).toEqual({ opened: false, reason: "unsupported" });
    expect(bridge.getSnapshot().tabsState.tabs).toEqual([]);
  });

  it("gates terminal tabs alone when only terminal is disabled", () => {
    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: true, terminal: false } });
    const outcome = bridge.openTerminalTab("sess1");
    expect(outcome).toEqual({ opened: false, reason: "unsupported" });
    expect(bridge.getSnapshot().tabsState.tabs).toEqual([]);
  });
});

describe("openFileTab with fileRead capability", () => {
  it("loads file content via RPC and exposes it in activeContent", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("pinkie.fs.read", async () => ({ content: "hello world" }));
    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: true, terminal: false }, rpc });

    const outcome = await bridge.openFileTab("src/readme.md");
    expect(outcome.opened).toBe(true);

    const snapshot = bridge.getSnapshot();
    expect(snapshot.activeContent).toBe("hello world");
    expect(snapshot.tabsState.tabs).toHaveLength(1);
    expect(snapshot.tabsState.tabs[0]?.kind).toBe("file");
    expect(snapshot.tabsState.tabs[0]?.path).toBe("src/readme.md");
    expect(rpc.calls[0]?.method).toBe("pinkie.fs.read");
    expect(rpc.calls[0]?.params).toEqual({ path: "src/readme.md" });
  });

  it("accepts a plain string RPC result as file content", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("pinkie.fs.read", async () => "plain text content");
    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: true, terminal: false }, rpc });

    await bridge.openFileTab("src/plain.txt");
    expect(bridge.getSnapshot().activeContent).toBe("plain text content");
  });

  it("opens the tab but records a tabOutputs error when the RPC read rejects", async () => {
    const rpc = new FakeRpc();
    rpc.setHandler("pinkie.fs.read", async () => {
      throw new Error("boom");
    });
    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: true, terminal: false }, rpc });

    const outcome = await bridge.openFileTab("src/broken.ts");
    expect(outcome.opened).toBe(true);

    const snapshot = bridge.getSnapshot();
    expect(snapshot.activeContent).toBe("");
    const tabId = outcome.tabId as string;
    expect(snapshot.tabOutputs[tabId]?.error).toBe("boom");
  });

  it("records an error when fileRead is enabled but no RPC port is provided", async () => {
    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: true, terminal: false } });

    const outcome = await bridge.openFileTab("src/no-rpc.ts");
    expect(outcome.opened).toBe(true);

    const snapshot = bridge.getSnapshot();
    expect(snapshot.activeContent).toBe("");
    const tabId = outcome.tabId as string;
    expect(snapshot.tabOutputs[tabId]?.error).toBe("未提供 RPC 端口，无法读取文件内容");
  });

  it("rejects an invalid path without opening a tab", async () => {
    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: true, terminal: false } });
    const outcome = await bridge.openFileTab("../escape.ts");
    expect(outcome).toEqual({ opened: false, reason: "invalid_path" });
    expect(bridge.getSnapshot().tabsState.tabs).toEqual([]);
  });
});

describe("terminal tabs with terminal capability", () => {
  it("appends terminal.data output bounded by terminalBufferLimit and records terminal.exit state", () => {
    const bridge = createDiffWorkbenchBridge({
      capabilities: { fileRead: false, terminal: true },
      terminalBufferLimit: 10,
    });

    const opened = bridge.openTerminalTab("sess1");
    expect(opened.opened).toBe(true);
    const tabId = opened.tabId as string;

    bridge.ingestTerminalEvent("terminal.data", { sessionId: "sess1", data: "0123456789ABCDEF" });
    expect(bridge.getSnapshot().tabOutputs[tabId]?.content).toBe("6789ABCDEF");

    bridge.ingestTerminalEvent("terminal.data", { sessionId: "sess1", data: "XY" });
    expect(bridge.getSnapshot().tabOutputs[tabId]?.content).toBe("89ABCDEFXY");

    const exitOutcome = bridge.ingestTerminalEvent("terminal.exit", { sessionId: "sess1", exitCode: 2 });
    expect(exitOutcome.opened).toBe(true);
    const output = bridge.getSnapshot().tabOutputs[tabId];
    expect(output?.exited).toBe(true);
    expect(output?.exitCode).toBe(2);
  });

  it("accepts the 'chunk' field name as an alias for terminal.data payloads", () => {
    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: false, terminal: true } });
    const opened = bridge.openTerminalTab("sess1");
    const tabId = opened.tabId as string;

    bridge.ingestTerminalEvent("terminal.data", { sessionId: "sess1", chunk: "hello" });
    expect(bridge.getSnapshot().tabOutputs[tabId]?.content).toBe("hello");
  });

  it.each(["terminal", "file"] as const)("drops evicted terminal output when opening a %s tab", async (kind) => {
    let now = 0;
    const rpc = new FakeRpc();
    rpc.setHandler("pinkie.fs.read", async () => "file contents");
    const bridge = createDiffWorkbenchBridge({
      capabilities: { fileRead: true, terminal: true },
      maxTabs: 2,
      now: () => ++now,
      rpc,
    });
    bridge.openTerminalTab("old");
    bridge.ingestTerminalEvent("terminal.data", { sessionId: "old", data: "old output" });
    bridge.openTerminalTab("keep");
    bridge.ingestTerminalEvent("terminal.data", { sessionId: "keep", data: "keep output" });

    const opening = kind === "terminal" ? bridge.openTerminalTab("new") : bridge.openFileTab("new.txt");
    // Eviction takes effect even while a newly opened file is waiting on its RPC.
    const snapshot = bridge.getSnapshot();
    expect(snapshot.tabsState.tabs.map((tab) => tab.id)).not.toContain("terminal:old");
    expect(snapshot.tabOutputs["terminal:old"]).toBeUndefined();
    expect(snapshot.tabOutputs["terminal:keep"]?.content).toBe("keep output");
    for (const event of ["terminal.data", "terminal.exit"] as const) {
      expect(bridge.ingestTerminalEvent(event, { sessionId: "old", data: "late", exitCode: 1 })).toEqual({
        opened: false, reason: "not_found",
      });
    }
    expect((await opening).opened).toBe(true);
    bridge.openTerminalTab("old");
    expect(bridge.getSnapshot().tabOutputs["terminal:old"]).toEqual({
      content: "", exited: false, exitCode: null, error: null,
    });
  });

  it("returns not_found for a terminal event on a session that was never opened", () => {
    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: false, terminal: true } });
    const outcome = bridge.ingestTerminalEvent("terminal.data", { sessionId: "unknown", data: "x" });
    expect(outcome).toEqual({ opened: false, reason: "not_found" });
  });

  it("returns invalid_path for a malformed terminal event payload", () => {
    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: false, terminal: true } });
    bridge.openTerminalTab("sess1");
    expect(bridge.ingestTerminalEvent("terminal.data", {})).toEqual({ opened: false, reason: "invalid_path" });
    expect(bridge.ingestTerminalEvent("terminal.data", null)).toEqual({ opened: false, reason: "invalid_path" });
  });

  it("records a null exitCode when terminal.exit omits a numeric exit code", () => {
    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: false, terminal: true } });
    const opened = bridge.openTerminalTab("sess1");
    const tabId = opened.tabId as string;

    bridge.ingestTerminalEvent("terminal.exit", { sessionId: "sess1" });
    expect(bridge.getSnapshot().tabOutputs[tabId]?.exitCode).toBeNull();
    expect(bridge.getSnapshot().tabOutputs[tabId]?.exited).toBe(true);
  });
});

describe("selecting and closing tabs via workbench-tabs-store", () => {
  it("switches the active tab on selectTab and removes the tab plus its output on closeTab", () => {
    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: false, terminal: true } });

    const openedA = bridge.openTerminalTab("sess-a");
    const openedB = bridge.openTerminalTab("sess-b");
    const tabIdA = openedA.tabId as string;
    const tabIdB = openedB.tabId as string;

    expect(bridge.getSnapshot().tabsState.activeTabId).toBe(tabIdB);

    bridge.selectTab(tabIdA);
    expect(bridge.getSnapshot().tabsState.activeTabId).toBe(tabIdA);

    const closeResult = bridge.closeTab(tabIdA);
    expect(closeResult.blockedByDirtyState).toBe(false);

    const snapshot = bridge.getSnapshot();
    expect(snapshot.tabsState.tabs.map((tab) => tab.id)).toEqual([tabIdB]);
    expect(snapshot.tabsState.activeTabId).toBe(tabIdB);
    expect(snapshot.tabOutputs[tabIdA]).toBeUndefined();
  });

  it("is a no-op when closing a tab id that does not exist", () => {
    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: false, terminal: true } });
    bridge.openTerminalTab("sess-a");
    const before = bridge.getSnapshot().tabsState;

    const result = bridge.closeTab("terminal:does-not-exist");
    expect(result.blockedByDirtyState).toBe(false);
    expect(bridge.getSnapshot().tabsState).toEqual(before);
  });
});

describe("subscribe and dispose", () => {
  it("notifies subscribers on mutation and stops notifying after unsubscribe", () => {
    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: false, terminal: true } });
    const seen: DiffWorkbenchBridgeSnapshot[] = [];
    const unsubscribe = bridge.subscribe((snapshot) => seen.push(snapshot));

    bridge.openTerminalTab("sess1");
    expect(seen).toHaveLength(1);

    unsubscribe();
    bridge.openTerminalTab("sess2");
    expect(seen).toHaveLength(1);
  });

  it("stops emitting to subscribers after dispose", () => {
    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: false, terminal: true } });
    const seen: DiffWorkbenchBridgeSnapshot[] = [];
    bridge.subscribe((snapshot) => seen.push(snapshot));

    bridge.dispose();
    bridge.openTerminalTab("sess1");
    expect(seen).toHaveLength(0);
  });
});

describe("late workbench replies", () => {
  function setup(method: string) {
    const rpc = new FakeRpc();
    let resolve!: (text: string) => void;
    let reject!: (error: Error) => void;
    const pending = new Promise<string>((ok, fail) => {
      resolve = ok;
      reject = fail;
    });
    rpc.setHandler(method, () => pending);
    const bridge = createDiffWorkbenchBridge({
      rpc, maxTabs: 1, capabilities: { diffRpc: true, fileRead: true, terminal: true },
    });
    bridge.setActiveThread("one");
    return { bridge, rpc, resolve, reject };
  }

  it.each(["success", "failure"])("ignores a superseded refresh %s without losing another thread", async (result) => {
    const { bridge, rpc, resolve, reject } = setup("pinkie.engines.diff");
    const first = bridge.refreshDiff("one");
    const other = bridge.refreshDiff("two");
    rpc.setHandler("pinkie.engines.diff", async () => "latest");
    await bridge.refreshDiff("one");
    if (result === "success") {
      resolve("earlier");
    } else {
      reject(new Error("offline"));
    }
    await Promise.all([first, other]);
    expect(bridge.getSnapshot()).toMatchObject({ diffText: "latest", diffError: null });
    bridge.setActiveThread("two");
    if (result === "success") {
      expect(bridge.getSnapshot().diffText).toBe("earlier");
    } else {
      expect(bridge.getSnapshot().diffError).toContain("offline");
    }
  });

  it("keeps a patch received during refresh", async () => {
    const { bridge, resolve } = setup("pinkie.engines.diff");
    const refresh = bridge.refreshDiff("one");
    bridge.ingestThreadEvent(patchEnvelope("one", { path: "a.ts", before: "", after: "live" }));
    resolve("old");
    await refresh;
    expect(bridge.getSnapshot().diffText).toContain("+live");
  });

  it("falls back to events after a previously successful refresh fails", async () => {
    const { bridge, rpc, resolve } = setup("pinkie.engines.diff");
    bridge.ingestThreadEvent(patchEnvelope("one", { path: "a.ts", before: "", after: "local" }));
    resolve("cached");
    await bridge.refreshDiff("one");
    rpc.setHandler("pinkie.engines.diff", async () => { throw new Error("offline"); });
    await bridge.refreshDiff("one");
    expect(bridge.getSnapshot().diffError).toContain("offline");
    expect(bridge.getSnapshot().diffText).toContain("+local");
  });

  it.each(["close", "evict", "dispose"])("drops an unfinished file read on %s", async (action) => {
    const { bridge, resolve } = setup("pinkie.fs.read");
    const read = bridge.openFileTab("a.ts");
    if (action === "close") {
      bridge.closeTab("file:a.ts");
    } else if (action === "evict") {
      bridge.openTerminalTab("terminal");
    } else {
      bridge.dispose();
    }
    resolve("late");
    await read;
    expect(bridge.getSnapshot().tabOutputs["file:a.ts"]).toBeUndefined();
  });

  it("keeps the reopened file when the original read fails late", async () => {
    const { bridge, rpc, reject } = setup("pinkie.fs.read");
    const first = bridge.openFileTab("a.ts");
    bridge.closeTab("file:a.ts");
    rpc.setHandler("pinkie.fs.read", async () => "new");
    await bridge.openFileTab("a.ts");
    reject(new Error("old failure"));
    await first;
    expect(bridge.getSnapshot().activeContent).toBe("new");
    bridge.openTerminalTab("terminal");
    expect(bridge.getSnapshot().tabOutputs["file:a.ts"]).toBeUndefined();
  });
});

it("keeps CRLF files independent when refreshing one path", () => {
  const bridge = createDiffWorkbenchBridge();
  bridge.setActiveThread("t1");
  const diff = ["diff --git a/a b/a", "@@ -1 +1 @@", "-old", "+one",
    "diff --git a/b b/b", "@@ -1 +1 @@", "-old", "+two"].join("\r\n");
  bridge.ingestThreadEvent(patchEnvelope("t1", { diff }));
  bridge.ingestThreadEvent(patchEnvelope("t1", { path: "a", before: "one", after: "latest" }));
  const { parsedDiff, diffText } = bridge.getSnapshot();
  expect(parsedDiff.files.map((file) => file.newPath)).toEqual(["a", "b"]);
  expect(diffText).toContain("+two");
  expect(diffText).not.toContain("+one");
});

it.each(["content", "text", "data"])("accepts empty file content in the %s field", async (field) => {
  const rpc = new FakeRpc();
  rpc.setHandler("pinkie.fs.read", async () => ({ [field]: "" }));
  const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: true, terminal: false }, rpc });
  const outcome = await bridge.openFileTab("empty.txt");
  expect(bridge.getSnapshot().tabOutputs[outcome.tabId!]).toMatchObject({ content: "", error: null });
});
