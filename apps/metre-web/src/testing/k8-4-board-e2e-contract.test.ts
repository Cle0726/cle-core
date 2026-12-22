// @vitest-environment jsdom
// Real live shell -> serialized in-memory socket -> production board / pending
// handlers, event log and projections. No network, model, command or file I/O.
// This checks application wiring, not authentication, layout or a real engine.
import { afterEach, expect, it, vi } from "vitest";
import {
  createAgentsBridge,
  type SessionRuntime,
} from "../../../../src/gateway/agents-bridge/index.js";
import { createAgentsBridgeHandlers } from "../../../../src/gateway/server-methods/agents-bridge.js";
import { createMetreBoardHandlers } from "../../../../src/gateway/server-methods/metre-board.js";
import { createThreadEventsHandlers } from "../../../../src/gateway/server-methods/thread-events.js";
import type { RespondFn } from "../../../../src/gateway/server-methods/types.js";
import { createThreadEventsSubsystem } from "../../../../src/gateway/thread-events-subsystem.js";
import type { MetreApprovalModal } from "../components/approval/metre-approval-modal.js";
import type { MetreCommandPalette } from "../components/search/metre-command-palette.js";
import { bootstrap } from "../main.js";
import { PROTOCOL_VERSION } from "../transport/gateway-client.js";

vi.mock("../../../../src/gateway/agents-bridge-runtime.js", () => ({
  getDefaultAgentsBridge: () => {
    throw new Error("Not a live bridge test");
  },
}));

// Only the three process-backed adapters are excluded; their coordinator remains real.
vi.mock("../../../../src/gateway/agents-bridge/claude.js", () => ({}));
vi.mock("../../../../src/gateway/agents-bridge/codex.js", () => ({}));
vi.mock("../../../../src/gateway/agents-bridge/antigravity.js", () => ({}));

const parent = "score-parent";
const voice = "score-child";

function controls(root: ParentNode, text: string): HTMLButtonElement {
  const button = [...root.querySelectorAll("button")].find(
    (node) => node.textContent?.trim() === text,
  );
  if (!button) {
    throw new Error(`Missing button: ${text}`);
  }
  return button;
}

type Params = Record<string, unknown>;
const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0).toReversed()) {
    dispose();
  }
  window.dispatchEvent(new Event("beforeunload"));
  document.body.replaceChildren();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

