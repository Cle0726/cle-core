// K6-12c native process-card runtime controller & coexistence-safe bridge tests.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createProcessCardController,
  DEFAULT_PROCESS_SAVE_DEBOUNCE_MS,
  PROCESS_DEFAULTS,
  PROCESS_STORE_KEY,
  startProcessCardController,
  type ProcessCardController,
  type ProcessCardControllerOptions,
  type ProcessCardStorageLike,
  type ProcessStore,
} from "./process-card-controller.ts";

type MemoryStorage = ProcessCardStorageLike & {
  data: Map<string, string>;
  getItem: ReturnType<typeof vi.fn>;
  setItem: ReturnType<typeof vi.fn>;
};

function createMemoryStorage(initial: Record<string, string> = {}): MemoryStorage {
  const data = new Map<string, string>(Object.entries(initial));
  const getItem = vi.fn((key: string) => data.get(key) ?? null);
  const setItem = vi.fn((key: string, value: string) => {
    data.set(key, value);
  });
  return { data, getItem, setItem };
}

type TestGlobalScope = {
  Pinkie?: Record<string, unknown>;
  __laolaoProcessCard?: unknown;
  __pinkieProcessKeep?: unknown;
};

function testGlobal(): TestGlobalScope {
  return globalThis as unknown as TestGlobalScope;
}

const activeControllers: ProcessCardController[] = [];

type Harness = {
  controller: ProcessCardController;
  storage: MemoryStorage;
  advance: (ms: number) => void;
  advancePerf: (ms: number) => void;
  setSession: (sessionKey: string) => void;
  setActive: (active: boolean) => void;
  setReducedMotion: (reduced: boolean) => void;
  fireGatewayWindowEvent: (event: string, payload?: unknown) => void;
  fireSessionSelectedWindowEvent: (sessionKey?: string) => void;
};

function makeHarness(
  overrides: Partial<ProcessCardControllerOptions> = {},
  initialStorage: Record<string, string> = {},
): Harness {
  let session = "agent:main:test";
  let active = true;
  let wallMs = 10_000;
  let perfMs = 1_000;
  let reduced = false;
  const storage = createMemoryStorage(initialStorage);

  const controller = createProcessCardController({
    isActive: () => active,
    getSessionKey: () => session,
    storage,
    now: () => wallMs,
    perfNow: () => perfMs,
    reducedMotion: () => reduced,
    saveDebounceMs: 0,
    ...overrides,
  });
  controller.start();
  activeControllers.push(controller);

  return {
    controller,
    storage,
    advance: (ms) => {
      wallMs += ms;
      perfMs += ms;
    },
    advancePerf: (ms) => {
      perfMs += ms;
    },
    setSession: (next) => {
      session = next;
    },
    setActive: (next) => {
      active = next;
    },
    setReducedMotion: (next) => {
      reduced = next;
    },
    fireGatewayWindowEvent: (event, payload) => {
      window.dispatchEvent(new CustomEvent("pinkie:gateway-event", { detail: { event, payload } }));
    },
    fireSessionSelectedWindowEvent: (sessionKey) => {
      window.dispatchEvent(
        new CustomEvent("pinkie:session-selected", {
          detail: sessionKey === undefined ? undefined : { sessionKey },
        }),
      );
    },
  };
}

beforeEach(() => {
  document.body.replaceChildren();
});

afterEach(() => {
  vi.useRealTimers();
  while (activeControllers.length > 0) {
    activeControllers.pop()?.dispose();
  }
  const g = testGlobal();
  delete g.Pinkie;
  delete g["__laolaoProcessCard"];
  delete g["__pinkieProcessKeep"];
});

describe("process-card sticker preloading", () => {
  const expected = [
    "/laolao-pinkie-status-thinking.png",
    "/laolao-pinkie-status-working.png",
    "/laolao-pinkie-status-writing.png",
    "/laolao-pinkie-status-asking.png",
    "/laolao-pinkie-status-done.png",
    "/laolao-pinkie-status-oops.png",
  ];

  function imageWindow() {
    const requested: string[] = [];
    class ImageAdapter {
      set src(url: string) {
        requested.push(url);
      }
    }
    const actualWindow = Object.assign(new EventTarget(), {
      Image: ImageAdapter,
    }) as unknown as Window;
    const legacyBoot = () => {
      const scope = testGlobal();
      if (scope["__laolaoProcessCard"]) {
        return;
      }
      for (const src of expected) {
        new ImageAdapter().src = src;
      }
      scope["__laolaoProcessCard"] = { schedule() {} };
    };
    return { actualWindow, requested, legacyBoot };
  }

  it("warms all six absolute sticker paths before a run, only once across split panes and remounts", () => {
    const { actualWindow, requested } = imageWindow();
    const a = makeHarness({ window: actualWindow });
    expect(requested).toEqual(expected);
    const b = makeHarness({ window: actualWindow });
    a.controller.start();
    a.controller.dispose();
    b.controller.dispose();
    makeHarness({ window: actualWindow });
    expect(requested).toEqual(expected);

    // Another page/window has its own independent cache lifetime.
    const other = imageWindow();
    makeHarness({ window: other.actualWindow });
    expect(other.requested).toEqual(expected);
  });

  it("does not repeat the legacy owner's synchronous preload, even during a later native pane handoff", () => {
    const { actualWindow, requested, legacyBoot } = imageWindow();
    legacyBoot();
    const legacy = testGlobal()["__laolaoProcessCard"];
    const a = makeHarness({ window: actualWindow });
    expect(a.controller.isLegacyActive()).toBe(true);
    expect(testGlobal()["__laolaoProcessCard"]).toBe(legacy);
    expect(requested).toEqual(expected);
    a.controller.dispose();
    delete testGlobal()["__laolaoProcessCard"];
    makeHarness({ window: actualWindow });
    expect(requested).toEqual(expected);
  });

  it("preloads natively when first to own the bridge; a late legacy guard cannot reload the images", () => {
    const { actualWindow, requested, legacyBoot } = imageWindow();
    const a = makeHarness({ window: actualWindow });
    const owner = testGlobal()["__laolaoProcessCard"];
    expect(owner).toBeTruthy();
    expect(requested).toEqual(expected);
    // The filed Product script begins with `if (window.__laolaoProcessCard) return;`
    // before its own Image loop. A late execution therefore sees our owner.
    legacyBoot();
    expect(a.controller.isLegacyActive()).toBe(false);
    expect(testGlobal()["__laolaoProcessCard"]).toBe(owner);
    expect(requested).toEqual(expected);
  });

  it("does not block controller startup where Image is unavailable", () => {
    const actualWindow = new EventTarget() as unknown as Window;
    const a = makeHarness({ window: actualWindow });
    expect(() => a.controller.start()).not.toThrow();
    expect(testGlobal()["__laolaoProcessCard"]).toBeDefined();
  });
});

