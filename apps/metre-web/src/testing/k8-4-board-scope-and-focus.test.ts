// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createMetreBoardHandlers } from "../../../../src/gateway/server-methods/metre-board.js";
import type { RespondFn } from "../../../../src/gateway/server-methods/types.js";
import { createThreadEventsSubsystem } from "../../../../src/gateway/thread-events-subsystem.js";
import { deepActiveElement } from "../a11y/keyboard-guard.js";
import { bootstrap } from "../main.js";
import { PROTOCOL_VERSION } from "../transport/gateway-client.js";

// The board snapshot uses the real in-memory subsystem, not a process-backed engine.
vi.mock("../../../../src/gateway/agents-bridge-runtime.js", () => ({
  getDefaultAgentsBridge: () => {
    throw new Error("Not a live bridge test");
  },
}));
vi.mock("../../../../src/gateway/agents-bridge/claude.js", () => ({}));
vi.mock("../../../../src/gateway/agents-bridge/codex.js", () => ({}));
vi.mock("../../../../src/gateway/agents-bridge/antigravity.js", () => ({}));

const families = [
  {
    root: "scope-a",
    voice: "voice-a",
    title: "合成声部甲",
    approval: "合成审批甲",
    file: "alpha.ts",
  },
  {
    root: "scope-b",
    voice: "voice-b",
    title: "合成声部乙",
    approval: "合成审批乙",
    file: "beta.ts",
  },
] as const;
const [a, b] = families;

afterEach(() => {
  window.dispatchEvent(new Event("beforeunload"));
  document.body.replaceChildren();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

async function mount(initial = a.root as string) {
  const threads = createThreadEventsSubsystem();
  for (const { root, voice, title, approval, file } of families) {
    threads.registerThread({ threadId: root });
    threads.registerThread({ threadId: voice, title, parentThreadId: root });
    threads.events.append(voice, "agent_patch", { path: file, before: "one", after: "two" });
    threads.pending.registerPending({
      threadId: voice,
      id: approval,
      source: "exec_approval",
      payload: { summary: approval },
    });
  }
  const handlers = createMetreBoardHandlers(threads);
  const snapshotCalls: Array<Record<string, unknown>> = [];
  let holdScope: string | null = null;
  let delayed: (() => void) | undefined;
  class Socket extends EventTarget {
    readyState = 1;
    constructor() {
      super();
      queueMicrotask(() =>
        this.frame({
          type: "event",
          event: "connect.challenge",
          payload: { nonce: "scope-fixture" },
        }),
      );
    }
    close() {
      this.readyState = 3;
    }
    private frame(frame: unknown) {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(frame) }));
    }
    async send(data: string) {
      const { id, method, params } = JSON.parse(data) as {
        id: string;
        method: string;
        params: Record<string, unknown>;
      };
      const respond: RespondFn = (ok, payload, error) => {
        queueMicrotask(() => this.frame({ type: "res", id, ok, payload, error }));
      };
      if (method === "connect") {
        return respond(true, { type: "hello-ok", protocol: PROTOCOL_VERSION });
      }
      if (method === "sessions.list") {
        return respond(true, {
          sessions: families.flatMap(({ root, voice }) => [
            { key: root },
            { key: voice, parentSessionKey: root },
          ]),
        });
      }
      if (method === "pinkie.guard.metreStatus") {
        return respond(true, { ok: true, locked: false });
      }
      if (method === "metre.board.snapshot") {
        snapshotCalls.push(params);
        return handlers["metre.board.snapshot"]!({
          params,
          respond: (...args: Parameters<RespondFn>) => {
            if (holdScope === params.parentThreadId) {
              holdScope = null;
              delayed = () => respond(...args);
            } else {
              respond(...args);
            }
          },
          context: {},
        } as never);
      }
      return respond(false, undefined, { code: "UNAVAILABLE", message: "Not used by fixture" });
    }
  }
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("fetch", async () => ({
    ok: true,
    json: async () => ({ basePath: "/metre", metreWebEnabled: true }),
  }));
  history.replaceState(null, "", "/metre/?session=" + initial);
  const app = document.createElement("metre-app");
  document.body.append(app);
  await bootstrap();
  await vi.waitFor(() => expect(app.model.sessions).toHaveLength(4));
  const root = app.renderRoot;
  const topbar = root.querySelector("metre-topbar")!;
  await topbar.updateComplete;
  const opener = [...topbar.renderRoot.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === "总谱",
  )!;
  const jump = (key: string) => {
    app.dispatchEvent(new CustomEvent("metre-session-jump", { detail: { key } }));
  };
  return {
    app,
    root,
    opener,
    jump,
    snapshotCalls,
    hold: (scope: string) => {
      holdScope = scope;
    },
    isHeld: () => Boolean(delayed),
    release: () => {
      const deliver = delayed;
      delayed = undefined;
      deliver?.();
    },
  };
}