function rig(options: { fileReply?: Promise<string> } = {}) {
  const threads = createThreadEventsSubsystem();
  threads.registerThread({ threadId: parent, title: "总谱" });
  threads.registerThread({ threadId: voice, parentThreadId: parent, title: "晨星" });
  const manager = { resolve: vi.fn(() => true), getSnapshot: () => null };
  const noop = () => undefined;
  const runtime: SessionRuntime = {
    ensureThread: () => ({ providerThreadId: "fixture-engine" }),
    resumeThread: noop,
    startTurn: vi.fn(),
    steerTurn: noop,
    interruptTurn: noop,
    respondToRuntimeRequest: noop,
    readThreadSnapshot: () => ({}),
    rollbackThread: noop,
    forkThread: noop,
    events: [],
  };
  const bridge = createAgentsBridge({
    adapters: { codex: runtime },
    threadEventStore: threads.events,
    lifecycleTracker: threads.lifecycle,
    pendingRequestStore: threads.pending,
    continuationTracker: threads.continuation,
    registerThread: threads.registerThread,
  });
  const controlsBackend = createMetreBoardHandlers(threads, {
    bridge,
    abortSession: async () => false,
  });
  const handlers = {
    ...controlsBackend,
    ...createThreadEventsHandlers(threads),
    ...createAgentsBridgeHandlers(bridge),
  };
  const calls: { method: string; params: Params }[] = [];
  const req = "fixture-request";
  const summary = "确认合成预览";
  const seed = () => {
    threads.pending.registerPending({
      id: req,
      threadId: voice,
      source: "exec_approval",
      payload: { summary },
    });
  };
  let failMethod = "";
  class IsolatedSocket extends EventTarget {
    readyState = 1;
    constructor() {
      super();
      // Registrations before the shell mounts produce NO synthetic live event.
      cleanup.push(
        threads.subscribe((payload) =>
          this.frame({ type: "event", event: "thread.event", payload }),
        ),
      );
      queueMicrotask(() =>
        this.frame({ type: "event", event: "connect.challenge", payload: { nonce: "fixture" } }),
      );
    }
    close() {
      this.readyState = 3;
    }
    frame(data: unknown) {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data) }));
    }
    async send(data: string) {
      const { id, method, params } = JSON.parse(data) as {
        id: string;
        method: string;
        params: Params;
      };
      calls.push({ method, params });
      const respond: RespondFn = (ok, payload, error) => {
        queueMicrotask(() => this.frame({ type: "res", id, ok, payload, error }));
      };
      if (method === failMethod) {
        return respond(false, undefined, { code: "UNAVAILABLE", message: "合成服务暂不可用" });
      }
      if (method === "connect") {
        return respond(true, { type: "hello-ok", protocol: PROTOCOL_VERSION });
      }
      if (method === "sessions.list") {
        return respond(true, {
          sessions: [{ key: parent }, { key: voice }, { key: "other", parentSessionKey: parent }],
        });
      }
      if (method === "pinkie.guard.metreStatus") {
        return respond(true, { ok: true, locked: false });
      }
      if (method === "pinkie.metre.memory" && params.action === "list") {
        return respond(true, {
          ok: true,
          items: [
            {
              id: "m",
              text: "合成记忆",
              category: "general",
              categoryName: "约定",
              pinned: false,
              updatedAt: 1,
            },
          ],
        });
      }
      if (method === "sessions.files.get") {
        if (params.sessionKey === voice && params.path === "sample.ts") {
          const content = options.fileReply ? await options.fileReply : "合成文件正文";
          return respond(true, { sessionKey: voice, file: { path: "sample.ts", content } });
        }
        return respond(false, undefined, { code: "UNAVAILABLE", message: "Missing synthetic file" });
      }
      const handler = handlers[method];
      if (!handler) {
        return respond(false, undefined, {
          code: "UNAVAILABLE",
          message: "Unsupported fixture RPC: " + method,
        });
      }
      await handler({
        params,
        respond,
        context: { execApprovalManager: manager, broadcast: () => {} },
      } as never);
    }
  }
  async function open(initial = parent) {
    vi.stubGlobal("WebSocket", IsolatedSocket);
    vi.stubGlobal("fetch", async () => ({
      ok: true,
      json: async () => ({ basePath: "/metre", metreWebEnabled: true }),
    }));
    history.replaceState(null, "", "/metre/?session=" + initial);
    const app = document.createElement("metre-app");
    document.body.append(app);
    await bootstrap();
    await vi.waitFor(() => expect(app.model.connection).toBe("connected"));
    const root = app.renderRoot;
    const top = root.querySelector("metre-topbar")!;
    await top.updateComplete;
    const score = [...top.renderRoot.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("总谱"),
    );
    expect(score).toBeDefined();
    score!.click();
    await vi.waitFor(() => expect(root.querySelector("metre-board-controls")).not.toBeNull());
    return { app, root };
  }
  return {
    open,
    threads,
    bridge,
    runtime,
    req,
    summary,
    calls,
    seed,
    manager,
    fail: (s: string) => {
      failMethod = s;
    },
  };
}