describe("storage loading, persistence, pruning and trimming", () => {
  it("loads existing records from PROCESS_STORE_KEY and seeds keep", () => {
    const seeded: ProcessStore = {
      "pinkie:process:agent:main:test:r1": {
        text: "saved thought",
        ms: 2500,
        count: 1,
        at: 5000,
      },
    };
    const h = makeHarness({}, { [PROCESS_STORE_KEY]: JSON.stringify(seeded) });

    expect(h.controller.store["pinkie:process:agent:main:test:r1"]?.text).toBe("saved thought");
    expect(h.controller.keep.has("pinkie:process:agent:main:test:r1")).toBe(true);
    const globalKeep = testGlobal()["__pinkieProcessKeep"] as Set<string> | undefined;
    expect(globalKeep?.has("pinkie:process:agent:main:test:r1")).toBe(true);
  });

  it("tolerates corrupt JSON and throwing storage", () => {
    const h = makeHarness({}, { [PROCESS_STORE_KEY]: "{not-valid-json" });
    expect(h.controller.store).toEqual({});
    expect(h.controller.keep.size).toBe(0);

    const throwingStorage: ProcessCardStorageLike = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
    };
    const h2 = makeHarness({ storage: throwingStorage });
    expect(h2.controller.store).toEqual({});
    h2.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h2.controller.bindCardKey("pinkie:process:agent:main:test:c1");
    expect(() =>
      h2.controller.handleGatewayEvent("agent", {
        stream: "thinking",
        data: { delta: "ok" },
      }),
    ).not.toThrow();
  });

  it("debounces persistence by default and cancels pending timers on dispose", () => {
    vi.useFakeTimers();
    const h = makeHarness({ saveDebounceMs: DEFAULT_PROCESS_SAVE_DEBOUNCE_MS });

    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.controller.bindCardKey("pinkie:process:agent:main:test:c1");
    h.controller.handleGatewayEvent("agent", {
      stream: "thinking",
      data: { delta: "hello" },
    });

    expect(h.storage.setItem).not.toHaveBeenCalled();

    vi.advanceTimersByTime(DEFAULT_PROCESS_SAVE_DEBOUNCE_MS - 1);
    expect(h.storage.setItem).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(h.storage.setItem).toHaveBeenCalledTimes(1);
    expect(h.storage.setItem).toHaveBeenCalledWith(PROCESS_STORE_KEY, expect.any(String));

    // A write scheduled right before dispose must not fire after dispose.
    h.controller.handleGatewayEvent("agent", {
      stream: "thinking",
      data: { delta: " world" },
    });
    h.controller.dispose();
    vi.advanceTimersByTime(DEFAULT_PROCESS_SAVE_DEBOUNCE_MS * 2);
    expect(h.storage.setItem).toHaveBeenCalledTimes(1);
  });

  it("prunes oldest entries beyond maxCards from store and keep on save", () => {
    const h = makeHarness({ maxCards: 2, saveDebounceMs: 0 });
    h.controller.hydrateRecord({
      key: "pinkie:process:agent:main:test:old",
      historyThinking: "first",
    });
    h.advance(100);
    h.controller.hydrateRecord({
      key: "pinkie:process:agent:main:test:mid",
      historyThinking: "second",
    });
    h.advance(100);
    h.controller.hydrateRecord({
      key: "pinkie:process:agent:main:test:new",
      historyThinking: "third",
    });

    expect(Object.keys(h.controller.store).toSorted()).toEqual([
      "pinkie:process:agent:main:test:mid",
      "pinkie:process:agent:main:test:new",
    ]);
    expect(h.controller.keep.has("pinkie:process:agent:main:test:old")).toBe(false);
    expect(h.controller.keep.has("pinkie:process:agent:main:test:new")).toBe(true);
  });

  it("reads process tuning live for thought clipping, buffered text and debounced card pruning", () => {
    let cards = 3;
    let chars = 8;
    const num = vi.fn((key: string, fallback: number) =>
      key === "process.maxCards" ? cards : key === "process.maxText" ? chars : fallback,
    );
    vi.stubGlobal("PinkieTuning", { num });
    vi.useFakeTimers();
    try {
      const h = makeHarness({ saveDebounceMs: 50 });
      const c = h.controller;
      const old = c.buildCardKey("old");
      const mid = c.buildCardKey("mid");
      const live = c.buildCardKey("live");
      c.hydrateRecord({ key: old, historyThinking: "ABCDEFGHIJK" });
      expect(c.store[old]?.text).toBe("DEFGHIJK");
      h.advance(100);
      c.hydrateRecord({ key: mid, historyThinking: "01234567" });
      c.handleGatewayEvent("agent", { stream: "lifecycle", data: { phase: "start" } });
      chars = 4;
      c.handleGatewayEvent("agent", { stream: "thinking", data: { delta: "ABCDEFGH" } });
      expect(c.run.buffer).toBe("EFGH");
      h.advance(100);
      c.bindCardKey(live);
      c.handleGatewayEvent("agent", { stream: "thinking", data: { delta: "IJ" } });
      expect(c.store[live]?.text).toBe("GHIJ");
      expect(c.store[live]?.eps?.at(-1)?.text).toBe("GHIJ");
      // The preference is changed after the save was enqueued.
      cards = 2;
      chars = 3;
      vi.advanceTimersByTime(50);
      expect(Object.keys(c.store).toSorted()).toEqual([live, mid]);
      expect(c.keep.has(old)).toBe(false);
      expect(c.store[live]?.text).toBe("HIJ");
      expect(c.store[mid]?.text).toBe("567");
      expect(c.store[live]?.eps?.at(-1)?.text).toBe("HIJ");
      expect(JSON.parse(h.storage.data.get(PROCESS_STORE_KEY) ?? "{}")[live].text).toBe("HIJ");
      chars = 6;
      c.handleGatewayEvent("agent", { stream: "thinking", data: { delta: "KLM" } });
      expect(c.store[live]?.text).toBe("HIJKLM");
      expect(num).toHaveBeenCalledWith("process.maxCards", PROCESS_DEFAULTS.MAX_CARDS);
      expect(num).toHaveBeenCalledWith("process.maxText", PROCESS_DEFAULTS.MAX_TEXT);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("trims oversized thinking text to maxText and shifts typing window bounds", () => {
    const h = makeHarness({ maxText: 10, saveDebounceMs: 0 });
    const key = h.controller.buildCardKey("c1");
    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.controller.bindCardKey(key);
    h.controller.handleGatewayEvent("agent", {
      stream: "thinking",
      data: { delta: "01234567" },
    });
    // Advance halfway through the first type-out so typed > 0 before the trim.
    h.advancePerf(250);
    h.controller.handleGatewayEvent("agent", {
      stream: "thinking",
      data: { delta: "89ABCD" },
    });

    const record = h.controller.store[key];
    expect(record?.text).toBe("456789ABCD");
    expect(record?.eps?.[0]?.text).toBe("456789ABCD");
    const win = h.controller.typing.get(`${key}#0`);
    expect(win?.to).toBe(10);
    expect(win?.from).toBeLessThanOrEqual(4);
  });
});

describe("completion status expiry", () => {
  const complete = (h: Harness, runId = "expiry") => {
    const key = h.controller.buildCardKey(runId);
    h.controller.handleGatewayEvent("agent", { stream: "lifecycle", data: { phase: "start" } });
    h.controller.bindCardKey(key);
    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "end", stopReason: "stop" },
    });
    return key;
  };

  it("notifies the idle rendered view at the legacy 2800ms done deadline without another gateway event", () => {
    vi.useFakeTimers();
    const h = makeHarness();
    const update = vi.fn();
    h.controller.subscribe(update);
    const key = complete(h);
    expect(update.mock.lastCall?.[0].statusState).toBe("done");
    update.mockClear();
    h.advance(2799);
    vi.advanceTimersByTime(2799);
    expect(update).not.toHaveBeenCalled();
    h.advance(1);
    vi.advanceTimersByTime(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.lastCall?.[0].statusState).toBe("");
    expect(h.controller.getSnapshot(key).statusState).toBe("");
    h.advance(2200);
    vi.advanceTimersByTime(2200);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("extends the expiry when chat final refreshes the completion timestamp", () => {
    vi.useFakeTimers();
    const h = makeHarness();
    const update = vi.fn();
    h.controller.subscribe(update);
    complete(h);
    h.advance(2000);
    vi.advanceTimersByTime(2000);
    h.controller.handleGatewayEvent("chat", { sessionKey: "agent:main:test", state: "final" });
    update.mockClear();
    h.advance(800);
    vi.advanceTimersByTime(800);
    expect(update).not.toHaveBeenCalled();
    h.advance(2000);
    vi.advanceTimersByTime(2000);
    expect(update.mock.lastCall?.[0].statusState).toBe("");
  });

  it.each(["session", "new run", "dispose", "unsubscribe", "legacy"])(
    "does not deliver an old expiry wake after %s",
    (replacement) => {
      vi.useFakeTimers();
      let legacy = false;
      const h = makeHarness({ isLegacyProcessCardActive: () => legacy });
      const update = vi.fn();
      const unsubscribe = h.controller.subscribe(update);
      complete(h);
      h.advance(1000);
      vi.advanceTimersByTime(1000);
      if (replacement === "session") {
        h.setSession("agent:main:other");
        h.controller.handleSessionSelected();
      } else if (replacement === "new run") {
        h.controller.handleGatewayEvent("agent", {
          stream: "lifecycle",
          data: { phase: "start" },
        });
        h.controller.bindCardKey(h.controller.buildCardKey("next"));
      } else if (replacement === "dispose") {
        h.controller.dispose();
      } else if (replacement === "unsubscribe") {
        unsubscribe();
      } else {
        legacy = true;
      }
      update.mockClear();
      h.advance(2000);
      vi.advanceTimersByTime(2000);
      expect(update).not.toHaveBeenCalled();
    },
  );
});

describe("gateway event state machine", () => {
  it("binds the gateway turn before pane reconciliation and retains it through done", () => {
    const h = makeHarness({
      resolveCardKey: (id) => (id ? `pinkie:process:agent:main:test:run:${id}` : ""),
    });
    const payload = { sessionKey: "agent:main:test", runId: "fast-turn" };
    const key = "pinkie:process:agent:main:test:run:fast-turn";
    const emit = (stream: string, data: Record<string, unknown>) =>
      h.controller.handleGatewayEvent("agent", { ...payload, stream, data });
    emit("lifecycle", { phase: "start" });
    emit("thinking", { delta: "check the session" });
    expect(h.controller.getSnapshot(key).episodes).toHaveLength(1);
    emit("tool", { phase: "start", name: "read" });
    expect(h.controller.getSnapshot(key).statusState).toBe("working");
    emit("lifecycle", { phase: "end", stopReason: "stop" });
    expect(h.controller.getSnapshot(key).statusState).toBe("done");
  });

  it("drives lifecycle start -> thinking -> tool -> thinking -> assistant -> lifecycle end", () => {
    const h = makeHarness();
    const key = h.controller.buildCardKey("run-1");

    expect(
      h.controller.handleGatewayEvent("agent", {
        sessionKey: "agent:main:test",
        stream: "lifecycle",
        data: { phase: "start" },
      }),
    ).toBe(true);
    expect(h.controller.run.state).toBe("thinking");
    expect(h.controller.run.startedAt).toBe(10_000);

    h.controller.bindCardKey(key);
    h.advance(1_200);
    expect(
      h.controller.handleGatewayEvent("agent", {
        sessionKey: "agent:main:test",
        stream: "thinking",
        data: { delta: "first burst" },
      }),
    ).toBe(true);
    expect(h.controller.run.thinkingSince).toBe(10_000);

    h.advance(800);
    expect(
      h.controller.handleGatewayEvent("session.tool", {
        sessionKey: "agent:main:test",
        stream: "tool",
        data: { phase: "start", name: "read_file" },
      }),
    ).toBe(true);
    expect(h.controller.run.state).toBe("working");
    expect(h.controller.run.thinkingSince).toBe(0);
    expect(h.controller.store[key]?.ms).toBe(2_000);
    expect(h.controller.store[key]?.eps?.[0]?.ms).toBe(2_000);

    h.advance(500);
    expect(
      h.controller.handleGatewayEvent("agent", {
        sessionKey: "agent:main:test",
        stream: "tool",
        data: { phase: "result", toolCallId: "tool-1" },
      }),
    ).toBe(true);
    expect(h.controller.run.state).toBe("thinking");
    expect(h.controller.run.boundaryAt).toBe(12_500);
    expect(h.controller.run.boundaryToolId).toBe("tool-1");

    h.advance(500);
    expect(
      h.controller.handleGatewayEvent("agent", {
        sessionKey: "agent:main:test",
        stream: "thinking",
        data: { delta: "second burst" },
      }),
    ).toBe(true);
    expect(h.controller.store[key]?.eps).toHaveLength(2);
    expect(h.controller.store[key]?.eps?.[1]).toMatchObject({
      text: "second burst",
      afterTool: "tool-1",
      pendingTool: true,
    });

    h.advance(1_000);
    expect(
      h.controller.handleGatewayEvent("agent", {
        sessionKey: "agent:main:test",
        stream: "assistant",
        data: { delta: "Here is the answer." },
      }),
    ).toBe(true);
    expect(h.controller.run.state).toBe("writing");
    expect(h.controller.store[key]?.eps?.[1]?.ms).toBe(1_500);

    h.advance(1_000);
    expect(
      h.controller.handleGatewayEvent("agent", {
        sessionKey: "agent:main:test",
        stream: "lifecycle",
        data: { phase: "end" },
      }),
    ).toBe(true);
    expect(h.controller.run.state).toBe("done");
    expect(h.controller.run.startedAt).toBe(0);
    expect(h.controller.run.doneKey).toBe(key);
    expect(h.controller.run.doneAt).toBe(15_000);
    expect(h.controller.run.doneMs).toBe(5_000);
    expect(h.controller.run.migrate).toEqual({
      from: key,
      session: "agent:main:test",
      until: 35_000,
    });
  });

  it("handles ask_user, approval events, and keeps the run across asking follow-up start", () => {
    const h = makeHarness();
    const key = h.controller.buildCardKey("run-ask");

    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.controller.bindCardKey(key);
    const originalStart = h.controller.run.startedAt;

    h.controller.handleGatewayEvent("agent", {
      stream: "tool",
      data: { phase: "start", name: "ask_user" },
    });
    expect(h.controller.run.state).toBe("asking");

    // Assistant chunks do not clobber asking.
    expect(
      h.controller.handleGatewayEvent("agent", {
        stream: "assistant",
        data: { delta: "ignored while asking" },
      }),
    ).toBe(false);
    expect(h.controller.run.state).toBe("asking");

    // Follow-up lifecycle.start keeps the same run & key and resumes thinking.
    h.advance(2_000);
    expect(
      h.controller.handleGatewayEvent("agent", {
        stream: "lifecycle",
        data: { phase: "start" },
      }),
    ).toBe(true);
    expect(h.controller.run.startedAt).toBe(originalStart);
    expect(h.controller.run.key).toBe(key);
    expect(h.controller.run.state).toBe("thinking");

    // Approval requested / resolved transitions.
    expect(h.controller.handleGatewayEvent("exec.approval.requested", {})).toBe(true);
    expect(h.controller.run.state).toBe("asking");
    expect(h.controller.handleGatewayEvent("exec.approval.resolved", {})).toBe(true);
    expect(h.controller.run.state).toBe("working");

    // Plugin approvals behave identically.
    expect(h.controller.handleGatewayEvent("plugin.approval.requested", {})).toBe(true);
    expect(h.controller.run.state).toBe("asking");
    expect(h.controller.handleGatewayEvent("plugin.approval.resolved", {})).toBe(true);
    expect(h.controller.run.state).toBe("working");

    // Resolving when not asking is a no-op.
    expect(h.controller.handleGatewayEvent("exec.approval.resolved", {})).toBe(false);
  });

  it("finishes oops on lifecycle error, aborted stopReason, and chat aborted/error", () => {
    const h = makeHarness();
    const key = h.controller.buildCardKey("run-err");

    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.controller.bindCardKey(key);
    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "end", aborted: true },
    });
    expect(h.controller.run.state).toBe("oops");
    expect(h.controller.run.oops.has(key)).toBe(true);

    // Chat aborted finishes oops as well.
    h.advance(5_000);
    const key2 = h.controller.buildCardKey("run-chat-abort");
    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.controller.bindCardKey(key2);
    expect(h.controller.handleGatewayEvent("chat", { state: "aborted" })).toBe(true);
    expect(h.controller.run.state).toBe("oops");
    expect(h.controller.run.oops.has(key2)).toBe(true);
  });

  it("stamps doneAt and doneMs on chat final while live or within 15s grace period", () => {
    const h = makeHarness();
    const key = h.controller.buildCardKey("run-final");

    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.controller.bindCardKey(key);
    h.advance(3_000);
    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "end" },
    });
    expect(h.controller.run.doneMs).toBe(3_000);

    // Within 15s grace period, chat final updates doneAt & preserves higher doneMs.
    h.advance(2_000);
    expect(h.controller.handleGatewayEvent("chat", { state: "final" })).toBe(true);
    expect(h.controller.run.doneAt).toBe(15_000);
    expect(h.controller.run.doneMs).toBe(3_000);

    // Beyond 15s grace period after doneAt, chat final is ignored.
    h.advance(16_000);
    expect(h.controller.handleGatewayEvent("chat", { state: "final" })).toBe(false);
  });

  it("adopts a mid-run thinking/tool/assistant event only after the quiet period", () => {
    const h = makeHarness();

    // First run finishes at 10_000.
    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "end" },
    });
    expect(h.controller.run.startedAt).toBe(0);

    // 1s later (< 3s quiet period): tail event must NOT adopt a new run.
    h.advance(1_000);
    h.controller.handleGatewayEvent("agent", {
      stream: "assistant",
      data: { delta: "tail" },
    });
    expect(h.controller.run.startedAt).toBe(0);

    // 4s later (> 3s quiet period): mid-run thinking adopts a new run.
    h.advance(4_000);
    h.controller.handleGatewayEvent("agent", {
      stream: "thinking",
      data: { delta: "mid-run thought" },
    });
    expect(h.controller.run.startedAt).toBe(15_000);
    expect(h.controller.run.buffer).toBe("mid-run thought");
  });

  it("ignores events from other sessions, invalid payloads, or idle lifecycle.end", () => {
    const h = makeHarness();

    expect(h.controller.handleGatewayEvent("agent", null)).toBe(false);
    expect(h.controller.handleGatewayEvent("agent", undefined)).toBe(false);
    expect(
      h.controller.handleGatewayEvent("agent", {
        sessionKey: "agent:other:session",
        stream: "lifecycle",
        data: { phase: "start" },
      }),
    ).toBe(false);
    expect(
      h.controller.handleGatewayEvent("agent", {
        stream: "lifecycle",
        data: { phase: "end" },
      }),
    ).toBe(false);
    expect(h.controller.run.startedAt).toBe(0);
  });
});

