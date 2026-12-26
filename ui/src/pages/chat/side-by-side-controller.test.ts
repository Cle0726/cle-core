// K6-8c native side-by-side runtime controller & coexistence bridge tests.
import { render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderNativeAssistantActions } from "./components/message-actions-view.ts";
import {
  createMessageActionsRuntime,
  type MessageActionsRuntime,
} from "./message-actions-runtime.ts";
import {
  createSideBySideController,
  isSideBySidePaneBusy,
  resolveNativeSideBySideSnapshot,
  startSideBySideController,
  type SideBySideBridge,
  type SideBySideController,
  type SideBySideControllerOptions,
  type SideBySideSnapshot,
  type SideBySideStorage,
} from "./side-by-side-controller.ts";
import {
  SIDE_BY_SIDE_COPY,
  SIDE_BY_SIDE_MESSAGES,
  SIDE_BY_SIDE_UNSUPPORTED_MESSAGE,
  sideBySidePairStorageKey,
  type SideBySideView,
} from "./side-by-side-helpers.ts";

const UUID = "0f1e2d3c-4b5a-4968-8776-a5a5a5a5a5a5";
const SESSION_KEY = "agent:main:main";
const LEFT_KEY = `agent:main:internal-session-effects:pinkie-side-${UUID}-left`;
const RIGHT_KEY = `agent:main:internal-session-effects:pinkie-side-${UUID}-right`;

type MockStorage = SideBySideStorage & {
  data: Map<string, string>;
};