it.each(["allow", "deny"] as const)(
  "projects an earlier approval, then persists %s and removes its waiting card",
  async (action) => {
    const { seed, open, threads, calls, req, summary, manager } = rig();
    seed();
    // An unrelated initial selection has no approval modal obscuring the board.
    threads.registerThread({ threadId: "other", parentThreadId: parent });
    const { root, app } = await open("other");
    expect(root.querySelector("metre-approval-modal")).toBeNull();
    const card = root.querySelector("metre-waiting-card")!;
    const row = () => card.renderRoot.querySelector(`[data-id="${req}"]`);
    await vi.waitFor(() => expect(row()?.textContent).toContain(summary));
    controls(row()!, "去回答").click();
    await vi.waitFor(() => expect(app.model.selectedKey).toBe(voice));
    await vi.waitFor(() => expect(root.querySelector("metre-approval-modal")).not.toBeNull());
    const modal = root.querySelector<MetreApprovalModal>("metre-approval-modal")!;
    await modal.updateComplete;
    expect(calls).toContainEqual({
      method: "thread.pending.list",
      params: { threadId: voice, includeDescendants: true },
    });
    expect(threads.pending.get(req)?.state).toBe("pending");
    const scope = modal.renderRoot;
    if (action === "allow") {
      controls(scope, "允许一次").click();
    } else {
      controls(scope, "拒绝").click();
      await modal.updateComplete;
      expect(threads.pending.get(req)?.state).toBe("pending");
      controls(scope, "确认拒绝").click();
    }
    await vi.waitFor(() =>
      expect(threads.pending.get(req)?.state).toBe(action === "allow" ? "resolved" : "cancelled"),
    );
    expect(manager.resolve).toHaveBeenCalledExactlyOnceWith(
      req,
      action === "allow" ? "allow-once" : "deny",
      "thread.pending",
    );
    expect(
      calls.filter(({ method }) => /^thread\.pending\.(resolve|cancel)$/.test(method)),
    ).toEqual([
      {
        method: "thread.pending." + (action === "allow" ? "resolve" : "cancel"),
        params: {
          threadId: voice,
          requestId: req,
          descendant: false,
          ...(action === "allow" ? { resolution: { decision: "approve" } } : {}),
        },
      },
    ]);
    await vi.waitFor(() => {
      expect(root.querySelector("metre-approval-modal")).toBeNull();
      const current = root.querySelector("metre-waiting-card")!;
      expect(current.renderRoot.querySelector(".count-badge")?.textContent?.trim()).toBe("0");
      expect(current.renderRoot.textContent).not.toContain(summary);
    });
  },
);

it("round-trips every header button through the same live pane, including server failure", async () => {
  const { open, calls, threads, fail } = rig();
  const { root } = await open();
  const bar = root.querySelector("metre-board-controls")!;
  const btn = (id: string) =>
    bar.renderRoot.querySelector<HTMLButtonElement>(`[data-contract-btn="board-${id}"]`)!;
  const events = () =>
    threads.events
      .replayAfter(parent)
      .events.filter((e) => e.kind === "metre.board.control")
      .map((e) => (e.payload as { action: string }).action);
  const press = async (id: string, method: string, pressed: boolean) => {
    const start = calls.length;
    btn(id).click();
    await vi.waitFor(() => expect(bar.controller?.getSnapshot().busyAction).toBeNull());
    expect(
      calls.slice(start).filter((c) => c.method === method && c.params.parentThreadId === parent),
    ).toEqual([{ method, params: { parentThreadId: parent } }]);
    await bar.updateComplete;
    expect(btn("pause").getAttribute("aria-pressed")).toBe(String(pressed));
  };
  await press("pause", "metre.board.pause", true);
  await press("resume", "metre.board.resume", false);
  await press("stop-all", "metre.board.stopAll", true);
  await press("refresh", "metre.board.snapshot", true);
  expect(events()).toEqual(["pause", "resume", "stopAll"]);
  fail("metre.board.resume");
  await press("resume", "metre.board.resume", true);
  expect(bar.renderRoot.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
    "合成服务暂不可用",
  );
  expect(events()).toEqual(["pause", "resume", "stopAll"]);
  root
    .querySelector("metre-ensemble-board")!
    .renderRoot.querySelector<HTMLButtonElement>(".close-btn")!
    .click();
  await vi.waitFor(() => expect(root.querySelector("metre-ensemble-board")).toBeNull());
});