describe("buffering, bindCardKey, live swap and post-run migration", () => {
  it("replays legacy main alias through the same durable card and rejects other sessions", () => {
    const h = makeHarness();
    h.setSession("agent:main:main");
    const optimistic = h.controller.buildCardKey("optimistic");
    const durable = h.controller.buildCardKey("engine-run");
    const emit = (stream: string, data: Record<string, unknown>, sessionKey = "main") =>
      h.controller.handleGatewayEvent("agent", { sessionKey, stream, data, runId: "engine-run" });
    expect(emit("lifecycle", { phase: "start" })).toBe(true);
    h.controller.bindCardKey(optimistic);
    h.advance(600);
    emit("thinking", { delta: "Synthetic thought" });
    emit("thinking", { delta: "foreign" }, "agent:project:other");
    h.controller.bindCardKey(durable);
    expect(h.controller.store[durable]?.text).toBe("Synthetic thought");
    expect(h.controller.store[durable]?.turn).toEqual({
      session: "agent:main:main",
      id: "engine-run",
    });
    emit("lifecycle", { phase: "end" });
    expect(h.controller.run.doneKey).toBe(durable);
    expect(h.controller.run.state).toBe("done");
    h.setSession("agent:project:other");
    h.controller.handleSessionSelected("agent:project:other");
    expect(emit("thinking", { delta: "foreign alias" })).toBe(false);
  });

  it("buffers thinking before card key resolution and flushes on bindCardKey", () => {
    const h = makeHarness();
    const key = h.controller.buildCardKey("late-bind");

    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.advance(500);
    h.controller.handleGatewayEvent("agent", {
      stream: "thinking",
      data: { delta: "buffered " },
    });
    h.controller.handleGatewayEvent("agent", {
      stream: "thinking",
      data: { delta: "thought" },
    });
    expect(h.controller.run.buffer).toBe("buffered thought");
    expect(h.controller.store[key]).toBeUndefined();

    h.controller.bindCardKey(key);
    expect(h.controller.run.buffer).toBe("");
    expect(h.controller.run.key).toBe(key);
    expect(h.controller.store[key]?.text).toBe("buffered thought");
    expect(h.controller.store[key]?.turn).toEqual({
      session: "agent:main:test",
      id: "late-bind",
    });
  });

  it("flushes buffered thinking cleanly when bindCardKey arrives after lifecycle.end", () => {
    const h = makeHarness();
    const key = h.controller.buildCardKey("post-end-bind");

    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.advance(500);
    h.controller.handleGatewayEvent("agent", {
      stream: "thinking",
      data: { delta: "quick thought" },
    });
    h.advance(500);
    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "end" },
    });
    expect(h.controller.run.startedAt).toBe(0);
    expect(h.controller.run.buffer).toBe("quick thought");

    h.controller.bindCardKey(key);
    expect(h.controller.run.buffer).toBe("");
    expect(h.controller.run.thinkingSince).toBe(0);
    expect(h.controller.run.doneKey).toBe(key);
    expect(h.controller.store[key]?.text).toBe("quick thought");
    expect(h.controller.keep.has(key)).toBe(true);
  });

  it("carries record and typing window across live optimistic -> durable swap", () => {
    const h = makeHarness();
    const optimisticKey = h.controller.buildCardKey("opt-1");
    const durableKey = h.controller.buildCardKey("run:durable-1");

    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.controller.bindCardKey(optimisticKey);
    h.controller.handleGatewayEvent("agent", {
      stream: "thinking",
      data: { delta: "thinking before swap" },
    });
    expect(h.controller.typing.has(`${optimisticKey}#0`)).toBe(true);

    h.controller.bindCardKey(durableKey);
    expect(h.controller.run.key).toBe(durableKey);
    expect(h.controller.store[durableKey]?.text).toBe("thinking before swap");
    expect(h.controller.keep.has(durableKey)).toBe(true);
    expect(h.controller.typing.has(`${optimisticKey}#0`)).toBe(false);
    expect(h.controller.typing.has(`${durableKey}#0`)).toBe(true);
  });

  it("migrates record, typing, doneKey and oops across post-run history reconciliation", () => {
    const h = makeHarness();
    const oldKey = h.controller.buildCardKey("opt-post");
    const newKey = h.controller.buildCardKey("hist-post");

    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.controller.bindCardKey(oldKey);
    h.controller.handleGatewayEvent("agent", {
      stream: "thinking",
      data: { delta: "deep reasoning about the problem" },
    });
    // End immediately while typing is still in progress so typing window remains active.
    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "error" },
    });
    expect(h.controller.run.migrate?.from).toBe(oldKey);
    expect(h.controller.run.doneKey).toBe(oldKey);
    expect(h.controller.run.oops.has(oldKey)).toBe(true);

    h.advance(2_000);
    h.controller.bindCardKey(newKey, { historyThinking: "deep reasoning" });

    expect(h.controller.store[newKey]?.text).toBe("deep reasoning about the problem");
    expect(h.controller.run.doneKey).toBe(newKey);
    expect(h.controller.run.oops.has(newKey)).toBe(true);
    expect(h.controller.run.migrate).toBeNull();
    expect(h.controller.keep.has(newKey)).toBe(true);
  });

  it("does not migrate after the 20s migration window expires or on history mismatch", () => {
    const h = makeHarness();
    const oldKey = h.controller.buildCardKey("opt-exp");
    const newKey = h.controller.buildCardKey("hist-exp");

    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.controller.bindCardKey(oldKey);
    h.controller.handleGatewayEvent("agent", {
      stream: "thinking",
      data: { delta: "alpha" },
    });
    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "end" },
    });

    // History mismatch cancels migration.
    h.controller.bindCardKey(newKey, { historyThinking: "completely different" });
    expect(h.controller.store[newKey]).toBeUndefined();
    expect(h.controller.run.migrate).toBeNull();

    // Expired window also cancels migration.
    const oldKey2 = h.controller.buildCardKey("opt-exp-2");
    const newKey2 = h.controller.buildCardKey("hist-exp-2");
    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.controller.bindCardKey(oldKey2);
    h.controller.handleGatewayEvent("agent", {
      stream: "thinking",
      data: { delta: "beta" },
    });
    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "end" },
    });
    h.advance(25_000);
    h.controller.bindCardKey(newKey2);
    expect(h.controller.store[newKey2]).toBeUndefined();
    expect(h.controller.run.migrate).toBeNull();
  });
});

