/* @vitest-environment jsdom */
// K6: native wiring of `laolao-checkpoint.js` (「回到这一轮之前」).
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHECKPOINT_BUSY, checkpointTargets } from "./checkpoint-helpers.ts";
import {
  createNativeCheckpoint,
  isLegacyCheckpointInstalled,
  notifyCheckpoint,
  type NativeCheckpointOptions,
} from "./checkpoint-native.ts";

const entry = (role: string, id: string) => ({ role, __openclaw: { id } });

const HISTORY = [
  entry("user", "u1"),
  entry("assistant", "a1"),
  entry("assistant", "a2"),
  entry("user", "u2"),
  entry("assistant", "b1"),
  entry("tool", "b2"),
];

const TURNS = [
  { turn: 1, assistantEntryIds: ["a1", "a2"] },
  { turn: 2, assistantEntryIds: ["b1", "b2"] },
];

const PLAN = {
  ok: true,
  turn: 2,
  restore: [{ path: "src/a.ts", action: "modify" }],
  conflicts: [{ path: "src/b.ts", action: "delete" }],
  unrecoverable: [],
  text: "上一轮的提问",
};

const flush = async () => {
  for (let index = 0; index < 6; index += 1) {
    await Promise.resolve();
  }
};

function setup(
  overrides: Partial<NativeCheckpointOptions> = {},
  replies: Record<string, unknown> = {},
) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const notify = vi.fn();
  const reload = vi.fn(async () => {});
  const fillDraft = vi.fn();
  const changed = vi.fn();
  let running = false;
  let key = "agent:main:main";
  const host = createNativeCheckpoint({
    request: async (method, params) => {
      calls.push({ method, params });
      if (method in replies) {
        const reply = replies[method];
        if (reply instanceof Error) {
          throw reply;
        }
        return reply;
      }
      if (method === "pinkie.checkpoint.list") {
        return { ok: true, turns: TURNS, running: false };
      }
      if (method === "pinkie.checkpoint.preview") {
        return PLAN;
      }
      return { ok: true, turn: 2, restored: 3 };
    },
    sessionKey: () => key,
    history: () => HISTORY,
    running: () => running,
    reload,
    fillDraft,
    changed,
    notify,
    scope: {},
    ...overrides,
  });
  return {
    host,
    calls,
    notify,
    reload,
    fillDraft,
    changed,
    setRunning: (value: boolean) => {
      running = value;
    },
    setKey: (value: string) => {
      key = value;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  document.querySelector(".pinkie-ckpt-toast")?.remove();
});

describe("checkpointTargets", () => {
  it("keeps the last assistant entry of every turn and skips tool rows", () => {
    const targets = checkpointTargets(TURNS, HISTORY);
    expect([...targets]).toEqual([
      ["a2", 1],
      ["b1", 2],
    ]);
  });

  it("ignores malformed turns, unknown ids and non-array input", () => {
    expect(checkpointTargets(null, HISTORY).size).toBe(0);
    expect(checkpointTargets(TURNS, undefined).size).toBe(0);
    expect(
      checkpointTargets([{ turn: "1", assistantEntryIds: ["a1"] }, { turn: 3 }, null], HISTORY)
        .size,
    ).toBe(0);
    expect(checkpointTargets([{ turn: 4, assistantEntryIds: ["zz"] }], HISTORY).size).toBe(0);
  });
});

