import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMetreNotify, type MetreNotifyBootHandle } from "./metre-notify-boot.ts";

type TestWindow = Window & Record<string, unknown>;

const w = window as unknown as TestWindow;

const GLOBAL_KEYS = [
  "Pinkie",
  "__laolaoSidebar",
  "__pinkieRunNotify",
  "webkit",
  "pywebview",
] as const;

const BG_KEY = "agent:metre:bg-1";
const CUR_KEY = "agent:metre:cur-1";
const CUR_HREF = `http://localhost/chat?session=${encodeURIComponent(CUR_KEY)}`;

let savedGlobals: Map<string, PropertyDescriptor | undefined>;
let savedAttributes: Array<[string, string]>;
let savedTitle: string;
let activeHandles: MetreNotifyBootHandle[];
let clock: number;

function pinkie(): Record<string, unknown> | undefined {
  const value = w.Pinkie;
  return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

function boot(href: string = CUR_HREF): MetreNotifyBootHandle | null {
  const handle = installMetreNotify({
    win: w,
    doc: document,
    now: () => clock,
    location: { href },
  });
  if (handle) {
    activeHandles.push(handle);
  }
  return handle;
}

function disposeHandle(handle: MetreNotifyBootHandle): void {
  activeHandles = activeHandles.filter((entry) => entry !== handle);
  handle.dispose();
}

function emitGateway(detail: Record<string, unknown>): void {
  window.dispatchEvent(new CustomEvent("pinkie:gateway-event", { detail }));
}

function emitChat(sessionKey: string, state: string, runId = "run-1"): void {
  emitGateway({ type: "event", event: "chat", payload: { runId, sessionKey, state } });
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
    await new Promise<void>((done) => {
      setTimeout(done, 0);
    });
  }
}

function createGwRequest() {
  return vi.fn(async (_method: string, _params?: unknown) => ({ ok: true }));
}

function collectSessionsChanged(): { count: () => number; stop: () => void } {
  const seen = new Set<Event>();
  const listener = (event: Event) => {
    seen.add(event);
  };
  window.addEventListener("laolao:sessions-changed", listener);
  document.addEventListener("laolao:sessions-changed", listener);
  return {
    count: () => seen.size,
    stop: () => {
      window.removeEventListener("laolao:sessions-changed", listener);
      document.removeEventListener("laolao:sessions-changed", listener);
    },
  };
}

function dunderKeys(): string[] {
  return Object.keys(window)
    .filter((key) => key.startsWith("__"))
    .toSorted();
}

function ruleBody(css: string, selector: string): string {
  const at = css.indexOf(selector);
  if (at < 0) {
    return "";
  }
  const open = css.indexOf("{", at);
  const close = css.indexOf("}", open);
  return open < 0 || close < 0 ? "" : css.slice(open + 1, close);
}

beforeEach(() => {
  savedGlobals = new Map(
    GLOBAL_KEYS.map((key) => [key, Object.getOwnPropertyDescriptor(window, key)]),
  );
  savedAttributes = Array.from(document.documentElement.attributes, (attr): [string, string] => [
    attr.name,
    attr.value,
  ]);
  savedTitle = document.title;
  activeHandles = [];
  clock = 1_000;
  for (const key of GLOBAL_KEYS) {
    delete w[key];
  }
  w.Pinkie = {};
  document.documentElement.setAttribute("data-laolao-mode", "metre");
});

afterEach(() => {
  try {
    for (const handle of activeHandles) {
      handle.dispose();
    }
  } finally {
    activeHandles = [];
    for (const key of GLOBAL_KEYS) {
      const descriptor = savedGlobals.get(key);
      if (descriptor) {
        Object.defineProperty(window, key, descriptor);
      } else {
        delete w[key];
      }
    }
    const root = document.documentElement;
    for (const name of root.getAttributeNames()) {
      root.removeAttribute(name);
    }
    for (const [name, value] of savedAttributes) {
      root.setAttribute(name, value);
    }
    document.title = savedTitle;
    vi.restoreAllMocks();
  }
});

