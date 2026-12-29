/* @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  createMessageActionsMetadataTransport,
  FAILURE_SAY,
  MESSAGE_ACTIONS_KEY,
  installMessageActionsBridge,
  startMessageActionsBridge,
  type MessageActionsBridge,
  type MessageActionsBridgeTarget,
} from "./message-actions-bridge.ts";
import { markdownToPlainText, matchHistoryItem } from "./message-actions-helpers.ts";
import { createMessageActionsRuntime } from "./message-actions-runtime.ts";

/** rAF queue the test flushes by hand. */
function frames() {
  const queue: FrameRequestCallback[] = [];
  return {
    raf: (callback: FrameRequestCallback) => queue.push(callback),
    flush() {
      while (queue.length) {
        queue.shift()?.(0);
      }
    },
    get pending() {
      return queue.length;
    },
  };
}

function makeTarget(extra: Record<string, unknown> = {}) {
  const clock = frames();
  const target: MessageActionsBridgeTarget = {
    document,
    requestAnimationFrame: clock.raf,
    ...extra,
  };
  return { target, clock };
}

/** Fake page at a given readyState; DOMContentLoaded goes to document, load to window. */
function pageAt(readyState: DocumentReadyState) {
  const dom: Array<() => void> = [];
  const load: Array<() => void> = [];
  const doc = {
    readyState,
    addEventListener: vi.fn((type: string, listener: () => void) => {
      if (type === "DOMContentLoaded") {
        dom.push(listener);
      }
    }),
  };
  const target: MessageActionsBridgeTarget = {
    document: doc as unknown as Document,
    addEventListener: vi.fn((type: string, listener: () => void) => {
      if (type === "load") {
        load.push(listener);
      }
    }),
  };
  return {
    target,
    contentLoaded() {
      doc.readyState = "interactive";
      for (const listener of dom.splice(0)) {
        listener();
      }
    },
    loaded() {
      doc.readyState = "complete";
      for (const listener of load.splice(0)) {
        listener();
      }
    },
  };
}

/** laolao-message-actions.js: `if (window.__pinkieMessageActions) return;`, then assigns. */
function legacyInjectionRuns(target: MessageActionsBridgeTarget) {
  if (target[MESSAGE_ACTIONS_KEY]) {
    return null;
  }
  const legacy = Object.freeze({ historyItem: () => "legacy" });
  target[MESSAGE_ACTIONS_KEY] = legacy;
  return legacy;
}

const bridgeOf = (target: MessageActionsBridgeTarget) =>
  target[MESSAGE_ACTIONS_KEY] as MessageActionsBridge | undefined;

const history = [
  { role: "user", timestamp: 1000, content: "问", __openclaw: { id: "e-user" } },
  { role: "assistant", timestamp: 2000, content: "答", __openclaw: { id: "e-answer" } },
];