it("routes external voice send/stop through the real bridge and returns selection through the live shell", async () => {
  const { open, threads, bridge, runtime, calls } = rig();
  const external = "score-external";
  await bridge.startSession({
    threadId: external,
    provider: "codex",
    parentThreadId: parent,
    title: "晚星",
  });
  threads.events.append(external, "dispatch", { external: true, title: "晚星" });
  const { root, app } = await open();
  const bar = root.querySelector("metre-board-controls")!;
  const row = () => bar.renderRoot.querySelector<HTMLElement>(`[data-thread-id="${external}"]`)!;
  await vi.waitFor(() => expect(row()?.textContent).toContain("晚星"));
  const input = row().querySelector("input")!;
  input.value = "合成文本";
  input.dispatchEvent(new Event("input"));
  await bar.updateComplete;
  controls(row(), "发消息").click();
  await vi.waitFor(() => expect(runtime.startTurn).toHaveBeenCalledOnce());
  const send = calls.filter(({ method }) => method === "agents.bridge.sendTurn");
  expect(send).toEqual([
    {
      method: "agents.bridge.sendTurn",
      params: { threadId: external, input: "合成文本", turnId: expect.stringMatching(/\S/) },
    },
  ]);
  expect(bridge.listSessions().find((session) => session.threadId === external)?.activeTurnId).toBe(
    send[0]!.params.turnId,
  );
  await vi.waitFor(() =>
    expect(row().querySelector('[data-contract-btn="voice-stop"]')).not.toBeNull(),
  );
  controls(row(), "停止").click();
  await vi.waitFor(() =>
    expect(bridge.listSessions().find((session) => session.threadId === external)?.status).toBe(
      "closed",
    ),
  );
  expect(calls.filter(({ method }) => method === "agents.bridge.stop")).toEqual([
    { method: "agents.bridge.stop", params: { threadId: external } },
  ]);
  await vi.waitFor(() =>
    expect(row().querySelector('[data-contract-btn="voice-stop"]')).toBeNull(),
  );
  controls(row(), "打开").click();
  await vi.waitFor(() => expect(app.model.selectedKey).toBe(external));
  expect(new URL(location.href).searchParams.get("session")).toBe(external);
  expect(
    calls.filter(({ method }) => method === "chat.send" || method === "chat.abort"),
  ).toHaveLength(0);
});

it("reports native send/stop refusal without changing the selected voice, draft or projected run", async () => {
  const { open, threads, calls } = rig();
  threads.events.append(voice, "agent_lifecycle", { phase: "start" });
  const { root, app } = await open();
  const bar = root.querySelector("metre-board-controls")!;
  const row = () => bar.renderRoot.querySelector<HTMLElement>(`[data-thread-id="${voice}"]`)!;
  await vi.waitFor(() =>
    expect(row()?.querySelector('[data-contract-btn="voice-stop"]')).toBeTruthy(),
  );
  const before = threads.events.stats(voice).lastSequence;
  const input = row().querySelector("input")!;
  input.value = "保留草稿";
  input.dispatchEvent(new Event("input"));
  await bar.updateComplete;
  controls(row(), "发消息").click();
  await vi.waitFor(() =>
    expect(bar.renderRoot.querySelector('[role="alert"]')?.textContent).toContain(
      "Unsupported fixture RPC: chat.send",
    ),
  );
  expect(input.value).toBe("保留草稿");
  controls(row(), "停止").click();
  await vi.waitFor(() =>
    expect(bar.renderRoot.querySelector('[role="alert"]')?.textContent).toContain(
      "Unsupported fixture RPC: chat.abort",
    ),
  );
  expect(calls.filter(({ method }) => method === "chat.send" || method === "chat.abort")).toEqual([
    {
      method: "chat.send",
      params: {
        sessionKey: voice,
        message: "保留草稿",
        idempotencyKey: expect.stringMatching(/\S/),
      },
    },
    { method: "chat.abort", params: { sessionKey: voice } },
  ]);
  expect(threads.events.stats(voice).lastSequence).toBe(before);
  controls(row(), "打开").click();
  await vi.waitFor(() => expect(app.model.selectedKey).toBe(voice));
});