describe("legacy stand-down and toast route", () => {
  it("detects the legacy injection by Pinkie.checkpoint.refresh only", () => {
    expect(isLegacyCheckpointInstalled({})).toBe(false);
    expect(isLegacyCheckpointInstalled({ Pinkie: { enginesSync: { checkpoint: {} } } })).toBe(
      false,
    );
    expect(isLegacyCheckpointInstalled({ Pinkie: { checkpoint: { refresh() {} } } })).toBe(true);
  });

  it("uses __laolaoToast when present, else a .pinkie-ckpt-toast status node for 2.6s", () => {
    const toast = vi.fn();
    notifyCheckpoint("好了", { __laolaoToast: toast, document });
    expect(toast).toHaveBeenCalledWith("好了");
    expect(document.querySelector(".pinkie-ckpt-toast")).toBeNull();

    vi.useFakeTimers();
    notifyCheckpoint("已回到第 2 轮之前", { document });
    const node = document.querySelector<HTMLElement>(".pinkie-ckpt-toast");
    expect(node?.getAttribute("role")).toBe("status");
    expect(node?.textContent).toBe("已回到第 2 轮之前");
    expect(node?.dataset.show).toBe("1");
    vi.advanceTimersByTime(2600);
    expect(node?.dataset.show).toBeUndefined();
  });

  it("returns no view and sends nothing for legacy pages and read-only sessions", async () => {
    const legacy = setup({ scope: { Pinkie: { checkpoint: { refresh() {} } } } });
    legacy.host.sync();
    await flush();
    expect(legacy.host.view()).toBeNull();
    expect(legacy.calls).toEqual([]);

    const sub = setup();
    sub.setKey("agent:main:subagent:x");
    sub.host.sync();
    await flush();
    expect(sub.host.view()).toBeNull();
    expect(sub.calls).toEqual([]);
  });
});

