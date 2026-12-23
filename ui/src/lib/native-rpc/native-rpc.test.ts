import { describe, expect, it, vi } from "vitest";
import {
  AGENT_MODE,
  type NativeRpcDeps,
  type NativeRpcWindowLike,
  agentOf,
  createNativeRpc,
  currentKeyOf,
  hasNative,
  MODE_AGENT,
  MODE_LABEL,
  modeOf,
} from "./native-rpc.ts";

describe("MODE_AGENT / AGENT_MODE / MODE_LABEL", () => {
  it("matches the legacy mapping verbatim", () => {
    expect(MODE_AGENT).toEqual({
      chat: "main",
      project: "project",
      thinking: "thinking",
      learning: "learning",
      unrestricted: "unrestricted",
      metre: "metre",
    });
    expect(AGENT_MODE).toEqual({
      main: "chat",
      project: "project",
      thinking: "thinking",
      learning: "learning",
      unrestricted: "unrestricted",
      metre: "metre",
    });
    expect(MODE_LABEL).toEqual({
      chat: "唠嗑",
      project: "项目",
      thinking: "想法",
      learning: "学习",
      unrestricted: "无限制",
      metre: "Metre",
    });
  });
});

describe("agentOf", () => {
  it("extracts the agent id from an agent: prefixed key", () => {
    expect(agentOf("agent:project:main")).toBe("project");
    expect(agentOf("agent:metre:dashboard:abc")).toBe("metre");
  });

  it("returns empty string for a non-agent key or an invalid input", () => {
    expect(agentOf("project:main")).toBe("");
    expect(agentOf("")).toBe("");
    expect(agentOf(null)).toBe("");
    expect(agentOf(undefined)).toBe("");
  });
});

describe("modeOf", () => {
  it("resolves each fixed-prefix mode", () => {
    expect(modeOf("agent:main:main")).toBe("chat");
    expect(modeOf("agent:project:main")).toBe("project");
    expect(modeOf("agent:thinking:main")).toBe("thinking");
    expect(modeOf("agent:learning:main")).toBe("learning");
    expect(modeOf("agent:unrestricted:main")).toBe("unrestricted");
    expect(modeOf("agent:metre:main")).toBe("metre");
  });

  it("returns empty string for an unknown agent id or an invalid key", () => {
    expect(modeOf("agent:other:main")).toBe("");
    expect(modeOf("")).toBe("");
    expect(modeOf(null)).toBe("");
  });
});

describe("currentKeyOf", () => {
  it("reads the session query parameter from a full URL", () => {
    expect(currentKeyOf("https://pinkie.app/?session=agent%3Amain%3Amain")).toBe("agent:main:main");
  });

  it("returns empty string when the parameter is absent or the URL is empty", () => {
    expect(currentKeyOf("https://pinkie.app/")).toBe("");
    expect(currentKeyOf("")).toBe("");
  });
});

describe("hasNative", () => {
  it("detects the webkit message-handler bridge", () => {
    const win = { webkit: { messageHandlers: { pinkieNative: { postMessage: vi.fn() } } } };
    expect(hasNative(win)).toBe(true);
  });

  it("detects the pywebview bridge", () => {
    const win = { pywebview: { api: { pinkieNative: vi.fn() } } };
    expect(hasNative(win)).toBe(true);
  });

  it("returns false when neither native bridge is present", () => {
    expect(hasNative({})).toBe(false);
  });
});

function createTestWindow(overrides: Partial<NativeRpcWindowLike> = {}): NativeRpcWindowLike {
  return {
    location: { href: "https://pinkie.app/?session=agent:main:main", assign: vi.fn() },
    ...overrides,
  };
}

function createTestDeps(overrides: Partial<NativeRpcDeps> = {}): NativeRpcDeps {
  return {
    win: createTestWindow(),
    request: vi.fn().mockResolvedValue({}),
    ...overrides,
  };
}