describe("message-actions bridge install", () => {
  // Real boot order: main.ts runs from the same deferred queue as the legacy
  // `<script defer>` injections and comes first, with readyState already
  // "interactive"; DOMContentLoaded fires after the whole queue has run.
  it("at interactive waits for DOMContentLoaded, so the legacy injection that runs next keeps working", () => {
    const page = pageAt("interactive");
    installMessageActionsBridge(page.target);
    expect(Object.hasOwn(page.target, MESSAGE_ACTIONS_KEY)).toBe(false);
    const legacy = legacyInjectionRuns(page.target);
    expect(legacy).not.toBeNull();
    page.contentLoaded();
    page.loaded();
    expect(page.target[MESSAGE_ACTIONS_KEY]).toBe(legacy);
  });

  it("while still loading waits for DOMContentLoaded as well", () => {
    const page = pageAt("loading");
    installMessageActionsBridge(page.target);
    const legacy = legacyInjectionRuns(page.target);
    expect(legacy).not.toBeNull();
    page.contentLoaded();
    expect(page.target[MESSAGE_ACTIONS_KEY]).toBe(legacy);
  });

  it("installs the native bridge at DOMContentLoaded when no legacy injection ran", () => {
    const page = pageAt("interactive");
    installMessageActionsBridge(page.target);
    expect(bridgeOf(page.target)).toBeUndefined();
    page.contentLoaded();
    const bridge = bridgeOf(page.target);
    expect(bridge).toBeDefined();
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(Object.keys(bridge ?? {}).toSorted()).toEqual([
      "failureSay",
      "historyItem",
      "paint",
      "plainText",
      "reloadHistory",
    ]);
    // The load listener that also fires is a no-op.
    page.loaded();
    expect(bridgeOf(page.target)).toBe(bridge);
  });

  it("falls back to window load when booted after DOMContentLoaded", () => {
    const page = pageAt("interactive");
    installMessageActionsBridge(page.target);
    // DOMContentLoaded already fired before the call, so only load arrives.
    page.loaded();
    expect(bridgeOf(page.target)).toBeDefined();
  });

  it("installs immediately once complete, and a second start is a no-op", () => {
    const page = pageAt("complete");
    installMessageActionsBridge(page.target);
    const first = bridgeOf(page.target);
    expect(first).toBeDefined();
    expect(startMessageActionsBridge(page.target)).toBeNull();
    installMessageActionsBridge(page.target);
    expect(bridgeOf(page.target)).toBe(first);
    // A legacy injection arriving this late sees it and stands down.
    expect(legacyInjectionRuns(page.target)).toBeNull();
  });

  it("is wired from the UI entry", () => {
    const main = readFileSync(join(import.meta.dirname, "..", "..", "main.ts"), "utf8");
    expect(main).toContain('import { installBootModules } from "./boot/registry.ts";');
    expect(main).toMatch(/^installBootModules\(\);$/m);
    const boot = readFileSync(
      join(import.meta.dirname, "..", "..", "boot", "440-message-actions-bridge.ts"),
      "utf8",
    );
    expect(boot).toContain(
      'import { installMessageActionsBridge } from "../pages/chat/message-actions-bridge.ts";',
    );
    expect(boot).toMatch(/export function install\(\): void \{\s*installMessageActionsBridge\(\);/);
  });
});

describe("message-actions bridge members", () => {
  it("historyItem and plainText are the native helpers", () => {
    const { target } = makeTarget();
    const bridge = startMessageActionsBridge(target);
    expect(bridge?.historyItem).toBe(matchHistoryItem);
    expect(bridge?.plainText).toBe(markdownToPlainText);
    expect(bridge?.historyItem("msg:assistant:2000:0", history)).toBe(history[1]);
    expect(bridge?.historyItem("msg:assistant:9999:0", history)).toBeNull();
    expect(bridge?.plainText("**粗** `码` [链](https://x)")).toBe("粗 码 链");
  });

  it("reloadHistory reloads the pane's history only while the key is still selected", async () => {
    const loadHistory = vi.fn(async (state: { sessionKey?: unknown; chatMessages?: unknown }) => {
      state.chatMessages = [...history];
    });
    const { target } = makeTarget();
    const bridge = startMessageActionsBridge(target, { loadHistory });
    const pane = {
      state: { sessionKey: "agent:main:a", chatMessages: [] as unknown[] },
      requestUpdate: vi.fn(),
      querySelectorAll: () => [],
    };
    await bridge?.reloadHistory(pane, "agent:main:a");
    expect(loadHistory).toHaveBeenCalledWith(pane.state);
    expect(pane.state.chatMessages).toHaveLength(2);
    expect(pane.requestUpdate).toHaveBeenCalledTimes(1);

    // Another session is selected: nothing is reloaded into this pane.
    await bridge?.reloadHistory(pane, "agent:main:b");
    expect(loadHistory).toHaveBeenCalledTimes(1);

    // The user switched session while the reload was in flight: no repaint for the old key.
    loadHistory.mockImplementationOnce(async (state: { sessionKey?: unknown }) => {
      state.sessionKey = "agent:main:c";
    });
    await bridge?.reloadHistory(pane, "agent:main:a");
    expect(pane.requestUpdate).toHaveBeenCalledTimes(1);

    // Missing pane / key never throws.
    await expect(bridge?.reloadHistory(null, "agent:main:a")).resolves.toBeUndefined();
    await expect(bridge?.reloadHistory(pane, "")).resolves.toBeUndefined();
  });

  it("recovers adopted history through the independent sidebar when the native client is absent", async () => {
    const gwRequest = vi.fn(async () => ({ messages: history }));
    const { target } = makeTarget({ __laolaoSidebar: { gwRequest } });
    const bridge = startMessageActionsBridge(target);
    const pane = {
      state: { sessionKey: "agent:main:a", chatMessages: [] as unknown[], connected: false },
      requestUpdate: vi.fn(),
    };
    await bridge?.reloadHistory(pane, "agent:main:a");
    expect(gwRequest).toHaveBeenCalledExactlyOnceWith(
      "chat.history",
      { sessionKey: "agent:main:a", limit: 200 },
      20_000,
    );
    expect(pane.state.chatMessages).toEqual(history);
  });

  it("publishes adopted history and its 3/3 action metadata only through a scoped read lease", async () => {
    const gwRequest = vi.fn(async (method: string) => {
      if (method === "chat.history") {
        return { messages: history, sessionId: "id-a" };
      }
      if (method === "pinkie.chat.variants") {
        return {
          ok: true,
          items: [{ entryId: "e-user", index: 3, total: 3, siblings: ["one", "two", "e-user"] }],
        };
      }
      if (method === "pinkie.feedback.get") {
        return { ok: true, ratings: { "e-answer": "up" } };
      }
      throw new Error("unexpected sidebar write");
    });
    const nativeRequest = vi.fn(async () => {
      throw new Error("pane client absent");
    });
    const { target } = makeTarget({ __laolaoSidebar: { gwRequest } });
    const bridge = startMessageActionsBridge(target)!;
    const pane = {
      state: {
        sessionKey: "agent:main:a",
        currentSessionId: "id-a",
        chatMessages: [] as unknown[],
        connected: false,
      },
      requestUpdate: vi.fn(),
    };
    const transport = createMessageActionsMetadataTransport(nativeRequest);
    const runtime = createMessageActionsRuntime({
      request: transport.request,
      reload: async () => {},
      sessionKey: () => pane.state.sessionKey,
      busy: () => false,
      changed: vi.fn(),
    });
    const stop = transport.attach(pane, runtime.refresh);
    try {
      await bridge.reloadHistory(pane, pane.state.sessionKey, "e-answer");
      expect(pane.state.chatMessages).toEqual(history);
      expect(runtime.variant("e-user")?.total).toBe(3);
      expect(runtime.variant("e-user")?.index).toBe(3);
      expect(runtime.rating("e-answer")).toBe("up");
      expect(gwRequest.mock.calls).toEqual([
        ["chat.history", { sessionKey: pane.state.sessionKey, limit: 200 }, 20_000],
        ["pinkie.chat.variants", { key: pane.state.sessionKey }, 20_000],
        ["pinkie.feedback.get", { key: pane.state.sessionKey }, 20_000],
      ]);
      expect(nativeRequest).not.toHaveBeenCalled();
      await expect(runtime.act("pinkie.chat.switch", { entryId: "e-user" })).rejects.toThrow(
        "pane client absent",
      );
      await expect(runtime.rate("e-answer", "down")).rejects.toThrow("pane client absent");
      expect(runtime.rating("e-answer")).toBe("up");
      expect(gwRequest).toHaveBeenCalledTimes(3);
    } finally {
      stop();
    }
  });

  it.each([
    "session",
    "client",
    "epoch",
    "sidebar",
    "history",
    "busy",
    "unsupported",
    "wrong key",
    "newer refresh",
    "feedback write",
    "dispose",
  ])(
    "rejects delayed sidebar metadata after %s without replacing live variants or ratings",
    async (change) => {
      const metadata: Array<(value: unknown) => void> = [];
      const gwRequest = vi.fn(async (method: string) =>
        method === "chat.history"
          ? { messages: history, sessionId: "id-a" }
          : new Promise<unknown>((resolve) => {
              metadata.push(resolve);
            }),
      );
      const nativeRequest = vi.fn(async (method: string) =>
        method === "pinkie.chat.variants"
          ? {
              ok: true,
              items: [{ entryId: "e-user", index: 1, total: 2, siblings: ["e-user", "old"] }],
            }
          : method === "pinkie.feedback.get"
            ? { ok: true, ratings: { "e-answer": "down" } }
            : { ok: true },
      );
      const { target } = makeTarget({ __laolaoSidebar: { gwRequest } });
      const bridge = startMessageActionsBridge(target)!;
      const pane = {
        state: {
          sessionKey: "agent:main:a",
          currentSessionId: "id-a",
          chatMessages: [] as unknown[],
          connected: false,
          client: undefined as unknown,
          chatRunId: "",
        },
        attachmentSessionGeneration: 1,
        requestUpdate: vi.fn(),
      };
      const transport = createMessageActionsMetadataTransport(nativeRequest);
      const changed = vi.fn();
      const runtime = createMessageActionsRuntime({
        request: transport.request,
        reload: async () => {},
        sessionKey: () => pane.state.sessionKey,
        busy: () => false,
        changed,
      });
      const stop = transport.attach(pane, runtime.refresh);
      try {
        await runtime.refresh();
        expect(runtime.rating("e-answer")).toBe("down");
        const pending = bridge.reloadHistory(pane, pane.state.sessionKey);
        await vi.waitFor(() => expect(metadata).toHaveLength(2));
        if (change === "session") {
          pane.state.sessionKey = "agent:main:b";
        }
        if (change === "client") {
          pane.state.client = { request: vi.fn() };
        }
        if (change === "epoch") {
          pane.attachmentSessionGeneration++;
        }
        if (change === "sidebar") {
          target["__laolaoSidebar"] = { gwRequest: vi.fn() };
        }
        if (change === "history") {
          pane.state.chatMessages = [];
        }
        if (change === "busy") {
          pane.state.chatRunId = "new-run";
        }
        if (change === "dispose") {
          stop();
        }
        if (change === "newer refresh") {
          await runtime.refresh();
        }
        if (change === "feedback write") {
          await runtime.rate("e-answer", null);
        }
        const before = changed.mock.calls.length;
        metadata[0](
          change === "unsupported"
            ? { ok: false }
            : { ok: true, items: [], ...(change === "wrong key" ? { key: "agent:main:b" } : {}) },
        );
        metadata[1]({ ok: true, ratings: { "e-answer": "up" } });
        await pending;
        expect(changed).toHaveBeenCalledTimes(before);
        if (change !== "session") {
          expect(runtime.variant("e-user")?.total).toBe(2);
          expect(runtime.rating("e-answer")).toBe(change === "feedback write" ? undefined : "down");
        } else {
          expect(runtime.rating("e-answer")).toBeUndefined();
        }
      } finally {
        stop();
      }
    },
  );

  it.each([false, true])(
    "preserves an existing optimistic feedback write when metadata arrives (confirmed=%s)",
    async (confirmedBefore) => {
      let resolveWrite!: (value: unknown) => void;
      const nativeRequest = vi.fn(async (method: string) =>
        method === "pinkie.feedback.record"
          ? new Promise<unknown>((resolve) => {
              resolveWrite = resolve;
            })
          : method === "pinkie.chat.variants"
            ? { ok: true, items: [] }
            : { ok: true, ratings: { "e-answer": "up" } },
      );
      const pendingReads: Array<(value: unknown) => void> = [];
      const gwRequest = vi.fn(async (method: string) =>
        method === "chat.history"
          ? { messages: history }
          : new Promise<unknown>((resolve) => {
              pendingReads.push(resolve);
            }),
      );
      const { target } = makeTarget({ __laolaoSidebar: { gwRequest } });
      const bridge = startMessageActionsBridge(target)!;
      const pane = {
        state: { sessionKey: "agent:main:a", connected: false, chatMessages: [] as unknown[] },
      };
      const transport = createMessageActionsMetadataTransport(nativeRequest);
      const runtime = createMessageActionsRuntime({
        request: transport.request,
        reload: async () => {},
        sessionKey: () => pane.state.sessionKey,
        busy: () => false,
        changed: () => {},
      });
      const stop = transport.attach(pane, runtime.refresh);
      try {
        await runtime.refresh();
        const write = runtime.rate("e-answer", "down");
        const pending = bridge.reloadHistory(pane, pane.state.sessionKey);
        await vi.waitFor(() => expect(pendingReads).toHaveLength(2));
        if (confirmedBefore) {
          resolveWrite({ ok: true });
          await write;
        }
        pendingReads[0]({ ok: true, items: [] });
        pendingReads[1]({ ok: true, ratings: { "e-answer": "up" } });
        await pending;
        expect(runtime.rating("e-answer")).toBe("down");
        if (!confirmedBefore) {
          resolveWrite({ ok: true });
          await write;
        }
        expect(runtime.rating("e-answer")).toBe("down");
      } finally {
        stop();
      }
    },
  );

  it.each(["session", "client", "epoch", "sidebar", "history", "busy", "invalid"])(
    "drops an adopted sidebar read after %s changes",
    async (change) => {
      let resolve!: (value: unknown) => void;
      const gwRequest = vi.fn(
        () =>
          new Promise<unknown>((done) => {
            resolve = done;
          }),
      );
      const { target } = makeTarget({ __laolaoSidebar: { gwRequest } });
      const bridge = startMessageActionsBridge(target);
      const before = [{ role: "user", content: "old" }];
      const state = {
        sessionKey: "agent:main:a",
        currentSessionId: "id-a",
        chatMessages: before,
        connected: false,
        client: undefined as unknown,
        chatRunId: "",
      };
      const pane = {
        state,
        attachmentSessionGeneration: 1,
        connectionGeneration: 1,
        requestUpdate: vi.fn(),
      };
      const pending = bridge!.reloadHistory(pane, state.sessionKey);
      if (change === "session") {
        state.sessionKey = "agent:main:b";
      }
      if (change === "client") {
        state.client = { request: vi.fn() };
      }
      if (change === "epoch") {
        pane.attachmentSessionGeneration++;
      }
      if (change === "sidebar") {
        target["__laolaoSidebar"] = { gwRequest: vi.fn() };
      }
      if (change === "history") {
        state.chatMessages = [{ role: "assistant", content: "new" }];
      }
      if (change === "busy") {
        state.chatRunId = "new-run";
      }
      const preserved = state.chatMessages;
      resolve(
        change === "invalid"
          ? { messages: history, sessionId: "id-b" }
          : { messages: history, sessionId: "id-a" },
      );
      await pending;
      expect(state.chatMessages).toBe(preserved);
      expect(pane.requestUpdate).not.toHaveBeenCalled();
      expect(gwRequest.mock.calls).toHaveLength(1);
    },
  );

  it("reloadHistory swallows a failed reload like the injection", async () => {
    const { target } = makeTarget();
    const bridge = startMessageActionsBridge(target, {
      loadHistory: () => Promise.reject(new Error("offline")),
    });
    const pane = { state: { sessionKey: "k" }, requestUpdate: vi.fn() };
    await expect(bridge?.reloadHistory(pane, "k")).resolves.toBeUndefined();
    expect(pane.requestUpdate).not.toHaveBeenCalled();
  });

  it("reloadHistory scrolls the focused entry into view two frames later", async () => {
    const root = document.createElement("div");
    root.innerHTML = `
      <div class="chat-bubble" data-message-id="msg:user:1000:0"></div>
      <div class="chat-bubble" data-message-id="msg:assistant:2000:0"></div>`;
    const [userBubble, answerBubble] = Array.from(
      root.querySelectorAll<HTMLElement>(".chat-bubble"),
    );
    userBubble.scrollIntoView = vi.fn();
    answerBubble.scrollIntoView = vi.fn();
    const pane = Object.assign(root, {
      state: { sessionKey: "k", chatMessages: history },
      requestUpdate: vi.fn(),
    });

    const { target, clock } = makeTarget();
    const bridge = startMessageActionsBridge(target, { loadHistory: async () => {} });
    await bridge?.reloadHistory(pane, "k", "e-answer");
    expect(answerBubble.scrollIntoView).not.toHaveBeenCalled();
    clock.flush();
    expect(answerBubble.scrollIntoView).toHaveBeenCalledWith({
      block: "center",
      behavior: "smooth",
    });
    expect(userBubble.scrollIntoView).not.toHaveBeenCalled();

    // 减少动效 (window.__pinkieMotion.reduce) jumps instead of animating.
    const reduced = makeTarget({ __pinkieMotion: { reduce: true } });
    const still = startMessageActionsBridge(reduced.target, { loadHistory: async () => {} });
    await still?.reloadHistory(pane, "k", "e-user");
    reduced.clock.flush();
    expect(userBubble.scrollIntoView).toHaveBeenCalledWith({ block: "center", behavior: "auto" });
  });

  it("does not scroll a matching entry in a different session after history reload or two-frame wait", async () => {
    const root = document.createElement("div");
    root.innerHTML = '<div class="chat-bubble" data-message-id="msg:assistant:2000:0"></div>';
    const answer = root.querySelector<HTMLElement>(".chat-bubble")!;
    answer.scrollIntoView = vi.fn();
    const pane = Object.assign(root, {
      state: { sessionKey: "k", chatMessages: history },
      requestUpdate: vi.fn(),
    });
    const { target, clock } = makeTarget();
    const load = vi.fn(async () => {});
    const bridge = startMessageActionsBridge(target, { loadHistory: load });
    await bridge?.reloadHistory(pane, "wrong-key", "e-answer");
    clock.flush();
    expect(answer.scrollIntoView).not.toHaveBeenCalled();

    await bridge?.reloadHistory(pane, "k", "e-answer");
    pane.state.sessionKey = "next";
    clock.flush();
    expect(answer.scrollIntoView).not.toHaveBeenCalled();

    pane.state.sessionKey = "k";
    load.mockImplementationOnce(async () => {
      pane.state.sessionKey = "next";
    });
    await bridge?.reloadHistory(pane, "k", "e-answer");
    clock.flush();
    expect(answer.scrollIntoView).not.toHaveBeenCalled();
  });

  it("paint coalesces into one frame and re-renders every chat pane", () => {
    const host = document.createElement("div");
    const panes = ["openclaw-chat-pane", "openclaw-chat-pane"].map((tag) =>
      Object.assign(document.createElement(tag), { requestUpdate: vi.fn() }),
    );
    host.append(...panes);
    document.body.append(host);
    try {
      const { target, clock } = makeTarget();
      const bridge = startMessageActionsBridge(target);
      bridge?.paint();
      bridge?.paint();
      expect(clock.pending).toBe(1);
      expect(panes[0].requestUpdate).not.toHaveBeenCalled();
      clock.flush();
      for (const pane of panes) {
        expect(pane.requestUpdate).toHaveBeenCalledTimes(1);
      }
      bridge?.paint();
      expect(clock.pending).toBe(1);
    } finally {
      host.remove();
    }
  });

  it("failureSay keeps the injection's wording", () => {
    const { target } = makeTarget();
    const bridge = startMessageActionsBridge(target);
    expect(bridge?.failureSay).toBe(FAILURE_SAY);
    expect(Object.isFrozen(FAILURE_SAY)).toBe(true);
    expect(FAILURE_SAY.account("Codex", "今天 17:43")).toBe(
      "「Codex」的额度用完了，今天 17:43 恢复。急的话先换一个模型。",
    );
    expect(FAILURE_SAY.account("Codex", "明天早上")).toBe(
      "「Codex」的额度用完了，明天早上恢复。急的话先换一个模型。",
    );
    expect(FAILURE_SAY.account("Codex")).toBe(
      "「Codex」现在用不了：模型那边没有可用的账号（或额度用完了），等多久都不会好。",
    );
    expect(FAILURE_SAY.busy("Codex", "17:50")).toBe(
      "「Codex」那边正忙，排队的人太多，17:50 再发就好。",
    );
    expect(FAILURE_SAY.busy("Codex")).toBe("「Codex」那边正忙，排队的人太多，过一会儿再发就好。");
    expect(FAILURE_SAY.key("M")).toBe("「M」现在用不了：模型的密钥不对或过期了。");
    expect(FAILURE_SAY.missing("M")).toBe("「M」现在用不了：模型那边找不到这个模型。");
    expect(FAILURE_SAY.timeout("M")).toBe("「M」太久没回话，这一轮先停下了。");
    expect(FAILURE_SAY.network()).toBe("网络断了一下，碧琪没够着模型。看看网络或代理，再发一次。");
    expect(FAILURE_SAY.down("M")).toBe("「M」那边出了故障，这次没回出来。");
    expect(FAILURE_SAY.other("M")).toBe("「M」这次没能完成回复。");
    expect(bridge?.failureSay.other("Grok 4.5")).toBe("「Grok 4.5」这次没能完成回复。");
    expect(bridge?.failureSay.other("Grok 4.5")).not.toMatch(/没连上|网络|代理/);
  });
});