describe("createNativeCheckpoint", () => {
  it("loads the turn list once per session / history length / run state", async () => {
    const t = setup();
    t.host.sync();
    t.host.sync();
    await flush();
    expect(t.calls.map((call) => call.method)).toEqual(["pinkie.checkpoint.list"]);
    expect(t.calls[0]?.params).toEqual({ sessionKey: "agent:main:main" });
    const view = t.host.view();
    expect([...(view?.targets ?? [])]).toEqual([
      ["a2", 1],
      ["b1", 2],
    ]);
    expect(view?.busy).toBe(false);
    expect(t.host.version()).toBeGreaterThan(0);

    t.setRunning(true);
    expect(t.host.view()?.busy).toBe(true);
    t.host.sync();
    await flush();
    expect(t.calls).toHaveLength(2);
  });

  it("opens the confirm box, restores with the picked files, reloads, refills and toasts", async () => {
    const t = setup();
    t.host.sync();
    await flush();
    t.host.view()?.open("b1");
    await flush();
    expect(t.calls[1]).toEqual({
      method: "pinkie.checkpoint.preview",
      params: { sessionKey: "agent:main:main", assistantEntryId: "b1" },
    });
    const dialog = t.host.dialog();
    expect(dialog?.plan.turn).toBe(2);
    expect(dialog?.plan.conflicts).toEqual([{ path: "src/b.ts", action: "delete" }]);
    expect(t.notify).not.toHaveBeenCalled();

    dialog?.confirm(["src/b.ts"]);
    await flush();
    expect(t.calls[2]).toEqual({
      method: "pinkie.checkpoint.restore",
      params: { sessionKey: "agent:main:main", assistantEntryId: "b1", overwrite: ["src/b.ts"] },
    });
    expect(t.reload).toHaveBeenCalledExactlyOnceWith(200);
    expect(t.fillDraft).toHaveBeenCalledWith("上一轮的提问", expect.any(Function));
    expect(t.notify).toHaveBeenCalledTimes(1);
    expect(t.notify).toHaveBeenCalledWith("已回到第 2 轮之前，还原了 3 个文件");
    expect(t.host.dialog()).toBeNull();
    expect(t.calls[3]?.method).toBe("pinkie.checkpoint.list");
  });

  describe("a click while the turn list is still loading", () => {
    function pendingList() {
      let history: readonly unknown[] = HISTORY;
      const lists: Array<(value: unknown) => void> = [];
      const methods: string[] = [];
      const t = setup({
        history: () => history,
        request: async (method) => {
          methods.push(method);
          if (method === "pinkie.checkpoint.list") {
            return new Promise((resolve) => {
              lists.push(resolve);
            });
          }
          if (method === "pinkie.checkpoint.preview") {
            return PLAN;
          }
          return { ok: true, turn: 2, restored: 3 };
        },
      });
      const settleList = async () => {
        lists.shift()?.({ ok: true, turns: TURNS, running: false });
        // list -> load -> finally -> wait -> preview is longer than flush(): drain it all.
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0);
        });
      };
      const grow = () => {
        history = [...history, entry("user", `u${history.length}`)];
      };
      return { t, methods, settleList, grow };
    }

    it("still opens the box once the list lands, and later syncs still reload", async () => {
      const { t, methods, settleList, grow } = pendingList();
      t.host.sync();
      t.host.view()?.open("b1");
      t.host.view()?.open("b1");
      await settleList();
      expect(methods.filter((m) => m === "pinkie.checkpoint.preview")).toHaveLength(1);
      expect(t.host.dialog()?.plan.turn).toBe(2);
      expect(t.notify).not.toHaveBeenCalled();

      t.host.dialog()?.cancel();
      grow();
      t.host.sync();
      expect(methods.filter((m) => m === "pinkie.checkpoint.list")).toHaveLength(2);
    });

    it("does not replay the previous restore toast", async () => {
      const { t, settleList, grow } = pendingList();
      t.host.sync();
      await settleList();
      t.host.view()?.open("b1");
      await flush();
      t.host.dialog()?.confirm([]);
      await flush();
      expect(t.notify).toHaveBeenCalledTimes(1);
      await settleList();

      grow();
      t.host.sync();
      t.host.view()?.open("b1");
      await settleList();
      expect(t.notify).toHaveBeenCalledTimes(1);
      expect(t.host.dialog()?.plan.turn).toBe(2);
    });
  });

  it("toasts 先停下再回退 when the backend reports a run, without opening the box", async () => {
    const t = setup({}, { "pinkie.checkpoint.preview": { ok: true, running: true } });
    t.host.sync();
    await flush();
    t.host.view()?.open("a2");
    await flush();
    expect(t.notify).toHaveBeenCalledWith(CHECKPOINT_BUSY);
    expect(t.host.dialog()).toBeNull();
  });

  it("toasts a failed preview, keeps a failed restore in the box with its error", async () => {
    const failedPreview = setup({}, { "pinkie.checkpoint.preview": { ok: false } });
    failedPreview.host.view()?.open("a2");
    await flush();
    expect(failedPreview.notify).toHaveBeenCalledWith("没回退成功，请稍后再试");

    const t = setup({}, { "pinkie.checkpoint.restore": { ok: false, error: "文件被占用" } });
    t.host.view()?.open("b1");
    await flush();
    t.host.dialog()?.confirm([]);
    await flush();
    expect(t.notify).not.toHaveBeenCalled();
    expect(t.reload).not.toHaveBeenCalled();
    expect(t.host.dialog()?.error).toBe("文件被占用");
    expect(t.host.dialog()?.busy).toBe(false);
  });

  it("ignores clicks while a run is active and closes on cancel", async () => {
    const t = setup();
    t.setRunning(true);
    t.host.view()?.open("b1");
    await flush();
    expect(t.calls.some((call) => call.method === "pinkie.checkpoint.preview")).toBe(false);

    t.setRunning(false);
    t.host.view()?.open("b1");
    await flush();
    expect(t.host.dialog()).not.toBeNull();
    t.host.sync();
    await flush();
    expect(t.calls.filter((call) => call.method === "pinkie.checkpoint.list")).toHaveLength(0);
    t.host.dialog()?.cancel();
    expect(t.host.dialog()).toBeNull();
    expect(t.notify).not.toHaveBeenCalled();
  });
});