describe("typewriter snapshots and duration formatting", () => {
  it("progresses through typing -> reading hold -> settled and formats durationText", () => {
    const h = makeHarness();
    const key = h.controller.buildCardKey("type-1");

    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.controller.bindCardKey(key);
    h.controller.handleGatewayEvent("agent", {
      stream: "thinking",
      data: { delta: "Hello world!" },
    });

    // At t=0 of a 500ms minimum type-out window: still typing.
    expect(h.controller.hasActiveTyping(1_000)).toBe(true);
    const mid = h.controller.getSnapshot(key, { perfNowMs: 1_250 });
    expect(mid.episodes).toHaveLength(1);
    expect(mid.typingViews).toHaveLength(1);
    expect(mid.typingViews[0].isTyping).toBe(true);
    expect(mid.typingViews[0].typed).toBe(6);
    expect(mid.typingViews[0].visibleText).toBe("Hello ");
    expect(mid.typingViews[0].live).toBe(true);

    // Stop thinking at +5000ms (resets doneAt so reading hold begins after stop).
    h.advance(5_000);
    h.controller.handleGatewayEvent("agent", {
      stream: "assistant",
      data: { delta: "ans" },
    });

    // Sample once draw is complete -> enters holding and records doneAt.
    const holdingSnap = h.controller.getSnapshot(key, { perfNowMs: 6_000 });
    expect(holdingSnap.typingViews[0].isTyping).toBe(false);
    expect(holdingSnap.typingViews[0].holding).toBe(true);
    expect(holdingSnap.typingViews[0].live).toBe(true);
    expect(holdingSnap.typingViews[0].finishedAt).toBe(6_000);
    expect(holdingSnap.durationText).toBe("5 秒");

    // After TYPE_HOLD (1800ms) expires -> drops typing window and settles.
    const settledSnap = h.controller.getSnapshot(key, {
      perfNowMs: 6_000 + PROCESS_DEFAULTS.TYPE_HOLD + 50,
    });
    expect(settledSnap.typingViews[0].holding).toBe(false);
    expect(settledSnap.typingViews[0].live).toBe(false);
    expect(settledSnap.typingViews[0].dropTyping).toBe(true);
    expect(h.controller.typing.has(`${key}#0`)).toBe(false);
  });

  it("jumps straight to full text under reduced motion and settles typing on finish", () => {
    const h = makeHarness();
    h.setReducedMotion(true);
    const key = h.controller.buildCardKey("reduced-1");

    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.controller.bindCardKey(key);
    h.controller.handleGatewayEvent("agent", {
      stream: "thinking",
      data: { delta: "Instant text" },
    });

    expect(h.controller.hasActiveTyping(1_000)).toBe(false);
    const snap = h.controller.getSnapshot(key, { perfNowMs: 1_000 });
    expect(snap.typingViews[0].typed).toBe("Instant text".length);
    expect(snap.typingViews[0].isTyping).toBe(false);

    // Finish clears already-drawn typing windows via settledTypingKeys.
    h.advance(65_000);
    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "end" },
    });
    expect(h.controller.typing.size).toBe(0);
    expect(h.controller.getSnapshot(key).durationText).toBe("1 分 5 秒");
  });
});