describe("installMetreNotify", () => {
  it("publishes a frozen window.Pinkie.metreNotify with { settle, plan } and adds no window.__* keys", () => {
    const before = dunderKeys();

    const handle = boot();

    expect(handle).not.toBeNull();
    const published = pinkie()?.metreNotify;
    expect(published).toBe(handle?.publicApi);
    expect(Object.isFrozen(published)).toBe(true);
    expect(Object.keys(published as object).toSorted()).toEqual(["plan", "settle"]);
    const api = published as Record<string, unknown>;
    expect(typeof api.settle).toBe("function");
    expect(typeof api.plan).toBe("function");
    expect(dunderKeys()).toEqual(before);
  });

  it("stays inert when a legacy window.Pinkie.metreNotify is already installed", async () => {
    const legacy = { settle: () => undefined, plan: () => undefined, legacy: true };
    w.Pinkie = { metreNotify: legacy };
    const gwRequest = createGwRequest();
    w["__laolaoSidebar"] = { gwRequest };
    const changed = collectSessionsChanged();

    try {
      const handle = boot();

      expect(handle).toBeNull();
      expect(pinkie()?.metreNotify).toBe(legacy);

      emitChat(BG_KEY, "delta");
      clock = 4_000;
      emitChat(BG_KEY, "final");
      await flush();

      expect(gwRequest).not.toHaveBeenCalled();
      expect(changed.count()).toBe(0);
      expect(pinkie()?.metreNotify).toBe(legacy);
    } finally {
      changed.stop();
    }
  });

  it("guards against double install, stops listening after dispose, and allows re-install", async () => {
    const first = boot();
    expect(first).not.toBeNull();

    expect(boot()).toBeNull();
    expect(pinkie()?.metreNotify).toBe(first?.publicApi);

    if (!first) {
      throw new Error("first install failed");
    }
    disposeHandle(first);
    expect(pinkie()?.metreNotify).toBeUndefined();

    const gwRequest = createGwRequest();
    w["__laolaoSidebar"] = { gwRequest };
    emitChat(BG_KEY, "delta");
    clock = 4_000;
    emitChat(BG_KEY, "final");
    await flush();
    expect(gwRequest).not.toHaveBeenCalled();

    const second = boot();
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect(pinkie()?.metreNotify).toBe(second?.publicApi);
  });

  it("does not clobber a foreign metreNotify on dispose", () => {
    const handle = boot();
    if (!handle) {
      throw new Error("install failed");
    }
    const foreign = Object.freeze({ settle: () => undefined, plan: () => undefined });
    const root = pinkie();
    if (!root) {
      throw new Error("window.Pinkie missing");
    }
    root.metreNotify = foreign;

    disposeHandle(handle);

    expect(pinkie()?.metreNotify).toBe(foreign);
  });

  it("marks a background Metre session unread via a gwRequest attached after boot", async () => {
    const changed = collectSessionsChanged();
    try {
      expect(boot()).not.toBeNull();

      const gwRequest = createGwRequest();
      w["__laolaoSidebar"] = { gwRequest };

      emitChat(BG_KEY, "delta", "run-bg-1");
      clock = 6_000;
      emitChat(BG_KEY, "final", "run-bg-1");

      await vi.waitFor(() => {
        expect(gwRequest).toHaveBeenCalledWith(
          "sessions.patch",
          expect.objectContaining({ key: BG_KEY, agentId: "metre", unread: true }),
        );
      });
      await vi.waitFor(() => {
        expect(changed.count()).toBeGreaterThan(0);
      });
      const patchCalls = gwRequest.mock.calls.filter(([method]) => method === "sessions.patch");
      expect(patchCalls).toHaveLength(1);
    } finally {
      changed.stop();
    }
  });

  it("ignores non-final chat states", async () => {
    expect(boot()).not.toBeNull();
    const gwRequest = createGwRequest();
    w["__laolaoSidebar"] = { gwRequest };

    emitChat(BG_KEY, "delta", "run-bg-2");
    clock = 2_000;
    emitChat(BG_KEY, "delta", "run-bg-2");
    await flush();

    expect(gwRequest).not.toHaveBeenCalledWith("sessions.patch", expect.anything());
  });

  it("delegates to window.__pinkieRunNotify.decide attached after boot and forwards attention to webkit", async () => {
    expect(boot()).not.toBeNull();

    const decide = vi.fn((_input: Record<string, unknown>) => ({ attention: true, unread: true }));
    const postMessage = vi.fn((_message: unknown) => undefined);
    w["__laolaoSidebar"] = { gwRequest: createGwRequest() };
    w["__pinkieRunNotify"] = { decide };
    w.webkit = { messageHandlers: { laolaoWindowControl: { postMessage } } };

    emitChat(BG_KEY, "delta", "run-bg-3");
    clock = 9_000;
    emitChat(BG_KEY, "final", "run-bg-3");

    await vi.waitFor(() => {
      expect(decide).toHaveBeenCalled();
    });
    const input = decide.mock.calls[0]?.[0];
    expect(input).toBeDefined();
    expect(input).toHaveProperty("outcome");
    expect(input).toHaveProperty("isVisible");
    expect(input).toHaveProperty("isCurrent");
    expect(input).toHaveProperty("durationMs");
    expect(typeof input?.outcome).toBe("string");
    expect(String(input?.outcome).length).toBeGreaterThan(0);
    expect(typeof input?.isVisible).toBe("boolean");
    expect(input?.isCurrent).toBe(false);
    const durationMs = input?.durationMs;
    expect(durationMs === null || (typeof durationMs === "number" && durationMs >= 0)).toBe(true);

    await vi.waitFor(() => {
      expect(postMessage).toHaveBeenCalledTimes(1);
    });
  });

  it("does not request attention when decide returns attention: false", async () => {
    expect(boot()).not.toBeNull();

    const decide = vi.fn((_input: Record<string, unknown>) => ({ attention: false }));
    const postMessage = vi.fn((_message: unknown) => undefined);
    w["__laolaoSidebar"] = { gwRequest: createGwRequest() };
    w["__pinkieRunNotify"] = { decide };
    w.webkit = { messageHandlers: { laolaoWindowControl: { postMessage } } };

    emitChat(BG_KEY, "delta", "run-bg-4");
    clock = 3_000;
    emitChat(BG_KEY, "final", "run-bg-4");

    await vi.waitFor(() => {
      expect(decide).toHaveBeenCalled();
    });
    await flush();
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("reports isCurrent: true when the finished run belongs to the viewed session", async () => {
    const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, "hidden");
    try {
      expect(boot()).not.toBeNull();

      const decide = vi.fn((_input: Record<string, unknown>) => ({ attention: false }));
      w["__laolaoSidebar"] = { gwRequest: createGwRequest() };
      w["__pinkieRunNotify"] = { decide };

      emitChat(CUR_KEY, "delta", "run-cur-1");
      clock = 2_500;
      Object.defineProperty(document, "hidden", { value: true, configurable: true });
      emitChat(CUR_KEY, "final", "run-cur-1");

      await vi.waitFor(() => {
        expect(decide).toHaveBeenCalledWith(
          expect.objectContaining({ isCurrent: true, isVisible: false }),
        );
      });
    } finally {
      if (hiddenDescriptor) {
        Object.defineProperty(document, "hidden", hiddenDescriptor);
      } else {
        Reflect.deleteProperty(document, "hidden");
      }
    }
  });

  it("dispose cancels a pending end timer and leaves the title unprefixed", async () => {
    vi.useFakeTimers();
    try {
      const handle = boot();
      expect(handle).not.toBeNull();

      const gwRequest = createGwRequest();
      w["__laolaoSidebar"] = { gwRequest };
      document.title = "Pinkie";

      emitGateway({
        type: "event",
        event: "agent",
        payload: {
          runId: "run-bg-timer",
          sessionKey: BG_KEY,
          stream: "lifecycle",
          data: { phase: "start" },
        },
      });
      emitGateway({
        type: "event",
        event: "agent",
        payload: {
          runId: "run-bg-timer",
          sessionKey: BG_KEY,
          stream: "lifecycle",
          data: { phase: "end" },
        },
      });

      disposeHandle(handle!);

      vi.advanceTimersByTime(3_000);
      await Promise.resolve();

      expect(gwRequest).not.toHaveBeenCalled();
      expect(document.title.startsWith("✓ ")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("metre-notify.css", () => {
  const css = readFileSync(resolve(import.meta.dirname, "../../styles/metre-notify.css"), "utf8");
  const selector = '.pk-ml-unread > .pk-ml-dot[data-state="idle"]';

  it("defines the hollow ring rule for idle unread dots", () => {
    expect(css).toContain(selector);
    const body = ruleBody(css, selector);
    expect(body.trim().length).toBeGreaterThan(0);
    expect(body).toMatch(/border|box-shadow|outline/);
    expect(body).toMatch(/box-shadow:\s*inset\b/);
    expect(body).toContain("var(--metre-accent)");
  });

  it("uses no !important and no :host-context", () => {
    expect(css).not.toContain("!important");
    expect(css).not.toContain(":host-context");
  });
});