describe("checkpoint generation ownership", () => {
  const restore = "pinkie.checkpoint.restore";
  const preview = "pinkie.checkpoint.preview";
  const putativeSuccess = { ok: true, turn: 2, restored: 1 };

  it("discards old preview and saved confirm handlers across disconnect", async () => {
    let generation = 1;
    let connected = true;
    let historyReady = true;
    let resolvePreview!: (payload: unknown) => void;
    const request = vi.fn(async (method: string) =>
      method === preview
        ? new Promise((resolve) => {
            resolvePreview = resolve;
          })
        : {},
    );
    const t = setup({
      request,
      connected: () => connected,
      historyReady: () => historyReady,
      connectionGeneration: () => generation,
      sessionId: () => "same",
    });
    const firstView = t.host.view();
    firstView?.open("b1");
    await flush();
    expect(request.mock.calls.map(([method]) => method)).toEqual([preview]);

    connected = false;
    generation += 1;
    t.host.sync();
    expect(t.host.view()).toBeNull();
    connected = true;
    historyReady = false;
    generation += 1;
    expect(t.host.view()).toBeNull();
    resolvePreview(PLAN);
    firstView?.open("b1");
    await flush();
    expect(t.host.dialog()).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);

    historyReady = true;
    t.host.view()?.open("b1");
    await flush();
    resolvePreview(PLAN);
    await flush();
    const stale = t.host.dialog();
    expect(stale?.plan.turn).toBe(2);
    generation += 1;
    stale?.confirm(["src/b.ts"]);
    expect(t.host.dialog()).toBeNull();
    expect(request.mock.calls.map(([method]) => method)).toEqual([preview, preview]);
  });

  it("blocks late success without a re-render when the same key gets a new transcript ID", async () => {
    let id = "old-id";
    let resolveRestore!: (payload: unknown) => void;
    const request = vi.fn(async (method: string) => {
      if (method === preview) {
        return PLAN;
      }
      if (method === restore) {
        return new Promise((resolve) => {
          resolveRestore = resolve;
        });
      }
      return {};
    });
    const t = setup({ request, sessionId: () => id });
    t.host.view()?.open("b1");
    await flush();
    t.host.dialog()?.confirm([]);
    expect(request.mock.calls.map(([method]) => method)).toEqual([preview, restore]);
    id = "new-id";
    resolveRestore(putativeSuccess);
    await flush();
    expect(t.reload).not.toHaveBeenCalled();
    expect(t.fillDraft).not.toHaveBeenCalled();
    expect(t.notify).not.toHaveBeenCalled();
    expect(t.host.dialog()).toBeNull();
    expect(request.mock.calls.map(([method]) => method)).toEqual([preview, restore]);
  });

  it("does not refill or announce a restore if reconnect happens during history reload", async () => {
    let generation = 1;
    let finishReload!: () => void;
    const reload = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishReload = resolve;
        }),
    );
    const t = setup({ reload, connectionGeneration: () => generation, sessionId: () => "same" });
    t.host.view()?.open("b1");
    await flush();
    t.host.dialog()?.confirm([]);
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
    generation += 1;
    finishReload();
    await flush();
    expect(t.fillDraft).not.toHaveBeenCalled();
    expect(t.notify).not.toHaveBeenCalled();
    expect(t.host.dialog()).toBeNull();
    expect(t.calls.map(({ method }) => method)).toEqual([preview, restore]);
  });

  it("keeps same-ID success and suppresses a deferred focus after disconnect", async () => {
    let generation = 1;
    let id = "same-id";
    const focus = vi.fn();
    const deferredFocus: Array<() => void> = [];
    const fillDraft = vi.fn((_text: string, isCurrent: () => boolean) => {
      deferredFocus.push(() => {
        if (isCurrent()) {
          focus();
        }
      });
    });
    const t = setup({ fillDraft, connectionGeneration: () => generation, sessionId: () => id });
    t.host.view()?.open("b1");
    await flush();
    id = "";
    expect(t.host.dialog()?.plan.turn).toBe(2);
    id = "same-id";
    t.host.dialog()?.confirm([]);
    await flush();
    expect(t.reload).toHaveBeenCalledTimes(1);
    expect(fillDraft.mock.calls[0]?.[0]).toBe(PLAN.text);
    expect(t.notify).toHaveBeenCalledTimes(1);
    expect(t.host.dialog()).toBeNull();
    const finishFocus = deferredFocus[0];
    expect(finishFocus).toBeTypeOf("function");
    finishFocus?.();
    expect(focus).toHaveBeenCalledTimes(1);
    generation += 1;
    finishFocus?.();
    expect(focus).toHaveBeenCalledTimes(1);
  });
});