describe("hydrateRecord", () => {
  it("hydrates from legacyKey, historySegments, flat historyThinking, and resolves/reconciles anchors", () => {
    const seeded: ProcessStore = {
      "pinkie:process:legacy-1": {
        text: "from legacy key",
        ms: 1500,
        count: 1,
        at: 1000,
      },
    };
    const h = makeHarness({}, { [PROCESS_STORE_KEY]: JSON.stringify(seeded) });

    // 1. Legacy key lookup copies record into current key.
    const hydratedLegacy = h.controller.hydrateRecord({
      key: "pinkie:process:agent:main:test:legacy-1",
      legacyKey: "pinkie:process:legacy-1",
    });
    expect(hydratedLegacy?.text).toBe("from legacy key");
    expect(h.controller.keep.has("pinkie:process:agent:main:test:legacy-1")).toBe(true);

    // 2. Segmented history hydration.
    const segKey = h.controller.buildCardKey("hist-seg");
    const hydratedSeg = h.controller.hydrateRecord({
      key: segKey,
      historySegments: [
        { text: "step one", anchor: 0 },
        { text: "step two", anchor: 2 },
      ],
    });
    expect(hydratedSeg?.text).toBe("step one\n\nstep two");
    expect(hydratedSeg?.fromHistory).toBe(true);
    expect(hydratedSeg?.eps).toEqual([
      { text: "step one", ms: 0, anchor: 0 },
      { text: "step two", ms: 0, anchor: 2 },
    ]);

    // 3. Flat history fallback when segmented: false.
    const flatKey = h.controller.buildCardKey("hist-flat");
    const hydratedFlat = h.controller.hydrateRecord({
      key: flatKey,
      segmented: false,
      historySegments: [{ text: "ignored segment", anchor: 0 }],
      historyThinking: "flat history text",
    });
    expect(hydratedFlat?.text).toBe("flat history text");
    expect(hydratedFlat?.eps).toBeUndefined();

    // 4. Resolve pending tool anchors and reconcile history anchors when not live.
    const toolKey = h.controller.buildCardKey("tool-anchor");
    h.controller.store[toolKey] = {
      text: "burst a\n\nburst b",
      ms: 900,
      count: 2,
      at: 2000,
      eps: [
        { text: "burst a", ms: 400, anchor: 0 },
        { text: "burst b", ms: 500, anchor: 0, afterTool: "call-9", pendingTool: true },
      ],
    };
    const resolved = h.controller.hydrateRecord({
      key: toolKey,
      toolAnchors: { "call-9": 3 },
      historySegments: [
        { text: "burst a", anchor: 0 },
        { text: "burst b", anchor: 4 },
      ],
    });
    expect(resolved?.eps?.[1]).toMatchObject({
      anchor: 4,
      pendingTool: false,
    });
  });

  it("adopts priorKey into run-keyed record", () => {
    const h = makeHarness();
    const priorKey = h.controller.buildCardKey("pos-0");
    const runKey = h.controller.buildCardKey("run:r-99");
    h.controller.store[priorKey] = {
      text: "prior thought",
      ms: 800,
      count: 1,
      at: 3000,
    };
    h.controller.keep.add(priorKey);

    const adopted = h.controller.hydrateRecord({
      key: runKey,
      priorKey,
      runId: "r-99",
    });
    expect(adopted?.text).toBe("prior thought");
    expect(adopted?.run).toBe("r-99");
    expect(h.controller.store[priorKey]).toBeUndefined();
    expect(h.controller.keep.has(priorKey)).toBe(false);
    expect(h.controller.keep.has(runKey)).toBe(true);
  });
});