describe("createNativeRpc().pinkieNative", () => {
  it("resolves via the webkit bridge once handleReply delivers the payload", async () => {
    const postMessage = vi.fn();
    const win = createTestWindow({
      webkit: { messageHandlers: { pinkieNative: { postMessage } } },
    });
    const rpc = createNativeRpc(createTestDeps({ win }));

    const promise = rpc.pinkieNative({ type: "ping" });
    expect(postMessage).toHaveBeenCalledTimes(1);
    const sent = postMessage.mock.calls[0]?.[0] as { reqId: string; type: string };
    expect(sent.type).toBe("ping");
    expect(typeof sent.reqId).toBe("string");

    rpc.handleReply(sent.reqId, { ok: true, value: 42 });
    await expect(promise).resolves.toEqual({ ok: true, value: 42 });
  });

  it("rejects with a timeout error and clears pending when no reply arrives", async () => {
    vi.useFakeTimers();
    try {
      const win = createTestWindow({
        webkit: { messageHandlers: { pinkieNative: { postMessage: vi.fn() } } },
      });
      const rpc = createNativeRpc(createTestDeps({ win }));

      const promise = rpc.pinkieNative({ type: "ping" }, 1_000);
      const assertion = expect(promise).rejects.toThrow("原生端没有回应");
      await vi.advanceTimersByTimeAsync(1_000);
      await assertion;

      // A reply arriving after the timeout must be a no-op (pending already cleared).
      expect(() => rpc.handleReply("whatever", { ok: true })).not.toThrow();
    } finally {
      vi.useRealTimers();
    }
  });

  it("resolves through the pywebview bridge, defaulting a falsy result to {ok: true}", async () => {
    const pywebviewFn = vi.fn().mockResolvedValue(undefined);
    const win = createTestWindow({ pywebview: { api: { pinkieNative: pywebviewFn } } });
    const rpc = createNativeRpc(createTestDeps({ win }));

    await expect(rpc.pinkieNative({ type: "ping" })).resolves.toEqual({ ok: true });
    expect(pywebviewFn).toHaveBeenCalledWith({ type: "ping" });
  });

  it("rejects when neither native bridge exists", async () => {
    const rpc = createNativeRpc(createTestDeps({ win: createTestWindow() }));
    await expect(rpc.pinkieNative({ type: "ping" })).rejects.toThrow("这个功能要在碧琪 App 里用");
  });
});

describe("createNativeRpc().handleReply", () => {
  it("is a no-op for a reqId that was never pending", () => {
    const rpc = createNativeRpc(createTestDeps());
    expect(() => rpc.handleReply("missing-id", { ok: true })).not.toThrow();
  });
});