it("opens a pending voice from the parts list without deciding the approval", async () => {
  const { open, seed, calls, threads, req } = rig();
  seed();
  threads.registerThread({ threadId: "other", parentThreadId: parent });
  const { app, root } = await open("other");
  const board = root.querySelector("metre-ensemble-board")!;
  await vi.waitFor(() => expect(board.renderRoot.querySelector(".pending-action")).not.toBeNull());
  controls(board.renderRoot, "去处理").click();
  await vi.waitFor(() => expect(app.model.selectedKey).toBe(voice));
  await vi.waitFor(() => expect(root.querySelector("metre-approval-modal")).not.toBeNull());
  expect(threads.pending.get(req)?.state).toBe("pending");
  expect(calls.filter(({ method }) => /^thread\.pending\.(resolve|cancel)$/.test(method))).toEqual(
    [],
  );
});

it("opens the warmed project-memory editor from the score and reloads only that session", async () => {
  const { open, calls } = rig();
  const { app, root } = await open();
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }),
  );
  await app.updateComplete;
  const palette = root.querySelector<MetreCommandPalette>("metre-command-palette")!;
  await palette.updateComplete;
  const memory = [...palette.renderRoot.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (el) => el.textContent?.includes("项目记忆"),
  );
  expect(memory).toBeDefined();
  memory!.click();
  const tuning = root.querySelector("metre-tuning-rehearsal-card")!;
  await vi.waitFor(() => expect(tuning.renderRoot.textContent).toContain("合成记忆"));
  root.querySelector<HTMLButtonElement>('[aria-label="关闭项目记忆"]')!.click();
  await app.updateComplete;
  expect(root.querySelector('[role="dialog"][aria-label="项目记忆"]')).toBeNull();
  const start = calls.length;
  controls(tuning.renderRoot, "编辑记忆").click();
  await vi.waitFor(() =>
    expect(root.querySelector('[role="dialog"][aria-label="项目记忆"]')).not.toBeNull(),
  );
  expect(calls.slice(start).filter(({ method }) => method === "pinkie.metre.memory")).toEqual([
    { method: "pinkie.metre.memory", params: { action: "list", sessionKey: parent } },
  ]);
});

it("opens the selected score patch in its voice workspace without a write", async () => {
  const { threads, open, calls } = rig();
  threads.events.append(voice, "agent_patch", {
    path: "sample.ts",
    before: "one",
    after: "one\ntwo",
  });
  const { app, root } = await open();
  const patches = root.querySelector("metre-measures-patches-card")!;
  const detail = vi.fn();
  app.addEventListener("metre-board-open-patch", (ev) => detail((ev as CustomEvent).detail));
  await vi.waitFor(() => expect(patches.renderRoot.textContent).toContain("sample.ts"));
  const before = calls.length;
  patches.renderRoot.querySelector<HTMLButtonElement>(".patch-file-btn")!.click();
  await vi.waitFor(() =>
    expect(root.querySelector("metre-workbench-pane")?.textContent).toContain("合成文件正文"),
  );
  expect(app.model.selectedKey).toBe(voice);
  expect(calls.slice(before).filter(({ method }) => method === "sessions.files.get")).toEqual([
    { method: "sessions.files.get", params: { sessionKey: voice, path: "sample.ts" } },
  ]);
  expect(detail).toHaveBeenCalledExactlyOnceWith({ threadId: voice, path: "sample.ts" });
  expect(
    calls
      .slice(before)
      .some(({ method }) =>
        /^(chat.send|agents.bridge.sendTurn|thread.pending.resolve)$/.test(method),
      ),
  ).toBe(false);
});