describe("session switches, subscribers, and window listeners", () => {
  it("clears typing and resets live run on handleSessionSelected and pinkie:session-selected", () => {
    const h = makeHarness();
    const key = h.controller.buildCardKey("s1-run");

    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.controller.bindCardKey(key);
    h.controller.handleGatewayEvent("agent", {
      stream: "thinking",
      data: { delta: "thinking in s1" },
    });
    expect(h.controller.typing.size).toBe(1);
    expect(h.controller.run.startedAt).toBeGreaterThan(0);

    h.setSession("agent:main:s2");
    h.fireSessionSelectedWindowEvent("agent:main:s2");
    expect(h.controller.typing.size).toBe(0);
    expect(h.controller.run.session).toBe("agent:main:s2");
    expect(h.controller.run.key).toBe("");
    expect(h.controller.run.startedAt).toBe(0);
    expect(h.controller.run.thinkingSince).toBe(0);
    expect(h.controller.run.state).toBe("");
    expect(h.controller.run.buffer).toBe("");
    expect(h.controller.run.migrate).toBeNull();
  });

  it("ingests window pinkie:gateway-event when enabled and notifies subscribers cleanly", () => {
    const h = makeHarness();
    const states: string[] = [];
    const badListener = vi.fn(() => {
      throw new Error("subscriber failure");
    });
    const unsubBad = h.controller.subscribe(badListener);
    const unsubGood = h.controller.subscribe((snap) => {
      states.push(snap.run.state);
    });

    h.fireGatewayWindowEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.fireGatewayWindowEvent("agent", {
      stream: "assistant",
      data: { delta: "hi" },
    });

    expect(badListener).toHaveBeenCalledTimes(2);
    expect(states).toEqual(["thinking", "writing"]);

    unsubBad();
    unsubGood();
    h.controller.schedule();
    expect(states).toEqual(["thinking", "writing"]);
  });

  it("ignores window events after dispose and performs zero DOM mutations", () => {
    const h = makeHarness();
    h.controller.dispose();

    h.fireGatewayWindowEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    expect(h.controller.run.startedAt).toBe(0);
    expect(document.body.childNodes.length).toBe(0);
  });
});