function createMemoryStorage(initial: Record<string, string> = {}): MockStorage {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

function runningView(
  leftStatus = "running",
  rightStatus = "running",
  phase = "running",
): SideBySideView & { ok: true; active: true; id: string } {
  return {
    ok: true,
    active: true,
    id: UUID,
    phase,
    models: ["model/a", "model/b"],
    sides: {
      left: { key: LEFT_KEY, model: "model/a", status: leftStatus },
      right: { key: RIGHT_KEY, model: "model/b", status: rightStatus },
    },
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

type Harness = {
  controller: SideBySideController;
  request: ReturnType<typeof vi.fn>;
  onAdopted: ReturnType<typeof vi.fn>;
  storage: MockStorage;
  setActive: (next: boolean) => void;
  setSessionKey: (next: string) => void;
  setRunActive: (next: boolean) => void;
  setVisibility: (next: DocumentVisibilityState) => void;
  advance: (ms: number) => void;
};

const trackedControllers: SideBySideController[] = [];

function makeHarness(overrides: Partial<SideBySideControllerOptions> = {}): Harness {
  let active = true;
  let sessionKey = SESSION_KEY;
  let runActive = false;
  let visibility: DocumentVisibilityState = "visible";
  let clock = 10_000;
  const request = vi.fn<SideBySideControllerOptions["request"]>();
  const onAdopted = vi.fn();
  const storage = createMemoryStorage();

  const controller = createSideBySideController({
    isActive: () => active,
    getSessionKey: () => sessionKey,
    isRunActive: () => runActive,
    request,
    onAdopted,
    storage,
    visibilityState: () => visibility,
    now: () => clock,
    ...overrides,
  });
  controller.start();
  trackedControllers.push(controller);

  return {
    controller,
    request,
    onAdopted,
    storage,
    setActive: (next) => {
      active = next;
    },
    setSessionKey: (next) => {
      sessionKey = next;
    },
    setRunActive: (next) => {
      runActive = next;
    },
    setVisibility: (next) => {
      visibility = next;
    },
    advance: (ms) => {
      clock += ms;
    },
  };
}

function pinkieGlobal(): Record<string, unknown> | undefined {
  return (globalThis as { Pinkie?: Record<string, unknown> }).Pinkie;
}

beforeEach(() => {
  delete (globalThis as { Pinkie?: unknown }).Pinkie;
});

afterEach(() => {
  while (trackedControllers.length > 0) {
    trackedControllers.pop()?.dispose();
  }
  delete (globalThis as { Pinkie?: unknown }).Pinkie;
});

describe("side-by-side controller: arm, pick, and startComparison", () => {
  it("arms with remembered model pair, updates pick via setPick, and starts comparison storing the pair", async () => {
    const storage = createMemoryStorage({
      [sideBySidePairStorageKey("metre")]: JSON.stringify(["model/b", "model/c"]),
    });
    const h = makeHarness({ storage });
    const listener = vi.fn();
    const unsubscribe = h.controller.subscribe(listener);

    expect(
      h.controller.arm(SESSION_KEY, true, {
        mode: "metre",
        currentModel: "model/a",
        availableModels: ["model/a", "model/b", "model/c"],
      }),
    ).toBe(true);
    expect(h.controller.armed(SESSION_KEY)).toBe(true);
    expect(h.controller.getSnapshot(SESSION_KEY).pick).toEqual(["model/a", "model/b"]);
    expect(h.controller.getSnapshot(SESSION_KEY).phase).toBe("pick");
    expect(h.controller.getSnapshot(SESSION_KEY).sendLabel).toBe(SIDE_BY_SIDE_COPY.sendLabel);

    expect(h.controller.setPick(SESSION_KEY, 1, "model/c")).toEqual(["model/a", "model/c"]);
    expect(h.controller.decideSend({ key: SESSION_KEY, text: "Compare these" })).toEqual({
      action: "start",
    });

    const rpc = createDeferred<SideBySideView>();
    h.request.mockImplementationOnce(() => rpc.promise);

    const pending = h.controller.startComparison({
      key: SESSION_KEY,
      text: "Compare these",
      mode: "metre",
    });

    // Optimistic starting view is immediately visible while the start RPC is in-flight.
    expect(h.controller.active(SESSION_KEY)).toBe(true);
    expect(h.controller.armed(SESSION_KEY)).toBe(false);
    expect(h.controller.view(SESSION_KEY)?.phase).toBe("starting");
    expect(h.controller.getSnapshot(SESSION_KEY).busy).toBe(true);
    expect(h.controller.getSnapshot(SESSION_KEY).question).toBe("Compare these");

    const liveView = runningView();
    rpc.resolve(liveView);
    const result = await pending;

    expect(result).toEqual({ ok: true, view: liveView });
    expect(h.request).toHaveBeenCalledWith("pinkie.chat.sideBySide", {
      key: SESSION_KEY,
      models: ["model/a", "model/c"],
      text: "Compare these",
    });
    expect(storage.data.get(sideBySidePairStorageKey("metre"))).toBe(
      JSON.stringify(["model/a", "model/c"]),
    );
    expect(h.controller.getSnapshot(SESSION_KEY).busy).toBe(false);
    expect(listener).toHaveBeenCalled();

    unsubscribe();
  });

  it("supports entryId mode and enforces empty key, active comparison, active run, and invalid pair guards", async () => {
    const h = makeHarness();

    expect(
      await h.controller.startComparison({
        key: "",
        text: "hello",
        models: ["model/a", "model/b"],
      }),
    ).toEqual({ ok: false, view: null, message: SIDE_BY_SIDE_COPY.noSession });

    expect(
      await h.controller.startComparison({
        key: SESSION_KEY,
        text: "hello",
        models: ["model/a", "model/a"],
      }),
    ).toEqual({ ok: false, view: null, message: SIDE_BY_SIDE_MESSAGES.PICK_TWO });

    h.setRunActive(true);
    expect(
      await h.controller.startComparison({
        key: SESSION_KEY,
        text: "hello",
        models: ["model/a", "model/b"],
      }),
    ).toEqual({ ok: false, view: null, message: SIDE_BY_SIDE_MESSAGES.BUSY });
    expect(h.request).not.toHaveBeenCalled();

    h.setRunActive(false);
    const liveView = runningView();
    h.request.mockResolvedValueOnce(liveView);
    const started = await h.controller.startComparison({
      key: SESSION_KEY,
      entryId: "entry-42",
      models: ["model/a", "model/b"],
    });
    expect(started).toEqual({ ok: true, view: liveView });
    expect(h.request).toHaveBeenCalledWith("pinkie.chat.sideBySide", {
      key: SESSION_KEY,
      models: ["model/a", "model/b"],
      entryId: "entry-42",
    });
    expect(h.controller.getSnapshot(SESSION_KEY).question).toBe("");

    // Active comparison blocks a second concurrent start.
    expect(
      await h.controller.startComparison({
        key: SESSION_KEY,
        text: "another",
        models: ["model/a", "model/b"],
      }),
    ).toEqual({ ok: false, view: liveView, message: SIDE_BY_SIDE_MESSAGES.WAIT });
    expect(h.request).toHaveBeenCalledTimes(1);
  });
});

describe("side-by-side controller: capability detection", () => {
  it("marks supported() false on unknown method and returns SIDE_BY_SIDE_UNSUPPORTED_MESSAGE", async () => {
    const h = makeHarness();
    h.controller.arm(SESSION_KEY, true, { currentModel: "model/a" });
    h.request.mockRejectedValueOnce(new Error("unknown method: pinkie.chat.sideBySide"));

    const first = await h.controller.startComparison({
      key: SESSION_KEY,
      text: "hello",
      models: ["model/a", "model/b"],
    });

    expect(first).toEqual({
      ok: false,
      view: null,
      message: SIDE_BY_SIDE_UNSUPPORTED_MESSAGE,
    });
    expect(h.controller.supported()).toBe(false);
    expect(h.controller.armed(SESSION_KEY)).toBe(false);
    expect(h.controller.arm(SESSION_KEY, true)).toBe(false);

    // Once unsupported, subsequent startComparison fails locally without another RPC.
    const second = await h.controller.startComparison({
      key: SESSION_KEY,
      text: "hello again",
      models: ["model/a", "model/b"],
    });
    expect(second).toEqual({
      ok: false,
      view: null,
      message: SIDE_BY_SIDE_UNSUPPORTED_MESSAGE,
    });
    expect(h.request).toHaveBeenCalledTimes(1);
  });

  it("continues an existing comparison after new comparisons become unsupported", async () => {
    const h = makeHarness();
    h.request.mockResolvedValueOnce(runningView());
    await h.controller.startComparison({
      key: SESSION_KEY,
      text: "one",
      models: ["model/a", "model/b"],
    });
    expect(document.documentElement.getAttribute("data-pinkie-sbs")).toBe("comparing");
    h.request.mockResolvedValueOnce({ supported: false, active: false, phase: "none" });
    await h.controller.refresh("agent:main:probe");
    expect(h.controller.supported()).toBe(false);
    expect(h.controller.active(SESSION_KEY)).toBe(true);
    h.request.mockResolvedValueOnce(runningView("final", "final", "choosing"));
    await h.controller.refresh(SESSION_KEY);
    expect(h.controller.view(SESSION_KEY)?.phase).toBe("choosing");
    h.request.mockResolvedValueOnce({ ok: true });
    expect((await h.controller.adopt(SESSION_KEY, "right")).ok).toBe(true);
    expect(document.documentElement.hasAttribute("data-pinkie-sbs")).toBe(false);
  });

  it("preserves active comparison on a genuinely missing status method without polling it again", async () => {
    const h = makeHarness();
    h.request.mockResolvedValueOnce(runningView());
    await h.controller.startComparison({
      key: SESSION_KEY,
      text: "one",
      models: ["model/a", "model/b"],
    });
    h.request.mockRejectedValueOnce(new Error("unknown method: pinkie.chat.sideBySide.status"));
    await h.controller.refresh(SESSION_KEY);
    expect(h.controller.supported()).toBe(false);
    expect(h.controller.view(SESSION_KEY)?.phase).toBe("running");
    const calls = h.request.mock.calls.length;
    await h.controller.refresh(SESSION_KEY);
    expect(h.request.mock.calls.length).toBe(calls);
  });

  it("disables the composer after status explicitly reports no side-by-side support", async () => {
    const h = makeHarness();
    h.controller.arm(SESSION_KEY, true, { currentModel: "model/a" });
    h.request.mockResolvedValueOnce({ supported: false });
    expect(await h.controller.refresh(SESSION_KEY)).toBeNull();
    expect(h.controller.supported()).toBe(false);
    expect(h.controller.armed(SESSION_KEY)).toBe(false);
    expect(h.controller.getSnapshot(SESSION_KEY).toggleState).toEqual({
      on: false,
      disabled: true,
      why: SIDE_BY_SIDE_UNSUPPORTED_MESSAGE,
    });
    expect(h.controller.arm(SESSION_KEY, true)).toBe(false);
  });

  it.each([
    {},
    { ok: false, error: "not accepted" },
    { ok: true, active: false },
    { ok: true, active: true, phase: "running" },
  ])("does not accept an unconfirmed comparison response %j", async (response) => {
    const h = makeHarness();
    h.controller.arm(SESSION_KEY, true, { currentModel: "model/a" });
    h.request.mockResolvedValueOnce(response);
    const result = await h.controller.startComparison({
      key: SESSION_KEY,
      text: "keep draft",
      models: ["model/a", "model/b"],
    });
    expect(result.ok).toBe(false);
    expect(h.controller.getSnapshot(SESSION_KEY).busy).toBe(false);
    expect(h.controller.view(SESSION_KEY)).toBeNull();
    expect(h.storage.data.has(sideBySidePairStorageKey("metre"))).toBe(false);
  });

  it("keeps supported() true on non-unknown-method errors", async () => {
    const h = makeHarness();
    h.request.mockRejectedValueOnce(new Error("temporary upstream timeout"));

    const result = await h.controller.startComparison({
      key: SESSION_KEY,
      text: "hello",
      models: ["model/a", "model/b"],
    });

    expect(result).toEqual({
      ok: false,
      view: null,
      message: "temporary upstream timeout",
    });
    expect(h.controller.supported()).toBe(true);
  });
});

describe("side-by-side controller: gateway streaming events", () => {
  it("updates live side text on delta and triggers refresh() on final without leaking rejections", async () => {
    const h = makeHarness();
    h.request.mockResolvedValueOnce(runningView());
    await h.controller.startComparison({
      key: SESSION_KEY,
      text: "stream test",
      models: ["model/a", "model/b"],
    });

    const listener = vi.fn();
    h.controller.subscribe(listener);

    // Non-chat and non-side-by-side events are ignored.
    expect(h.controller.handleGatewayEvent("health", { ok: true })).toBe(false);
    expect(
      h.controller.handleGatewayEvent("chat", {
        sessionKey: SESSION_KEY,
        state: "delta",
        message: "main chat",
      }),
    ).toBe(false);

    // Delta event updates text and does NOT trigger status refresh.
    expect(
      h.controller.handleGatewayEvent("chat", {
        sessionKey: LEFT_KEY,
        state: "delta",
        message: { content: [{ type: "text", text: "Left partial" }] },
      }),
    ).toBe(true);
    expect(h.controller.getSnapshot(SESSION_KEY).texts.left).toBe("Left partial");
    expect(listener).toHaveBeenCalledTimes(1);
    expect(h.request).toHaveBeenCalledTimes(1);

    // Non-delta ("final") updates text AND triggers refresh().
    const choosingView = runningView("final", "running", "running");
    h.request.mockResolvedValueOnce(choosingView);
    h.request.mockResolvedValueOnce({
      messages: [{ role: "assistant", content: "Left final from history" }],
    });

    expect(
      h.controller.handleGatewayEvent("chat", {
        sessionKey: LEFT_KEY,
        state: "final",
        message: { text: "Left final" },
      }),
    ).toBe(true);

    await flushMicrotasks();

    expect(h.request).toHaveBeenCalledWith("pinkie.chat.sideBySide.status", { key: SESSION_KEY });
    expect(h.request).toHaveBeenCalledWith("chat.history", { sessionKey: LEFT_KEY, limit: 6 });
    expect(h.controller.getSnapshot(SESSION_KEY).texts.left).toBe("Left final from history");
  });
});

describe("side-by-side controller: refresh, fillSideText, and race protection", () => {
  it("populates missing non-running side text via chat.history and deduplicates fetched sides", async () => {
    const h = makeHarness();
    const choosing = runningView("final", "running", "running");

    h.request.mockImplementation(async (method: string, params?: unknown) => {
      if (method === "pinkie.chat.sideBySide.status") {
        return choosing;
      }
      if (method === "chat.history") {
        const sessionKey = (params as { sessionKey?: string }).sessionKey;
        if (sessionKey === LEFT_KEY) {
          return {
            messages: [
              { role: "user", content: "question" },
              { role: "assistant", content: [{ type: "text", text: "Answer A" }] },
            ],
          };
        }
      }
      return null;
    });

    const refreshed = await h.controller.refresh(SESSION_KEY);
    await flushMicrotasks();

    expect(refreshed).toEqual(choosing);
    expect(h.controller.getSnapshot(SESSION_KEY).texts).toEqual({
      left: "Answer A",
      right: "",
    });
    expect(h.controller.getSnapshot(SESSION_KEY).fetched).toEqual({ left: LEFT_KEY });

    // A second refresh does not re-fetch chat.history for the already-fetched left side
    // and still skips the running right side.
    await h.controller.refresh(SESSION_KEY);
    await flushMicrotasks();

    const historyCalls = h.request.mock.calls.filter(([method]) => method === "chat.history");
    expect(historyCalls).toHaveLength(1);
  });

  it("retries fillSideText after a chat.history error without leaking unhandled rejections", async () => {
    const h = makeHarness();
    const choosing = runningView("final", "final", "choosing");
    let leftAttempts = 0;

    h.request.mockImplementation(async (method: string, params?: unknown) => {
      if (method === "pinkie.chat.sideBySide.status") {
        return choosing;
      }
      if (method === "chat.history") {
        const sessionKey = (params as { sessionKey?: string }).sessionKey;
        if (sessionKey === LEFT_KEY) {
          leftAttempts += 1;
          if (leftAttempts === 1) {
            throw new Error("transient history error");
          }
          return { messages: [{ role: "assistant", content: "Recovered A" }] };
        }
        return { messages: [{ role: "assistant", content: "Answer B" }] };
      }
      return null;
    });

    await h.controller.refresh(SESSION_KEY);
    await flushMicrotasks();

    expect(h.controller.getSnapshot(SESSION_KEY).texts).toEqual({
      left: "",
      right: "Answer B",
    });
    expect(h.controller.getSnapshot(SESSION_KEY).fetched).toEqual({ right: RIGHT_KEY });

    // Second refresh retries only the previously failed left side.
    await h.controller.refresh(SESSION_KEY);
    await flushMicrotasks();

    expect(h.controller.getSnapshot(SESSION_KEY).texts).toEqual({
      left: "Recovered A",
      right: "Answer B",
    });
    expect(leftAttempts).toBe(2);
  });

  it("respects starting guard and epoch race protection during overlapping refresh and discard", async () => {
    const h = makeHarness();

    // 1) Starting guard: refresh while startComparison is in-flight does not call status RPC.
    const startDeferred = createDeferred<SideBySideView>();
    h.request.mockImplementationOnce(() => startDeferred.promise);
    const startPromise = h.controller.startComparison({
      key: SESSION_KEY,
      text: "race test",
      models: ["model/a", "model/b"],
    });

    const duringStart = await h.controller.refresh(SESSION_KEY);
    expect(duringStart?.phase).toBe("starting");
    expect(h.request).toHaveBeenCalledTimes(1);

    startDeferred.resolve(runningView());
    await startPromise;

    // 2) Epoch guard: a stale refresh resolving after discard must NOT resurrect the old view.
    const statusDeferred = createDeferred<SideBySideView>();
    h.request.mockImplementation(async (method: string) => {
      if (method === "pinkie.chat.sideBySide.status") {
        return statusDeferred.promise;
      }
      if (method === "pinkie.chat.sideBySide.discard") {
        return { ok: true };
      }
      return null;
    });

    const staleRefresh = h.controller.refresh(SESSION_KEY);
    const discarded = await h.controller.discard(SESSION_KEY);
    expect(discarded).toBe(true);
    expect(h.controller.view(SESSION_KEY)).toBeNull();

    statusDeferred.resolve(runningView("final", "final", "choosing"));
    await staleRefresh;

    expect(h.controller.view(SESSION_KEY)).toBeNull();
    expect(h.controller.active(SESSION_KEY)).toBe(false);
  });
});

describe("side-by-side controller: abort, adopt, and discard", () => {
  it("aborts a side or all sides and refreshes status", async () => {
    const h = makeHarness();
    const abortedView = runningView("aborted", "running", "running");
    h.request.mockImplementation(async (method: string) => {
      if (method === "pinkie.chat.sideBySide.abort") {
        return { ok: true };
      }
      if (method === "pinkie.chat.sideBySide.status") {
        return abortedView;
      }
      if (method === "chat.history") {
        return { messages: [] };
      }
      return null;
    });

    expect(await h.controller.abort(SESSION_KEY, "left")).toBe(true);
    expect(h.request).toHaveBeenCalledWith("pinkie.chat.sideBySide.abort", {
      key: SESSION_KEY,
      side: "left",
    });
    expect(h.request).toHaveBeenCalledWith("pinkie.chat.sideBySide.status", {
      key: SESSION_KEY,
    });

    expect(await h.controller.abort(SESSION_KEY)).toBe(true);
    expect(h.request).toHaveBeenCalledWith("pinkie.chat.sideBySide.abort", {
      key: SESSION_KEY,
    });
  });

  it("adopts a side, clears view/texts, invokes onAdopted, and returns notice when modelSaved is false", async () => {
    const h = makeHarness();
    h.request.mockResolvedValueOnce(runningView("final", "final", "choosing"));
    await h.controller.startComparison({
      key: SESSION_KEY,
      text: "pick one",
      models: ["model/a", "model/b"],
    });
    h.controller.handleGatewayEvent("chat", {
      sessionKey: LEFT_KEY,
      state: "delta",
      message: "Draft A",
    });

    h.request.mockResolvedValueOnce({
      modelSaved: false,
      leaf: { id: "leaf-123" },
    });

    const adopted = await h.controller.adopt(SESSION_KEY, "left");

    expect(adopted).toEqual({
      ok: true,
      notice: SIDE_BY_SIDE_COPY.modelNotSaved,
      leaf: { id: "leaf-123" },
    });
    expect(h.request).toHaveBeenCalledWith("pinkie.chat.sideBySide.adopt", {
      key: SESSION_KEY,
      side: "left",
    });
    expect(h.onAdopted).toHaveBeenCalledWith(SESSION_KEY, { id: "leaf-123" });
    expect(h.controller.view(SESSION_KEY)).toBeNull();
    expect(h.controller.getSnapshot(SESSION_KEY).texts).toEqual({ left: "", right: "" });
  });

  it.each(["adopt", "discard", "abort"] as const)(
    "retains the choosing comparison and reports the exact inner %s refusal before a successful retry",
    async (action) => {
      const h = makeHarness();
      const choosing = runningView("final", "final", "choosing");
      h.request.mockImplementation(async (method) => {
        if (method === "pinkie.chat.sideBySide" || method === "pinkie.chat.sideBySide.status") {
          return choosing;
        }
        return { messages: [] };
      });
      await h.controller.startComparison({
        key: SESSION_KEY,
        text: "keep both drafts",
        models: ["model/a", "model/b"],
      });
      h.controller.handleGatewayEvent("chat", {
        sessionKey: LEFT_KEY,
        state: "delta",
        message: "Draft A",
      });
      h.controller.handleGatewayEvent("chat", {
        sessionKey: RIGHT_KEY,
        state: "delta",
        message: "Draft B",
      });
      const before = h.controller.getSnapshot(SESSION_KEY);
      const messages: string[] = [];
      const onToast = (event: Event) =>
        messages.push((event as CustomEvent<{ message: string }>).detail.message);
      window.addEventListener("laolao:toast", onToast);
      const error = "服务端拒绝这次操作";
      const invoke = () =>
        action === "adopt"
          ? h.controller.adopt(SESSION_KEY, "left")
          : action === "discard"
            ? h.controller.discard(SESSION_KEY)
            : h.controller.abort(SESSION_KEY, "left");
      try {
        const rpc = "pinkie.chat.sideBySide." + action;
        h.request.mockImplementation(async (method) => {
          if (method === rpc) {
            return { ok: false, error, leaf: { id: "must-not-reload" } };
          }
          return method === "pinkie.chat.sideBySide.status" ? choosing : { messages: [] };
        });
        h.request.mockClear();
        expect(await invoke()).toEqual(action === "adopt" ? { ok: false, error } : false);
        expect(messages).toEqual([error]);
        const after = h.controller.getSnapshot(SESSION_KEY);
        expect(after.view).toBe(before.view);
        expect(after.phase).toBe("choosing");
        expect(after.texts).toEqual(before.texts);
        expect(after.question).toBe(before.question);
        expect(after.busy).toBe(false);
        expect(h.onAdopted).not.toHaveBeenCalled();
        expect(h.request).toHaveBeenCalledTimes(1);

        const leaf = { id: "accepted" };
        h.request.mockImplementation(async (method) =>
          method === rpc ? { ok: true, leaf } : choosing,
        );
        expect(await invoke()).toEqual(action === "adopt" ? { ok: true, leaf } : true);
        expect(messages).toEqual([error]);
        if (action === "adopt") {
          expect(h.onAdopted).toHaveBeenCalledExactlyOnceWith(SESSION_KEY, leaf);
        } else {
          expect(h.onAdopted).not.toHaveBeenCalled();
        }
        expect(h.controller.view(SESSION_KEY)).toBe(action === "abort" ? choosing : null);
      } finally {
        window.removeEventListener("laolao:toast", onToast);
      }
    },
  );

  it("discards an active comparison and clears view state", async () => {
    const h = makeHarness();
    h.request.mockResolvedValueOnce(runningView("final", "final", "choosing"));
    await h.controller.startComparison({
      key: SESSION_KEY,
      text: "discard me",
      models: ["model/a", "model/b"],
    });

    h.request.mockResolvedValueOnce({ ok: true });
    expect(await h.controller.discard(SESSION_KEY)).toBe(true);
    expect(h.request).toHaveBeenCalledWith("pinkie.chat.sideBySide.discard", {
      key: SESSION_KEY,
    });
    expect(h.controller.view(SESSION_KEY)).toBeNull();
    expect(h.controller.active(SESSION_KEY)).toBe(false);
  });
});

describe("side-by-side controller: coexistence & ref-counted Pinkie bridge", () => {
  it("installs sideBySideNative and compat sideBySide when absent, ref-counts across panes, and cleans up on last dispose", () => {
    (globalThis as { Pinkie?: Record<string, unknown> }).Pinkie = { other: "keep" };

    const first = makeHarness({ getSessionKey: () => "agent:main:one" });
    const second = startSideBySideController({
      isActive: () => false,
      getSessionKey: () => "agent:main:two",
      request: vi.fn(),
    });
    trackedControllers.push(second);

    const pinkie = pinkieGlobal();
    expect(pinkie?.["other"]).toBe("keep");
    expect(pinkie?.["sideBySideNative"]).toBeDefined();
    expect(pinkie?.["sideBySide"]).toBe(pinkie?.["sideBySideNative"]);

    const bridge = pinkie?.["sideBySideNative"] as SideBySideBridge;
    expect(bridge.supported()).toBe(true);

    // Disposing first pane keeps bridge alive for second pane.
    first.controller.dispose();
    expect(pinkieGlobal()?.["sideBySideNative"]).toBe(bridge);
    expect(pinkieGlobal()?.["sideBySide"]).toBe(bridge);

    // Disposing last pane removes only the keys this module installed, preserving unrelated Pinkie keys.
    second.dispose();
    expect(pinkieGlobal()?.["sideBySideNative"]).toBeUndefined();
    expect(pinkieGlobal()?.["sideBySide"]).toBeUndefined();
    expect(pinkieGlobal()?.["other"]).toBe("keep");
  });

  it("leaves Pinkie.sideBySide for a legacy laolao-side-by-side.js tag in the page, then yields once it claims the slot", () => {
    const tag = document.createElement("script");
    tag.src = "/laolao-side-by-side.js?v=1";
    document.head.append(tag);
    try {
      const { controller } = makeHarness();
      const pinkie = pinkieGlobal();
      expect(pinkie?.["sideBySideNative"]).toBeDefined();
      // The legacy first-owner rule is `if (ns.sideBySide) return;`: the slot must stay empty.
      expect(pinkie && Object.hasOwn(pinkie, "sideBySide")).toBe(false);
      expect(controller.isLegacyActive()).toBe(false);

      const legacy = Object.freeze({ supported: () => true, active: () => false });
      pinkie!.sideBySide = legacy;
      expect(controller.isLegacyActive()).toBe(true);
      expect(resolveNativeSideBySideSnapshot(controller, SESSION_KEY)).toBeNull();

      controller.dispose();
      expect(pinkieGlobal()?.["sideBySide"]).toBe(legacy);
    } finally {
      tag.remove();
    }
  });

  it("deletes window.Pinkie when created by this module and routes bridge calls & subscriptions to the active pane", async () => {
    expect(pinkieGlobal()).toBeUndefined();

    const h = makeHarness();
    const bridge = pinkieGlobal()?.["sideBySideNative"] as SideBySideBridge;
    const bridgeListener = vi.fn();
    const unsubscribe = bridge.subscribe(bridgeListener);

    expect(bridge.arm(SESSION_KEY, true, { currentModel: "model/a" })).toBe(true);
    expect(bridge.setPick(SESSION_KEY, 1, "model/b")).toEqual(["model/a", "model/b"]);
    expect(bridge.armed(SESSION_KEY)).toBe(true);
    expect(bridgeListener).toHaveBeenCalled();

    h.request.mockResolvedValueOnce(runningView("final", "final", "choosing"));
    const started = await bridge.startComparison({ key: SESSION_KEY, text: "via bridge" });
    expect(started.ok).toBe(true);
    expect(bridge.active(SESSION_KEY)).toBe(true);

    h.request.mockResolvedValueOnce({ modelSaved: true, leaf: { id: "leaf-ok" } });
    const adopted = await bridge.adopt("right");
    expect(adopted).toEqual({ ok: true, leaf: { id: "leaf-ok" } });
    expect(adopted.notice).toBeUndefined();

    unsubscribe();
    h.controller.dispose();
    expect(pinkieGlobal()).toBeUndefined();
  });

  it("keeps direct-start catalog and composer choices separate from an actual armed send", async () => {
    const h = makeHarness();
    const bridge = pinkieGlobal()?.["sideBySide"] as SideBySideBridge;
    const explicit = { key: SESSION_KEY, models: ["model/a", "model/b"] as const, text: "direct" };
    h.request.mockResolvedValueOnce(runningView());
    expect(await bridge.start(explicit)).not.toBeNull();
    expect(h.controller.getSnapshot(SESSION_KEY).catalogPrimed).toBe(false);
    h.request.mockResolvedValueOnce({ ok: true });
    await h.controller.discard(SESSION_KEY);

    expect(h.controller.arm(SESSION_KEY, true, { currentModel: "model/c" })).toBe(true);
    h.controller.setPick(SESSION_KEY, 1, "model/d");
    h.request.mockResolvedValueOnce(runningView());
    expect(await bridge.start(explicit)).not.toBeNull();
    const during = h.controller.getSnapshot(SESSION_KEY);
    expect(during.catalogPrimed).toBe(true);
    expect(during.armed).toBe(true);
    expect(during.pick).toEqual(["model/c", "model/d"]);
    expect(h.controller.arm(SESSION_KEY, true)).toBe(false);
    expect(h.controller.armed(SESSION_KEY)).toBe(true);
    expect(h.controller.decideSend({ key: SESSION_KEY, text: "another draft" })).toMatchObject({
      action: "toast",
      message: SIDE_BY_SIDE_MESSAGES.WAIT,
    });
    expect(
      h.request.mock.calls.filter(([method]) => method === "pinkie.chat.sideBySide"),
    ).toHaveLength(2);
    h.request.mockResolvedValueOnce({ ok: true });
    await h.controller.discard(SESSION_KEY);
    expect(h.controller.armed(SESSION_KEY)).toBe(true);
    expect(h.controller.getSnapshot(SESSION_KEY).pick).toEqual(["model/c", "model/d"]);

    h.request.mockResolvedValueOnce(runningView());
    await h.controller.startComparison({ key: SESSION_KEY, text: "actual armed send" });
    expect(h.request).toHaveBeenLastCalledWith("pinkie.chat.sideBySide", {
      key: SESSION_KEY,
      models: ["model/c", "model/d"],
      text: "actual armed send",
    });
    expect(h.controller.armed(SESSION_KEY)).toBe(false);
  });

  it("forwards the legacy .start entryId call to exactly the named pane and returns its view", async () => {
    const otherKey = "agent:main:other";
    const active = makeHarness();
    const other = makeHarness({ isActive: () => false, getSessionKey: () => otherKey });
    const pane = Object.assign(document.createElement("openclaw-chat-pane"), {
      state: { sessionKey: otherKey },
    });
    const anchor = document.createElement("div");
    pane.append(anchor);
    const bridge = pinkieGlobal()?.["sideBySide"] as SideBySideBridge;
    const pending = createDeferred<SideBySideView>();
    other.request.mockReturnValueOnce(pending.promise);
    const comparison = bridge.start({
      pane,
      key: otherKey,
      entryId: "retry-1",
      anchor,
      models: ["model/a", "model/b"],
    });
    expect(other.request).toHaveBeenCalledExactlyOnceWith("pinkie.chat.sideBySide", {
      key: otherKey,
      entryId: "retry-1",
      models: ["model/a", "model/b"],
    });
    expect(active.request).not.toHaveBeenCalled();
    // A second start while the request is pending is blocked by the same native state.
    expect(
      await bridge.start({ pane, entryId: "retry-1", models: ["model/a", "model/b"] }),
    ).toBeNull();
    expect(other.request).toHaveBeenCalledTimes(1);
    active.setSessionKey("agent:main:new");
    const liveView = runningView();
    pending.resolve(liveView);
    expect(await comparison).toEqual(liveView);
    expect(other.controller.view(otherKey)).toEqual(liveView);
    expect(active.controller.view(otherKey)).toBeNull();
    expect(active.request).not.toHaveBeenCalled();
  });

  it("does not submit twice when two live panes share a session and focus moves while starting", async () => {
    const first = makeHarness();
    const second = makeHarness();
    second.setActive(false);
    const bridge = pinkieGlobal()?.["sideBySide"] as SideBySideBridge;
    const pending = createDeferred<SideBySideView>();
    first.request.mockReturnValueOnce(pending.promise);
    const opts = { key: SESSION_KEY, entryId: "retry", models: ["model/a", "model/b"] as const };
    const started = bridge.start(opts);
    first.setActive(false);
    second.setActive(true);
    second.request.mockResolvedValueOnce(runningView());
    try {
      expect(await bridge.start(opts)).toBeNull();
      expect(second.request).not.toHaveBeenCalled();
    } finally {
      pending.resolve(runningView());
    }
    expect(await started).toEqual(runningView());
    expect(first.request).toHaveBeenCalledTimes(1);
  });

  it("blocks native message mutations in another pane of the same session while starting", async () => {
    const first = makeHarness();
    const second = makeHarness();
    const unrelated = makeHarness({ getSessionKey: () => "agent:main:unrelated" });
    const pending = createDeferred<SideBySideView>();
    first.request.mockReturnValueOnce(pending.promise);
    const comparison = first.controller.startComparison({
      key: SESSION_KEY,
      text: "synthetic",
      models: ["model/a", "model/b"],
    });
    expect(isSideBySidePaneBusy(first.controller, SESSION_KEY)).toBe(true);
    expect(isSideBySidePaneBusy(second.controller, SESSION_KEY)).toBe(true);
    expect(second.controller.active(SESSION_KEY)).toBe(false);
    const request = vi.fn(async () => ({ ok: true }));
    const actions = createMessageActionsRuntime({
      request,
      sessionKey: () => SESSION_KEY,
      busy: () => false,
      reload: async () => {},
      changed: () => {},
    });
    expect(await actions.act("pinkie.chat.regenerate", { entryId: "ask" })).toBe(false);
    expect(request).not.toHaveBeenCalled();
    expect(isSideBySidePaneBusy(unrelated.controller, "agent:main:unrelated")).toBe(false);
    pending.resolve(runningView());
    await comparison;
    expect(isSideBySidePaneBusy(second.controller, SESSION_KEY)).toBe(true);
    first.controller.dispose();
    expect(isSideBySidePaneBusy(second.controller, SESSION_KEY)).toBe(false);
  });

  it("routes the actual message action button through the compat entry when a pair is already chosen", async () => {
    const h = makeHarness();
    h.controller.setPick(SESSION_KEY, 0, "model/a");
    h.controller.setPick(SESSION_KEY, 1, "model/b");
    const pane = Object.assign(document.createElement("openclaw-chat-pane"), {
      state: { sessionKey: SESSION_KEY },
    });
    const group = document.createElement("div");
    group.className = "chat-group";
    pane.append(group);
    document.body.append(pane);
    const runtime = { rating: () => null, act: vi.fn() } as unknown as MessageActionsRuntime;
    const bridge = pinkieGlobal()?.["sideBySide"] as SideBySideBridge;
    const start = vi.spyOn(bridge, "start");
    try {
      render(
        renderNativeAssistantActions({
          runtime,
          userId: "retry-user-entry",
          ownId: "assistant-entry",
          markdown: "old answer",
          busy: false,
          editable: true,
          models: [],
          sessionKey: SESSION_KEY,
        }),
        group,
      );
      const result = runningView();
      h.request.mockResolvedValueOnce(result);
      group.querySelector<HTMLButtonElement>('[aria-label="并排再答"]')!.click();
      expect(start).toHaveBeenCalledExactlyOnceWith({
        pane,
        key: SESSION_KEY,
        entryId: "retry-user-entry",
        anchor: group,
      });
      expect(await start.mock.results[0]?.value).toEqual(result);
      expect(h.request).toHaveBeenCalledExactlyOnceWith("pinkie.chat.sideBySide", {
        key: SESSION_KEY,
        models: ["model/a", "model/b"],
        entryId: "retry-user-entry",
      });
      expect(runtime.act).not.toHaveBeenCalled();
    } finally {
      start.mockRestore();
      pane.remove();
    }
  });

  it("uses a supplied pane's current session key when key is omitted and keeps text mode intact", async () => {
    const primary = makeHarness();
    const secondKey = "agent:main:second";
    const second = makeHarness({ isActive: () => false, getSessionKey: () => secondKey });
    const pane = Object.assign(document.createElement("openclaw-chat-pane"), {
      state: { sessionKey: secondKey },
    });
    const bridge = pinkieGlobal()?.["sideBySideNative"] as SideBySideBridge;
    const liveView = runningView();
    second.request.mockResolvedValueOnce(liveView);
    expect(
      await bridge.start({
        pane,
        text: "  explicit question  ",
        models: ["model/a", "model/b"],
        mode: "metre",
      }),
    ).toEqual(liveView);
    expect(second.request).toHaveBeenCalledExactlyOnceWith("pinkie.chat.sideBySide", {
      key: secondKey,
      text: "explicit question",
      models: ["model/a", "model/b"],
    });
    expect(second.storage.data.get(sideBySidePairStorageKey("metre"))).toBe(
      JSON.stringify(["model/a", "model/b"]),
    );
    expect(primary.request).not.toHaveBeenCalled();
  });

  it("does not dispatch stale or missing-key legacy comparisons and reports the native blocked result", async () => {
    const h = makeHarness();
    const pane = Object.assign(document.createElement("openclaw-chat-pane"), {
      state: { sessionKey: SESSION_KEY },
    });
    const bridge = pinkieGlobal()?.["sideBySide"] as SideBySideBridge;
    const messages: string[] = [];
    const onToast = (event: Event) =>
      messages.push((event as CustomEvent<{ message: string }>).detail.message);
    window.addEventListener("laolao:toast", onToast);
    try {
      expect(
        await bridge.start({
          pane,
          key: "agent:main:stale",
          entryId: "old",
          models: ["model/a", "model/b"],
        }),
      ).toBeNull();
      expect(
        await bridge.start({
          key: "agent:main:missing",
          entryId: "old",
          models: ["model/a", "model/b"],
        }),
      ).toBeNull();
      expect(await bridge.start({ pane, entryId: "cold" })).toBeNull();
      expect(h.request).not.toHaveBeenCalled();
      expect(messages).toEqual([
        SIDE_BY_SIDE_COPY.noSession,
        SIDE_BY_SIDE_COPY.noSession,
        SIDE_BY_SIDE_MESSAGES.PICK_TWO,
      ]);

      h.request.mockRejectedValueOnce(new Error("synthetic refusal"));
      expect(
        await bridge.start({ pane, entryId: "explicit", models: ["model/a", "model/b"] }),
      ).toBeNull();
      expect(h.request).toHaveBeenCalledTimes(1);
      expect(messages.at(-1)).toContain("synthetic refusal");
    } finally {
      window.removeEventListener("laolao:toast", onToast);
    }
  });

  it("opens a chooser beside the history anchor and waits for an explicit model pair", async () => {
    const h = makeHarness({
      getCurrentModel: () => "model/a",
      getAvailableModels: () => ["model/a", "model/b"],
    });
    const pane = Object.assign(document.createElement("div"), {
      state: { sessionKey: SESSION_KEY },
    });
    const thread = document.createElement("div");
    thread.className = "chat-thread-inner";
    const group = document.createElement("div");
    thread.append(group);
    pane.append(thread);
    document.body.append(pane);
    const bridge = pinkieGlobal()?.["sideBySide"] as SideBySideBridge;
    try {
      expect(await bridge.start({ pane, anchor: group, entryId: "retry" })).toBeNull();
      expect(h.request).not.toHaveBeenCalled();
      let chooser = group.nextElementSibling!;
      expect(chooser.matches(".pinkie-sbs[data-phase=pick]")).toBe(true);
      const selects = chooser.querySelectorAll<HTMLSelectElement>("select");
      expect(selects[0].value).toBe("model/a");
      expect(selects[1].value).toBe("");
      expect(await bridge.start({ pane, anchor: group, entryId: "retry" })).toBeNull();
      expect(thread.querySelectorAll(".pinkie-sbs")).toHaveLength(1);
      chooser = group.nextElementSibling!;
      const right = chooser.querySelectorAll<HTMLSelectElement>("select")[1];
      right.value = "model/b";
      right.dispatchEvent(new Event("change"));
      const start = chooser.querySelector<HTMLButtonElement>(".pinkie-sbs__go")!;
      expect(start.disabled).toBe(false);
      h.request.mockResolvedValueOnce(runningView());
      start.click();
      start.click();
      await flushMicrotasks();
      expect(h.request).toHaveBeenCalledExactlyOnceWith("pinkie.chat.sideBySide", {
        key: SESSION_KEY,
        entryId: "retry",
        models: ["model/a", "model/b"],
      });
      expect(group.nextElementSibling).toBeNull();
    } finally {
      pane.remove();
    }
  });

  it.each(["mm/gemini-3.6-flash", "google/gemini-3-pro"])(
    "presents human catalog names in picker order, prepending only an absent current model (%s)",
    async (currentModel) => {
      const presentation = [
        { value: "openai/gpt-5.2", label: "GPT-5.2" },
        { value: "google/gemini-3-flash", label: "Gemini 3 Flash" },
        { value: "google/gemini-3-pro", label: "Gemini 3 Pro" },
        { value: "anthropic/claude-sonnet-4-6", label: "Claude Sonnet 4.6" },
      ];
      const h = makeHarness({
        getCurrentModel: () => currentModel,
        getAvailableModels: () => presentation.map((model) => model.value).toReversed(),
        getHistoryModelOptions: () => presentation,
      });
      const pane = Object.assign(document.createElement("div"), {
        state: { sessionKey: SESSION_KEY },
      });
      const thread = document.createElement("div");
      thread.className = "chat-thread-inner";
      const group = document.createElement("div");
      thread.append(group);
      pane.append(thread);
      document.body.append(pane);
      const bridge = pinkieGlobal()?.["sideBySide"] as SideBySideBridge;
      try {
        await bridge.start({ pane, anchor: group, entryId: "retry" });
        const chooser = group.nextElementSibling!;
        const selects = chooser.querySelectorAll<HTMLSelectElement>("select");
        const inspect = (select: HTMLSelectElement) =>
          Array.from(select.options).map((option) => [option.value, option.textContent]);
        const missing = presentation.some((model) => model.value === currentModel)
          ? []
          : [[currentModel, currentModel]];
        const rows = presentation.map((model) => [model.value, model.label]);
        expect(inspect(selects[0])).toEqual([["", "选左边的模型…"], ...missing, ...rows]);
        expect(inspect(selects[1])).toEqual([["", "选右边的模型…"], ...rows]);
        expect(selects[0].value).toBe(currentModel);
        expect(selects[1].value).toBe("");
        expect(h.request).not.toHaveBeenCalled();
        selects[1].value = "openai/gpt-5.2";
        selects[1].dispatchEvent(new Event("change"));
        h.request.mockResolvedValueOnce(runningView());
        chooser.querySelector<HTMLButtonElement>(".pinkie-sbs__go")!.click();
        await flushMicrotasks();
        expect(h.request).toHaveBeenCalledExactlyOnceWith("pinkie.chat.sideBySide", {
          key: SESSION_KEY,
          entryId: "retry",
          models: [currentModel, "openai/gpt-5.2"],
        });
      } finally {
        pane.remove();
      }
    },
  );

  it("does not submit a stale anchored chooser after switching sessions", async () => {
    const h = makeHarness({
      getCurrentModel: () => "model/a",
      getAvailableModels: () => ["model/a", "model/b"],
    });
    const pane = Object.assign(document.createElement("div"), {
      state: { sessionKey: SESSION_KEY },
    });
    const thread = document.createElement("div");
    thread.className = "chat-thread-inner";
    const group = document.createElement("div");
    thread.append(group);
    pane.append(thread);
    document.body.append(pane);
    const bridge = pinkieGlobal()?.["sideBySide"] as SideBySideBridge;
    try {
      await bridge.start({ pane, anchor: group, entryId: "retry" });
      const chooser = group.nextElementSibling!;
      const right = chooser.querySelectorAll<HTMLSelectElement>("select")[1];
      right.value = "model/b";
      right.dispatchEvent(new Event("change"));
      h.setSessionKey("agent:main:other");
      chooser.querySelector<HTMLButtonElement>(".pinkie-sbs__go")!.click();
      expect(h.request).not.toHaveBeenCalled();
      expect(group.nextElementSibling).toBeNull();
    } finally {
      pane.remove();
    }
  });

  it("retains a foreign legacy .start owner when the native bridge is acquired or disposed", () => {
    const legacy = Object.freeze({ start: vi.fn(), supported: () => true });
    (globalThis as { Pinkie?: Record<string, unknown> }).Pinkie = { sideBySide: legacy };
    const h = makeHarness();
    const native = pinkieGlobal()?.["sideBySideNative"] as SideBySideBridge;
    expect(typeof native.start).toBe("function");
    expect(pinkieGlobal()?.["sideBySide"]).toBe(legacy);
    expect(legacy.start).not.toHaveBeenCalled();
    h.controller.dispose();
    expect(pinkieGlobal()?.["sideBySide"]).toBe(legacy);
  });

  it("locally dismisses only the lost comparison for the requested session via the bridge", async () => {
    const h = makeHarness();
    const bridge = pinkieGlobal()?.["sideBySideNative"] as SideBySideBridge;
    const otherKey = "agent:main:other";
    h.request.mockResolvedValueOnce({ phase: "lost" }).mockResolvedValueOnce(runningView());
    await h.controller.refresh(SESSION_KEY);
    await h.controller.refresh(otherKey);
    expect(h.controller.view(SESSION_KEY)?.phase).toBe("lost");
    expect(h.controller.view(otherKey)?.phase).toBe("running");
    h.request.mockClear();

    const listener = vi.fn();
    const unsubscribe = h.controller.subscribe(listener);
    try {
      expect(bridge.dismissLost(otherKey)).toBe(false);
      expect(h.controller.view(otherKey)?.phase).toBe("running");
      expect(listener).not.toHaveBeenCalled();
      expect(bridge.dismissLost(SESSION_KEY)).toBe(true);
      expect(h.controller.getSnapshot(SESSION_KEY).view).toBeNull();
      expect(h.controller.getSnapshot(SESSION_KEY).phase).toBe("");
      expect(h.controller.view(otherKey)?.phase).toBe("running");
      expect(listener).toHaveBeenCalledOnce();
      expect(bridge.dismissLost(SESSION_KEY)).toBe(false);
      expect(listener).toHaveBeenCalledOnce();
      expect(h.request).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it("never overwrites a pre-existing legacy window.Pinkie.sideBySide and suppresses passive events and wake listeners", async () => {
    const legacySideBySide = { marker: "legacy-laolao-side-by-side" };
    (globalThis as { Pinkie?: Record<string, unknown> }).Pinkie = {
      sideBySide: legacySideBySide,
    };

    const h = makeHarness();
    expect(pinkieGlobal()?.["sideBySide"]).toBe(legacySideBySide);
    expect(pinkieGlobal()?.["sideBySideNative"]).toBeDefined();

    // Seed an active native view directly via explicit startComparison to test passive suppression.
    h.request.mockResolvedValueOnce(runningView());
    await h.controller.startComparison({
      key: SESSION_KEY,
      text: "coexist test",
      models: ["model/a", "model/b"],
    });
    expect(h.request).toHaveBeenCalledTimes(1);

    // Passive gateway events yield immediately with ZERO state changes or RPCs.
    expect(
      h.controller.handleGatewayEvent("chat", {
        sessionKey: LEFT_KEY,
        state: "final",
        message: "Should be suppressed",
      }),
    ).toBe(false);
    expect(h.controller.getSnapshot(SESSION_KEY).texts.left).toBe("");
    expect(h.request).toHaveBeenCalledTimes(1);

    // Passive window/document wake listeners also yield with ZERO RPCs.
    window.dispatchEvent(new Event("pinkie:app-foreground"));
    document.dispatchEvent(new Event("visibilitychange"));
    await flushMicrotasks();
    expect(h.request).toHaveBeenCalledTimes(1);

    // Explicit { forceNative: true } still delivers into the native controller.
    expect(
      h.controller.handleGatewayEvent(
        "chat",
        {
          sessionKey: LEFT_KEY,
          state: "delta",
          message: "Forced native text",
        },
        { forceNative: true },
      ),
    ).toBe(true);
    expect(h.controller.getSnapshot(SESSION_KEY).texts.left).toBe("Forced native text");

    // Disposing removes sideBySideNative and leaves legacy sideBySide untouched.
    h.controller.dispose();
    expect(pinkieGlobal()?.["sideBySideNative"]).toBeUndefined();
    expect(pinkieGlobal()?.["sideBySide"]).toBe(legacySideBySide);
  });

  it("yields immediately if legacy window.Pinkie.sideBySide attaches AFTER start() and never deletes it on dispose()", async () => {
    const h = makeHarness();
    h.request.mockResolvedValueOnce(runningView());
    await h.controller.startComparison({
      key: SESSION_KEY,
      text: "late legacy",
      models: ["model/a", "model/b"],
    });

    // Before legacy loads, passive foreground wake refreshes the active comparison.
    h.request.mockResolvedValueOnce(runningView());
    window.dispatchEvent(new Event("pinkie:app-foreground"));
    await flushMicrotasks();
    expect(h.request).toHaveBeenCalledTimes(2);

    // Now legacy laolao-side-by-side.js loads after start() and claims window.Pinkie.sideBySide.
    const lateLegacy = { marker: "late-legacy" };
    const pinkie = pinkieGlobal();
    if (pinkie) {
      pinkie["sideBySide"] = lateLegacy;
    }

    // Both passive gateway events and passive wake listeners must immediately yield.
    expect(
      h.controller.handleGatewayEvent("chat", {
        sessionKey: LEFT_KEY,
        state: "final",
        message: "Suppressed after late legacy",
      }),
    ).toBe(false);
    window.dispatchEvent(new Event("pinkie:app-foreground"));
    await flushMicrotasks();
    expect(h.request).toHaveBeenCalledTimes(2);

    // Dispose must delete sideBySideNative without deleting lateLegacy's window.Pinkie.sideBySide.
    h.controller.dispose();
    expect(pinkieGlobal()?.["sideBySideNative"]).toBeUndefined();
    expect(pinkieGlobal()?.["sideBySide"]).toBe(lateLegacy);
  });

  it("exposes isLegacyActive() reflecting a foreign window.Pinkie.sideBySide, ignoring its own installed compat shim", () => {
    const h = makeHarness();

    // No foreign bridge yet: this module's own compat shim must not count as legacy.
    expect(h.controller.isLegacyActive()).toBe(false);
    expect(pinkieGlobal()?.["sideBySide"]).toBe(pinkieGlobal()?.["sideBySideNative"]);

    // A foreign laolao-side-by-side.js attaching after start() flips it to true.
    const lateLegacy = { marker: "late-legacy" };
    const pinkie = pinkieGlobal();
    if (pinkie) {
      pinkie["sideBySide"] = lateLegacy;
    }
    expect(h.controller.isLegacyActive()).toBe(true);

    h.controller.dispose();
  });
});

describe("resolveNativeSideBySideSnapshot", () => {
  const snapshot = { sessionKey: SESSION_KEY } as unknown as SideBySideSnapshot;

  it("returns the controller snapshot when no legacy bridge owns rendering", () => {
    const getSnapshot = vi.fn(() => snapshot);
    const result = resolveNativeSideBySideSnapshot(
      { isLegacyActive: () => false, getSnapshot },
      SESSION_KEY,
    );
    expect(result).toBe(snapshot);
    expect(getSnapshot).toHaveBeenCalledWith(SESSION_KEY);
  });

  it("yields (null) while the legacy injection owns window.Pinkie.sideBySide", () => {
    const getSnapshot = vi.fn(() => snapshot);
    const result = resolveNativeSideBySideSnapshot(
      { isLegacyActive: () => true, getSnapshot },
      SESSION_KEY,
    );
    expect(result).toBeNull();
    expect(getSnapshot).not.toHaveBeenCalled();
  });

  it("returns null when the pane has no controller yet", () => {
    expect(resolveNativeSideBySideSnapshot(null, SESSION_KEY)).toBeNull();
    expect(resolveNativeSideBySideSnapshot(undefined, SESSION_KEY)).toBeNull();
  });
});

describe("legacy bridge claiming ownership after start", () => {
  function setup(readyState: DocumentReadyState) {
    let legacy = false;
    const doc = Object.assign(new EventTarget(), { readyState }) as unknown as Document;
    const win = new EventTarget() as unknown as Window;
    const controller = createSideBySideController({
      isActive: () => true,
      getSessionKey: () => SESSION_KEY,
      request: vi.fn(async () => ({})),
      isLegacyActive: () => legacy,
      storage: null,
      document: doc,
      window: win,
    });
    const listener = vi.fn();
    controller.subscribe(listener);
    controller.start();
    return {
      controller,
      doc,
      win,
      listener,
      setLegacy: (value: boolean) => {
        legacy = value;
      },
    };
  }

  it("notifies at DOMContentLoaded when a deferred legacy script took over", () => {
    const h = setup("loading");
    expect(resolveNativeSideBySideSnapshot(h.controller, SESSION_KEY)).not.toBeNull();
    h.setLegacy(true);
    h.doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(h.listener).toHaveBeenCalledTimes(1);
    expect(resolveNativeSideBySideSnapshot(h.controller, SESSION_KEY)).toBeNull();
    h.controller.dispose();
  });

  it.each(["DOMContentLoaded", "load"] as const)(
    "rechecks interactive ownership at %s exactly once",
    (event) => {
      const h = setup("interactive");
      expect(resolveNativeSideBySideSnapshot(h.controller, SESSION_KEY)).not.toBeNull();
      h.setLegacy(true);
      (event === "load" ? h.win : h.doc).dispatchEvent(new Event(event));
      h.win.dispatchEvent(new Event("load"));
      expect(h.listener).toHaveBeenCalledTimes(1);
      expect(resolveNativeSideBySideSnapshot(h.controller, SESSION_KEY)).toBeNull();
      h.controller.dispose();
    },
  );

  it("stays quiet at DOMContentLoaded when ownership did not change", () => {
    const h = setup("loading");
    h.doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(h.listener).not.toHaveBeenCalled();
    h.controller.dispose();
  });

  it("does not listen once the document is already parsed", () => {
    const h = setup("complete");
    h.setLegacy(true);
    h.doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(h.listener).not.toHaveBeenCalled();
    h.controller.dispose();
  });

  it("drops the DOMContentLoaded listener on dispose", () => {
    const h = setup("loading");
    h.controller.dispose();
    h.setLegacy(true);
    h.doc.dispatchEvent(new Event("DOMContentLoaded"));
    expect(h.listener).not.toHaveBeenCalled();
  });
});

it("compares busy with the pane's owner, not another native pane's bridge", () => {
  const native = { isLegacyActive: () => false, active: vi.fn(() => false) };
  const yielded = { isLegacyActive: () => true, active: vi.fn(() => false) };
  const scope = globalThis as { Pinkie?: unknown };
  const previous = scope.Pinkie;
  const active = vi.fn((key: string) => key === SESSION_KEY);
  try {
    scope.Pinkie = { sideBySide: { active } };
    expect(isSideBySidePaneBusy(native, SESSION_KEY)).toBe(false);
    expect(active).not.toHaveBeenCalled();
    expect(isSideBySidePaneBusy(yielded, SESSION_KEY)).toBe(true);
    expect(active).toHaveBeenCalledWith(SESSION_KEY);
    expect(isSideBySidePaneBusy(yielded, "agent:main:other")).toBe(false);
    active.mockImplementation(() => {
      throw new Error("legacy offline");
    });
    expect(isSideBySidePaneBusy(yielded, SESSION_KEY)).toBe(true);
  } finally {
    if (previous === undefined) {
      delete scope.Pinkie;
    } else {
      scope.Pinkie = previous;
    }
  }
});
