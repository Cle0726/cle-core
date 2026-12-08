// K8-3 lane W8: unit tests for `diff-workbench-wire.ts`. No DOM mounting --
// `DiffWorkbenchWireTarget` is satisfied by a plain in-memory `EventTarget`,
// matching how `main.ts` wires this against `<metre-app>` without requiring
// a full custom-element registry here.

import { describe, expect, it, vi } from "vitest";
import {
  bindDiffWorkbenchLive,
  projectDiffWorkbenchModel,
  type DiffWorkbenchWireHandle,
} from "./diff-workbench-wire.js";
import { createDiffWorkbenchBridge } from "./diff-workbench-bridge.js";
import type { ThreadEventEnvelope } from "../transport/rpc-types.js";
import { parseUnifiedDiff } from "../components/diff/diff-parser.ts";
import { buildDiffFileTree, flattenDiffFileTree, summarizeDiffFiles } from "../components/diff/diff-tree-store.ts";

function agentPatchEnvelope(threadId: string, path: string, diff: string, sequence = 1): ThreadEventEnvelope {
  return { sequence, threadId, kind: "agent_patch", payload: { path, diff } };
}

function makeDiff(oldLine: string, newLine: string, path = "a.ts"): string {
  return [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,1 +1,1 @@`,
    `-${oldLine}`,
    `+${newLine}`,
  ].join("\n");
}

describe("projectDiffWorkbenchModel", () => {
  it("maps diffText, tabs, activeTabId, and activeContent from a bridge snapshot", () => {
    const bridge = createDiffWorkbenchBridge({ capabilities: { fileRead: false, terminal: true } });
    bridge.ingestThreadEvent(agentPatchEnvelope("t1", "a.ts", makeDiff("old", "new")));
    bridge.setActiveThread("t1");
    bridge.openTerminalTab("s1", "终端1");

    const fields = projectDiffWorkbenchModel(bridge.getSnapshot());
    expect(fields.diffText).toContain("diff --git a/a.ts b/a.ts");
    expect(fields.workbenchTabs).toHaveLength(1);
    expect(fields.workbenchTabs[0]?.id).toBe("terminal:s1");
    expect(fields.workbenchActiveTabId).toBe("terminal:s1");
    expect(fields.workbenchActiveContent).toBe("");
  });
});

describe("bindDiffWorkbenchLive: thread events", () => {
  it("ingests agent_patch for the active thread and switches diffText cleanly on thread change", () => {
    const target = new EventTarget();
    const onChange = vi.fn();
    const handle = bindDiffWorkbenchLive({
      target,
      getConnectionState: () => "connected",
      onChange,
    });

    handle.setActiveThread("t1");
    onChange.mockClear();
    handle.ingestThreadEvent(agentPatchEnvelope("t1", "a.ts", makeDiff("old", "new")));

    expect(onChange).toHaveBeenCalled();
    expect(handle.getModelFields().diffText).toContain("+new");

    handle.ingestThreadEvent(agentPatchEnvelope("t2", "b.ts", makeDiff("foo", "bar")));
    expect(handle.getModelFields().diffText).toContain("+new"); // still thread t1's diff

    handle.setActiveThread("t2");
    expect(handle.getModelFields().diffText).toContain("+bar");
    expect(handle.getModelFields().diffText).not.toContain("+new");

    handle.dispose();
  });
});

describe("bindDiffWorkbenchLive: diffRpc capability gating", () => {
  it("calls the diff RPC on setActiveThread/refreshActiveDiff only when connected", async () => {
    const target = new EventTarget();
    const request = vi.fn().mockResolvedValue({ diffText: "diff --git a/x b/x\n" });
    let connectionState = "disconnected";
    const handle = bindDiffWorkbenchLive({
      target,
      rpc: { request },
      getConnectionState: () => connectionState,
      onChange: () => {},
      capabilities: { fileRead: false, terminal: true, diffRpc: true },
    });

    handle.setActiveThread("t1");
    await handle.refreshActiveDiff();
    expect(request).not.toHaveBeenCalled();

    connectionState = "connected";
    await handle.refreshActiveDiff();
    expect(request).toHaveBeenCalledTimes(1);

    handle.dispose();
  });
});

describe("bindDiffWorkbenchLive: terminal gateway events", () => {
  it("updates an already-open terminal tab's content on terminal.data/terminal.exit and ignores unrelated events", () => {
    const target = new EventTarget();
    const handle = bindDiffWorkbenchLive({
      target,
      getConnectionState: () => "connected",
      onChange: () => {},
    });
    handle.getBridge().openTerminalTab("s1", "终端1");
    handle.setActiveThread(null);
    // selectTab so the opened terminal tab is the active one (openTerminalTab already
    // activates it, but be explicit so this test doesn't depend on that detail).
    handle.getBridge().selectTab("terminal:s1");

    handle.ingestGatewayEvent({ event: "terminal.data", payload: { sessionId: "s1", data: "hello " } });
    handle.ingestGatewayEvent({ event: "terminal.data", payload: { sessionId: "s1", data: "world" } });
    expect(handle.getModelFields().workbenchActiveContent).toBe("hello world");
    expect(handle.getModelFields().workbenchTabs.some((tab) => tab.id === "terminal:s1")).toBe(true);

    handle.ingestGatewayEvent({ event: "terminal.exit", payload: { sessionId: "s1", exitCode: 0 } });
    const exitedTab = handle.getBridge().getSnapshot().tabOutputs["terminal:s1"];
    expect(exitedTab?.exited).toBe(true);
    expect(exitedTab?.exitCode).toBe(0);

    const before = handle.getModelFields();
    handle.ingestGatewayEvent({ event: "sessions.changed", payload: {} });
    expect(handle.getModelFields()).toEqual(before);

    handle.dispose();
  });
});

describe("bindDiffWorkbenchLive: workbench tab DOM events", () => {
  it("dispatching workbench-tab-select / workbench-tab-close updates active tab and closes tabs via the bridge", () => {
    const target = new EventTarget();
    const handle = bindDiffWorkbenchLive({
      target,
      getConnectionState: () => "connected",
      onChange: () => {},
    });
    handle.getBridge().openTerminalTab("s1", "终端1");
    handle.getBridge().openTerminalTab("s2", "终端2");

    target.dispatchEvent(new CustomEvent("workbench-tab-select", { detail: { tabId: "terminal:s1" } }));
    expect(handle.getModelFields().workbenchActiveTabId).toBe("terminal:s1");

    target.dispatchEvent(new CustomEvent("workbench-tab-close", { detail: { tabId: "terminal:s1" } }));
    expect(handle.getModelFields().workbenchTabs.some((tab) => tab.id === "terminal:s1")).toBe(false);
    expect(handle.getModelFields().workbenchTabs.some((tab) => tab.id === "terminal:s2")).toBe(true);

    handle.dispose();
  });
});

describe("bindDiffWorkbenchLive: dispose", () => {
  it("removes event listeners and stops notifying onChange", () => {
    const target = new EventTarget();
    const onChange = vi.fn();
    const handle: DiffWorkbenchWireHandle = bindDiffWorkbenchLive({
      target,
      getConnectionState: () => "connected",
      onChange,
    });
    handle.getBridge().openTerminalTab("s1", "终端1");
    onChange.mockClear();

    handle.dispose();

    target.dispatchEvent(new CustomEvent("workbench-tab-select", { detail: { tabId: "terminal:s1" } }));
    handle.ingestThreadEvent(agentPatchEnvelope("t1", "a.ts", makeDiff("old", "new")));
    handle.ingestGatewayEvent({ event: "terminal.data", payload: { sessionId: "s1", data: "x" } });

    expect(onChange).not.toHaveBeenCalled();
  });
});


describe("bindDiffWorkbenchLive: live turn changes reach the diff panel input", () => {
  it("aggregates this turn's multi-file agent_patch events into the diffText that <metre-diff-panel> parses into a file tree (no diffRpc)", () => {
    const handle = bindDiffWorkbenchLive({
      target: new EventTarget(),
      getConnectionState: () => "connected",
      onChange: () => {},
    });
    handle.setActiveThread("turn-1");
    handle.ingestThreadEvent(agentPatchEnvelope("turn-1", "src/a.ts", makeDiff("o1", "n1", "src/a.ts"), 1));
    handle.ingestThreadEvent(agentPatchEnvelope("turn-1", "src/b.ts", makeDiff("o2", "n2", "src/b.ts"), 2));
    handle.ingestThreadEvent(agentPatchEnvelope("turn-1", "docs/c.md", makeDiff("o3", "n3", "docs/c.md"), 3));

    // Same field main.ts spreads into the model and metre-app passes to <metre-diff-panel .diffText>.
    const { diffText } = handle.getModelFields();
    const parsed = parseUnifiedDiff(diffText);
    expect(parsed.files.map((f) => f.newPath).sort()).toEqual(["docs/c.md", "src/a.ts", "src/b.ts"]);
    const leaves = flattenDiffFileTree(buildDiffFileTree(parsed.files));
    expect(leaves.length).toBeGreaterThanOrEqual(3);
    const summary = summarizeDiffFiles(parsed.files);
    expect(summary.fileCount).toBe(3);
    expect(summary.totalAdditions).toBe(3);
    expect(summary.totalDeletions).toBe(3);
    handle.dispose();
  });
});