describe("C7 coexistence and ref-counted compat bridge", () => {
  it("native takeover installs window.Pinkie.processCard, __laolaoProcessCard and __pinkieProcessKeep", () => {
    const h = makeHarness();
    const g = testGlobal();

    expect(h.controller.isLegacyActive()).toBe(false);
    expect(g.Pinkie?.processCard).toBeDefined();
    const legacy = g["__laolaoProcessCard"] as {
      store: ProcessStore;
      keep: Set<string>;
      run: ProcessCardController["run"];
      schedule: () => void;
    };
    expect(legacy).toBeDefined();
    expect(legacy.store).toBe(h.controller.store);
    expect(legacy.keep).toBe(h.controller.keep);
    expect(legacy.run).toBe(h.controller.run);
    expect(typeof legacy.schedule).toBe("function");
    expect(g["__pinkieProcessKeep"]).toBeInstanceOf(Set);

    // window.Pinkie.processCard delegates to the active controller.
    const bridge = g.Pinkie?.processCard as {
      handleGatewayEvent: ProcessCardController["handleGatewayEvent"];
      bindCardKey: ProcessCardController["bindCardKey"];
      getSnapshot: ProcessCardController["getSnapshot"];
      isLegacyActive: () => boolean;
    };
    expect(bridge.isLegacyActive()).toBe(false);
    expect(
      bridge.handleGatewayEvent("agent", {
        stream: "lifecycle",
        data: { phase: "start" },
      }),
    ).toBe(true);
    const key = h.controller.buildCardKey("via-bridge");
    bridge.bindCardKey(key);
    expect(
      bridge.handleGatewayEvent("agent", {
        stream: "thinking",
        data: { delta: "bridge thought" },
      }),
    ).toBe(true);
    expect(bridge.getSnapshot(key).record?.text).toBe("bridge thought");
  });

  it("preserves existing keys on window.Pinkie and never overwrites existing Pinkie.processCard", () => {
    const existingPinkie: Record<string, unknown> = {
      runState: { marker: "keep-me" },
      processCard: { marker: "prior-process-card" },
    };
    testGlobal().Pinkie = existingPinkie;

    const h = makeHarness();
    expect(testGlobal().Pinkie).toBe(existingPinkie);
    expect(existingPinkie.runState).toEqual({ marker: "keep-me" });
    expect(existingPinkie.processCard).toEqual({ marker: "prior-process-card" });

    h.controller.dispose();
    // Must not delete keys it did not install.
    expect(testGlobal().Pinkie).toBe(existingPinkie);
    expect(existingPinkie.processCard).toEqual({ marker: "prior-process-card" });
  });

  it("coexistence before start(): leaves foreign __laolaoProcessCard untouched and suppresses passive events & storage", () => {
    const foreignCard = { store: {}, keep: new Set<string>(), run: {}, schedule: vi.fn() };
    const foreignKeep = new Set<string>(["legacy-card"]);
    testGlobal()["__laolaoProcessCard"] = foreignCard;
    testGlobal()["__pinkieProcessKeep"] = foreignKeep;

    const h = makeHarness();
    const g = testGlobal();

    // Non-destructive Pinkie.processCard is still installed; foreign globals untouched.
    expect(g.Pinkie?.processCard).toBeDefined();
    expect(g["__laolaoProcessCard"]).toBe(foreignCard);
    expect(g["__pinkieProcessKeep"]).toBe(foreignKeep);
    expect(h.controller.isLegacyActive()).toBe(true);

    // Passive handleGatewayEvent & window events are suppressed.
    expect(
      h.controller.handleGatewayEvent("agent", {
        stream: "lifecycle",
        data: { phase: "start" },
      }),
    ).toBe(false);
    h.fireGatewayWindowEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.fireSessionSelectedWindowEvent("agent:main:other");
    expect(h.controller.run.startedAt).toBe(0);
    expect(h.storage.setItem).not.toHaveBeenCalled();

    // forceNative: true processes the event in memory, but storage writes remain suppressed!
    expect(
      h.controller.handleGatewayEvent(
        "agent",
        { stream: "lifecycle", data: { phase: "start" } },
        { forceNative: true },
      ),
    ).toBe(true);
    h.controller.bindCardKey("pinkie:process:agent:main:test:forced");
    expect(
      h.controller.handleGatewayEvent(
        "agent",
        { stream: "thinking", data: { delta: "forced delta" } },
        { forceNative: true },
      ),
    ).toBe(true);
    expect(h.controller.store["pinkie:process:agent:main:test:forced"]?.text).toBe("forced delta");
    expect(h.storage.setItem).not.toHaveBeenCalled();

    // Dispose cleans up ONLY what we installed (window.Pinkie.processCard / Pinkie).
    h.controller.dispose();
    expect(g.Pinkie).toBeUndefined();
    expect(g["__laolaoProcessCard"]).toBe(foreignCard);
    expect(g["__pinkieProcessKeep"]).toBe(foreignKeep);
  });

  it("coexistence after start(): suppresses passive events, pending saves, and preserves late-arriving foreign global on dispose", () => {
    vi.useFakeTimers();
    const h = makeHarness({ saveDebounceMs: 400 });
    const g = testGlobal();
    expect(h.controller.isLegacyActive()).toBe(false);

    // Schedule a debounced save while native.
    h.controller.handleGatewayEvent("agent", {
      stream: "lifecycle",
      data: { phase: "start" },
    });
    h.controller.bindCardKey("pinkie:process:agent:main:test:late-legacy");
    h.controller.handleGatewayEvent("agent", {
      stream: "thinking",
      data: { delta: "before legacy" },
    });

    // Legacy script loads AFTER start() and installs foreign __laolaoProcessCard.
    const lateForeign = { store: {}, keep: new Set<string>(), run: {}, schedule: vi.fn() };
    g["__laolaoProcessCard"] = lateForeign;
    expect(h.controller.isLegacyActive()).toBe(true);

    // Pending save timer fires -> suppressed!
    vi.advanceTimersByTime(500);
    expect(h.storage.setItem).not.toHaveBeenCalled();

    // Subsequent passive gateway and window events are suppressed.
    expect(
      h.controller.handleGatewayEvent("agent", {
        stream: "thinking",
        data: { delta: " should be ignored" },
      }),
    ).toBe(false);
    h.fireGatewayWindowEvent("agent", {
      stream: "assistant",
      data: { delta: "ignored" },
    });
    expect(h.controller.store["pinkie:process:agent:main:test:late-legacy"]?.text).toBe(
      "before legacy",
    );

    // Dispose must NOT delete the late foreign __laolaoProcessCard.
    h.controller.dispose();
    expect(g["__laolaoProcessCard"]).toBe(lateForeign);
    expect(g.Pinkie).toBeUndefined();
  });

  it("ref-counts the bridge across multiple panes and tears down only when the last pane disposes", () => {
    const first = makeHarness();
    const second = makeHarness();
    first.setActive(true);
    second.setActive(false);

    const g = testGlobal();
    expect(g.Pinkie?.processCard).toBeDefined();
    expect(g["__laolaoProcessCard"]).toBeDefined();
    expect(g["__pinkieProcessKeep"]).toBeInstanceOf(Set);

    // Dispose first pane: bridge stays alive and delegates to second pane.
    second.setActive(true);
    first.controller.dispose();
    expect(g.Pinkie?.processCard).toBeDefined();
    expect((g["__laolaoProcessCard"] as { store: ProcessStore }).store).toBe(
      second.controller.store,
    );
    expect(g["__pinkieProcessKeep"]).toBeInstanceOf(Set);

    // Dispose second (last) pane: everything this module installed is removed.
    second.controller.dispose();
    expect(g.Pinkie).toBeUndefined();
    expect(g["__laolaoProcessCard"]).toBeUndefined();
    expect(g["__pinkieProcessKeep"]).toBeUndefined();
  });

  it("startProcessCardController returns a callable handle that disposes cleanly", () => {
    const handle = startProcessCardController({
      getSessionKey: () => "agent:main:handle",
      storage: null,
    });
    expect(testGlobal().Pinkie?.processCard).toBeDefined();
    expect(
      handle.handleGatewayEvent("agent", { stream: "lifecycle", data: { phase: "start" } }),
    ).toBe(true);

    handle();
    expect(testGlobal().Pinkie).toBeUndefined();
    expect(testGlobal()["__laolaoProcessCard"]).toBeUndefined();
    expect(
      handle.handleGatewayEvent("agent", { stream: "assistant", data: { delta: "after dispose" } }),
    ).toBe(false);
  });
});