it("shows a read failure without falling back to another workspace", async () => {
  const { open, threads, calls } = rig();
  threads.events.append(voice, "agent_patch", { path: "missing.ts", before: "one", after: "two" });
  const { app, root } = await open();
  const patches = root.querySelector("metre-measures-patches-card")!;
  await vi.waitFor(() => expect(patches.renderRoot.textContent).toContain("missing.ts"));
  patches.renderRoot.querySelector<HTMLButtonElement>(".patch-file-btn")!.click();
  await vi.waitFor(() =>
    expect(root.querySelector("metre-workbench-pane [role=alert]")?.textContent).toBe("文件无法预览"),
  );
  expect(app.model.selectedKey).toBe(voice);
  expect(calls.filter(({ method }) => method === "sessions.files.get")).toEqual([
    { method: "sessions.files.get", params: { sessionKey: voice, path: "missing.ts" } },
  ]);
});

it("does not repaint a pending patch preview after leaving its session", async () => {
  let resolveFile!: (content: string) => void;
  const fileReply = new Promise<string>((resolve) => {
    resolveFile = resolve;
  });
  const { open, threads, calls } = rig({ fileReply });
  threads.events.append(voice, "agent_patch", { path: "sample.ts", before: "one", after: "two" });
  const { app, root } = await open();
  const patches = root.querySelector("metre-measures-patches-card")!;
  await vi.waitFor(() => expect(patches.renderRoot.textContent).toContain("sample.ts"));
  patches.renderRoot.querySelector<HTMLButtonElement>(".patch-file-btn")!.click();
  await vi.waitFor(() => expect(calls.some(({ method }) => method === "sessions.files.get")).toBe(true));
  expect(app.model.selectedKey).toBe(voice);
  app.dispatchEvent(new CustomEvent("metre-session-jump", { detail: { key: parent } }));
  expect(app.model.selectedKey).toBe(parent);
  resolveFile("不应出现在另一会话的内容");
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  await app.updateComplete;
  expect(app.model.workbenchTabs).toEqual([]);
  expect(root.querySelector("metre-workbench-pane")?.textContent).not.toContain(
    "不应出现在另一会话的内容",
  );
});

it("accounts for the live score's rendered buttons with running and waiting voices and a patch", async () => {
  const { open, threads, seed } = rig();
  seed();
  threads.registerThread({ threadId: "playing", title: "第二声部", parentThreadId: parent });
  threads.events.append("playing", "agent_lifecycle", { phase: "start" });
  threads.events.append("playing", "agent_patch", { path: "score.ts", before: "", after: "note" });
  const { root } = await open();
  const tags = [
    "metre-ensemble-board",
    "metre-board-controls",
    "metre-program-card",
    "metre-waiting-card",
    "metre-measures-patches-card",
    "metre-tuning-rehearsal-card",
  ] as const;
  const actions = () =>
    [
      ...new Set(
        tags.flatMap((tag) => {
          const component = root.querySelector(tag)!;
          return [...component.renderRoot.querySelectorAll("button")].map(
            (button) =>
              button.dataset.contractBtn ?? button.getAttribute("aria-label") ?? button.className,
          );
        }),
      ),
    ].toSorted();
  await vi.waitFor(() =>
    expect(actions()).toEqual(
      [
        "收起总谱",
        "pending-action",
        "answer-btn",
        "edit-memory-btn",
        "patch-file-btn",
        "board-pause",
        "board-stop-all",
        "board-resume",
        "board-refresh",
        "voice-open",
        "voice-send",
        "voice-stop",
      ].toSorted(),
    ),
  );
});