describe("createNativeRpc().loadPrefs", () => {
  it("fetches once and caches the result until the cache goes stale", async () => {
    const request = vi.fn().mockResolvedValue({ notify: { done: true, waiting: false } });
    const rpc = createNativeRpc(createTestDeps({ request }));

    const first = await rpc.loadPrefs();
    expect(first).toEqual({ notify: { done: true, waiting: false } });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith("pinkie.prefs.get", {}, 15_000);

    const second = await rpc.loadPrefs();
    expect(second).toEqual(first);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("refetches when force is true even though the cache is still fresh", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({ notify: { done: true, waiting: true } })
      .mockResolvedValueOnce({ notify: { done: false, waiting: true } });
    const rpc = createNativeRpc(createTestDeps({ request }));

    await rpc.loadPrefs();
    const refreshed = await rpc.loadPrefs(true);
    expect(refreshed).toEqual({ notify: { done: false, waiting: true } });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("falls back to the built-in defaults when the request fails and nothing is cached", async () => {
    const request = vi.fn().mockRejectedValue(new Error("network down"));
    const rpc = createNativeRpc(createTestDeps({ request }));

    await expect(rpc.loadPrefs()).resolves.toEqual({
      notify: { done: true, waiting: true },
      menubar: true,
      hotkey: null,
      defaultStyle: "default",
    });
  });
});

describe("createNativeRpc().savePrefs", () => {
  it("calls pinkie.prefs.set with the patch and caches the returned value", async () => {
    const request = vi.fn().mockResolvedValue({ notify: { done: false, waiting: true } });
    const onPrefsChange = vi.fn();
    const rpc = createNativeRpc(createTestDeps({ request, onPrefsChange }));

    const result = await rpc.savePrefs({ notify: { done: false } });
    expect(request).toHaveBeenCalledWith("pinkie.prefs.set", { notify: { done: false } }, 15_000);
    expect(result).toEqual({ notify: { done: false, waiting: true } });
    expect(onPrefsChange).toHaveBeenCalledWith({ notify: { done: false, waiting: true } });
  });

  it("throws using the server error message when the save is rejected", async () => {
    const request = vi.fn().mockResolvedValue({ ok: false, error: "没保存上" });
    const rpc = createNativeRpc(createTestDeps({ request }));

    await expect(rpc.savePrefs({ notify: { done: false } })).rejects.toThrow("没保存上");
  });
});

describe("createNativeRpc().openSession", () => {
  it("navigates in-place via navigateSession when staying in the same mode", () => {
    const navigateSession = vi.fn();
    const win = createTestWindow({
      location: { href: "https://pinkie.app/?session=agent:main:main", assign: vi.fn() },
    });
    const rpc = createNativeRpc(createTestDeps({ win, navigateSession }));

    rpc.openSession("agent:main:dashboard:1");
    expect(navigateSession).toHaveBeenCalledWith("agent:main:dashboard:1");
    expect(win.location.assign).not.toHaveBeenCalled();
  });

  it("persists the target session and does a full navigation when switching modes", () => {
    const assign = vi.fn();
    const setItem = vi.fn();
    const win = createTestWindow({
      location: { href: "https://pinkie.app/?session=agent:main:main", assign },
      localStorage: { setItem },
    });
    const rpc = createNativeRpc(createTestDeps({ win }));

    rpc.openSession("agent:project:main");
    expect(setItem).toHaveBeenCalledWith("laolao:last-session:project", "agent:project:main");
    expect(setItem).toHaveBeenCalledWith("laolao:active-mode", "project");
    expect(assign).toHaveBeenCalledTimes(1);
    const target = new URL(assign.mock.calls[0]?.[0] as string);
    expect(target.searchParams.get("session")).toBe("agent:project:main");
    expect(target.searchParams.get("laolao-switch")).toBe("1");
  });

  it("is a no-op for an empty key", () => {
    const navigateSession = vi.fn();
    const rpc = createNativeRpc(createTestDeps({ navigateSession }));
    rpc.openSession("");
    expect(navigateSession).not.toHaveBeenCalled();
  });

  it("gates metre sessions on ensureMetreUnlocked and only navigates when unlocked", async () => {
    const navigateSession = vi.fn();
    const ensureMetreUnlocked = vi.fn().mockResolvedValue(false);
    const rpc = createNativeRpc(createTestDeps({ navigateSession, ensureMetreUnlocked }));

    rpc.openSession("agent:metre:main");
    await Promise.resolve();
    await Promise.resolve();
    expect(ensureMetreUnlocked).toHaveBeenCalledTimes(1);
    expect(navigateSession).not.toHaveBeenCalled();
  });
});

describe("createNativeRpc().currentMode", () => {
  it("prefers getSidebarMode when it returns a value", () => {
    const rpc = createNativeRpc(createTestDeps({ getSidebarMode: () => "project" }));
    expect(rpc.currentMode()).toBe("project");
  });

  it("falls back to the session query parameter, then to chat", () => {
    const withSession = createNativeRpc(
      createTestDeps({
        win: createTestWindow({
          location: { href: "https://pinkie.app/?session=agent:thinking:main", assign: vi.fn() },
        }),
      }),
    );
    expect(withSession.currentMode()).toBe("thinking");

    const withoutSession = createNativeRpc(
      createTestDeps({
        win: createTestWindow({ location: { href: "https://pinkie.app/", assign: vi.fn() } }),
      }),
    );
    expect(withoutSession.currentMode()).toBe("chat");
  });
});

describe("createNativeRpc().dispose", () => {
  it("rejects outstanding requests on disposal and ignores late replies", async () => {
    vi.useFakeTimers();
    try {
      const postMessage = vi.fn();
      const win = createTestWindow({
        webkit: { messageHandlers: { pinkieNative: { postMessage } } },
      });
      const rpc = createNativeRpc(createTestDeps({ win }));

      const promise = rpc.pinkieNative({ type: "ping" }, 10_000);
      const sent = postMessage.mock.calls[0]?.[0] as { reqId: string };
      const reqId = sent.reqId;
      const resolved = vi.fn();
      const failed = vi.fn();
      void promise.then(resolved, failed);
      const rejection = expect(promise).rejects.toThrow("原生连接已关闭");

      rpc.dispose();
      rpc.dispose();
      await rejection;
      await vi.advanceTimersByTimeAsync(20_000);
      expect(resolved).not.toHaveBeenCalled();
      expect(failed).toHaveBeenCalledOnce();

      // A reply after dispose cannot revive the request or post a new one.
      expect(() => rpc.handleReply(reqId, { ok: true })).not.toThrow();
      await expect(rpc.pinkieNative({ type: "ping" })).rejects.toThrow("原生连接已关闭");
      expect(postMessage).toHaveBeenCalledOnce();
      expect(resolved).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

it("never reuses a callback id across controllers created at the same clock tick", async () => {
  const postMessage = vi.fn();
  const win = createTestWindow({ webkit: { messageHandlers: { pinkieNative: { postMessage } } } });
  const first = createNativeRpc(createTestDeps({ win, now: () => 1234 }));
  const old = first.pinkieNative({ type: "ping" });
  const oldRejected = expect(old).rejects.toThrow("原生连接已关闭");
  const oldId = (postMessage.mock.calls[0][0] as { reqId: string }).reqId;
  first.dispose();
  await oldRejected;
  const replacement = createNativeRpc(createTestDeps({ win, now: () => 1234 }));
  const next = replacement.pinkieNative({ type: "ping" });
  const nextId = (postMessage.mock.calls[1][0] as { reqId: string }).reqId;
  expect(nextId).not.toBe(oldId);
  const resolved = vi.fn();
  void next.then(resolved);
  replacement.handleReply(oldId, { stale: true });
  await Promise.resolve();
  expect(resolved).not.toHaveBeenCalled();
  replacement.handleReply(nextId, { current: true });
  await expect(next).resolves.toEqual({ current: true });
  replacement.dispose();
});

it("rejects an in-flight Windows callback on disposal and ignores its late value", async () => {
  let finish!: (value: unknown) => void;
  const pywebviewFn = vi.fn(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const rpc = createNativeRpc(
    createTestDeps({
      win: createTestWindow({ pywebview: { api: { pinkieNative: pywebviewFn } } }),
    }),
  );
  const pending = rpc.pinkieNative({ type: "ping" });
  const rejection = expect(pending).rejects.toThrow("原生连接已关闭");
  rpc.dispose();
  await rejection;
  finish({ late: true });
  await Promise.resolve();
  expect(pywebviewFn).toHaveBeenCalledOnce();
});

it("turns a synchronous Windows bridge throw into a rejected Promise", async () => {
  const pywebviewFn = vi.fn(() => {
    throw new Error("synthetic failure");
  });
  const rpc = createNativeRpc(
    createTestDeps({
      win: createTestWindow({ pywebview: { api: { pinkieNative: pywebviewFn } } }),
    }),
  );
  await expect(rpc.pinkieNative({ type: "ping" })).rejects.toThrow("synthetic failure");
  rpc.dispose();
});

it("does not navigate after a pending synthetic gate returns to a replaced owner", async () => {
  let current = true;
  let finish!: (ok: boolean) => void;
  const ensureMetreUnlocked = () =>
    new Promise<boolean>((resolve) => {
      finish = resolve;
    });
  const assign = vi.fn();
  const rpc = createNativeRpc(
    createTestDeps({
      win: createTestWindow({
        location: { href: "https://pinkie.app/?session=agent:main:main", assign },
      }),
      ensureMetreUnlocked,
    }),
  );
  rpc.openSession("agent:metre:main", () => current);
  current = false;
  finish(true);
  await Promise.resolve();
  expect(assign).not.toHaveBeenCalled();
  rpc.dispose();
});