function assertFamily(root: ParentNode, visible: typeof a | typeof b, absent: typeof a | typeof b) {
  const voices = root.querySelector("metre-ensemble-board")?.shadowRoot?.textContent;
  const waiting = root.querySelector("metre-waiting-card")?.shadowRoot?.textContent;
  const changes = root.querySelector("metre-measures-patches-card")?.shadowRoot?.textContent;
  expect(voices).toContain(visible.title);
  expect(voices).not.toContain(absent.title);
  expect(waiting).toContain(visible.approval);
  expect(waiting).not.toContain(absent.approval);
  expect(changes).toContain(visible.file);
  expect(changes).not.toContain(absent.file);
}

it("keeps a voice in its root score and rejects an older response after changing roots", async () => {
  const { app, root, opener, jump, snapshotCalls, hold, isHeld, release } = await mount();
  opener.click();
  await vi.waitFor(() => assertFamily(root, a, b));
  const firstCount = snapshotCalls.length;
  jump(a.voice);
  await app.updateComplete;
  assertFamily(root, a, b);
  expect(snapshotCalls).toHaveLength(firstCount);

  // B is in flight; switch back to A before B's valid older snapshot arrives.
  hold(b.root);
  jump(b.root);
  await vi.waitFor(() => expect(isHeld()).toBe(true));
  await app.updateComplete;
  expect(root.querySelector("metre-ensemble-board")?.shadowRoot?.textContent).not.toContain(
    a.title,
  );
  jump(a.root);
  await vi.waitFor(() => assertFamily(root, a, b));
  release();
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  assertFamily(root, a, b);

  jump(b.root);
  await vi.waitFor(() => assertFamily(root, b, a));
  expect(snapshotCalls.map(({ parentThreadId }) => parentThreadId)).toEqual([
    a.root,
    b.root,
    a.root,
    b.root,
  ]);
});

it("resolves a child URL when the session catalog arrives", async () => {
  const { root, opener, snapshotCalls } = await mount(a.voice);
  opener.click();
  await vi.waitFor(() => assertFamily(root, a, b));
  expect(snapshotCalls.at(-1)).toEqual({ parentThreadId: a.root });
  expect(snapshotCalls.every((scope) => "parentThreadId" in scope)).toBe(true);
});

it.each(["Escape", "close button"] as const)(
  "restores the score opener after %s",
  async (action) => {
    const { root, opener } = await mount();
    opener.focus();
    opener.click();
    const close = () =>
      root
        .querySelector("metre-ensemble-board")
        ?.shadowRoot?.querySelector<HTMLButtonElement>(".close-btn");
    await vi.waitFor(() => expect(deepActiveElement(document)).toBe(close()));
    if (action === "Escape") {
      close()!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }),
      );
    } else {
      close()!.click();
    }
    await vi.waitFor(() => expect(root.querySelector("metre-ensemble-board")).toBeNull());
    expect(deepActiveElement(document)).toBe(opener);
  },
);

it("moves focus inside on a pointer click which does not focus the opener, so Escape closes", async () => {
  const { root, opener } = await mount();
  expect(deepActiveElement(document)).toBe(document.body);
  opener.click();
  const board = () => root.querySelector("metre-ensemble-board");
  const close = () => board()?.shadowRoot?.querySelector<HTMLButtonElement>(".close-btn");
  await vi.waitFor(() => {
    expect(close()).toBeTruthy();
    expect(deepActiveElement(document)).toBe(close());
  });
  deepActiveElement(document)?.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }),
  );
  await vi.waitFor(() => expect(board()).toBeNull());
  expect(deepActiveElement(document)).toBe(opener);
});

it("does not move an existing outside focus when the score opens", async () => {
  const { root, opener } = await mount();
  const outside = document.body.appendChild(document.createElement("button"));
  outside.focus();
  opener.click();
  await vi.waitFor(() =>
    expect(
      root.querySelector("metre-ensemble-board")?.shadowRoot?.querySelector(".close-btn"),
    ).toBeTruthy(),
  );
  expect(deepActiveElement(document)).toBe(outside);
});