describe("fenced durable process receipt binding", () => {
  const sessionKey = "agent:main:test";
  const receipt = (runId = "stable", messageId = "m11", session = sessionKey) => ({
    sessionKey: session,
    runId,
    messageId,
    cardKey: `pinkie:process:${session}:${messageId}`,
  });
  const emit = (h: Harness, runId: string, stream: string, data: Record<string, unknown>) =>
    h.controller.handleGatewayEvent("agent", { sessionKey, runId, stream, data });
  function harness() {
    return makeHarness({
      resolveCardKey: (id) => (id ? `pinkie:process:${sessionKey}:run:${id}` : ""),
    });
  }
  it("binds the durable user event that precedes lifecycle.start, even without thinking text", () => {
    const h = harness(),
      durable = receipt();
    expect(h.controller.observeAcceptedUserReceipt(durable)).toBe(true);
    emit(h, "stable", "lifecycle", { phase: "start" });
    expect(h.controller.getSnapshot(durable.cardKey).statusState).toBe("thinking");
    h.advance(1000);
    emit(h, "stable", "lifecycle", { phase: "end" });
    expect(h.controller.getSnapshot(durable.cardKey).statusPhrase).toBe("完成啦！");
    expect(h.controller.getSnapshot(h.controller.buildCardKey("run:stable")).statusState).toBe("");
    h.advance(2799);
    expect(h.controller.getSnapshot(durable.cardKey).statusState).toBe("done");
    h.advance(1);
    expect(h.controller.getSnapshot(durable.cardKey).statusState).toBe("");
  });
  it("migrates the active run's record and typing and binds a late done with no text", () => {
    const h = harness(),
      durable = receipt();
    emit(h, "stable", "lifecycle", { phase: "start" });
    emit(h, "stable", "thinking", { delta: "current thought" });
    const oldKey = h.controller.buildCardKey("run:stable");
    expect(h.controller.typing.has(`${oldKey}#0`)).toBe(true);
    expect(h.controller.observeAcceptedUserReceipt(durable)).toBe(true);
    expect(h.controller.run.key).toBe(durable.cardKey);
    expect(h.controller.store[durable.cardKey]?.text).toBe("current thought");
    expect(h.controller.typing.has(`${durable.cardKey}#0`)).toBe(true);
    expect(h.controller.typing.has(`${oldKey}#0`)).toBe(false);
    emit(h, "stable", "lifecycle", { phase: "end" });
    expect(h.controller.getSnapshot(durable.cardKey).statusState).toBe("done");
    const second = harness(),
      late = receipt("late", "m12");
    emit(second, "late", "lifecycle", { phase: "start" });
    second.advance(1000);
    emit(second, "late", "lifecycle", { phase: "end" });
    second.advance(200);
    expect(second.controller.observeAcceptedUserReceipt(late)).toBe(true);
    expect(second.controller.getSnapshot(late.cardKey).statusState).toBe("done");
    expect(
      second.controller.getSnapshot(second.controller.buildCardKey("run:late")).statusState,
    ).toBe("");
  });
  it("does not borrow another run/session or overwrite one run with a second durable user receipt", () => {
    const h = harness(),
      durable = receipt();
    emit(h, "stable", "lifecycle", { phase: "start" });
    expect(h.controller.observeAcceptedUserReceipt(receipt("other"))).toBe(false);
    expect(
      h.controller.observeAcceptedUserReceipt(receipt("stable", "m11", "agent:main:other")),
    ).toBe(false);
    expect(h.controller.observeAcceptedUserReceipt(durable)).toBe(true);
    expect(h.controller.observeAcceptedUserReceipt(receipt("stable", "m12"))).toBe(false);
    expect(h.controller.run.key).toBe(durable.cardKey);
    emit(h, "stable", "lifecycle", { phase: "end" });
    h.setSession("agent:main:next");
    h.controller.handleSessionSelected("agent:main:next");
    expect(h.controller.observeAcceptedUserReceipt(durable)).toBe(false);
  });
});
