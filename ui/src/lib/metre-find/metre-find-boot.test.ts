import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installMetreFind,
  type MetreFindBootHandle,
  type MetreFindBootRoot,
} from "./metre-find-boot.ts";

type Listener = EventListenerOrEventListenerObject;

const handles: MetreFindBootHandle[] = [];

function track(handle: MetreFindBootHandle | null): MetreFindBootHandle | null {
  if (handle) {
    handles.push(handle);
  }
  return handle;
}

function makeRoot(overrides: Partial<MetreFindBootRoot> = {}): MetreFindBootRoot {
  const root: MetreFindBootRoot = {
    document,
    requestAnimationFrame: (callback: () => void) => {
      callback();
      return 0;
    },
    addEventListener: vi.fn(
      (type: string, listener: Listener, options?: boolean | AddEventListenerOptions) =>
        window.addEventListener(type, listener, options),
    ),
    removeEventListener: vi.fn(
      (type: string, listener: Listener, options?: boolean | EventListenerOptions) =>
        window.removeEventListener(type, listener, options),
    ),
    dispatchEvent: (event: Event) => window.dispatchEvent(event),
    getComputedStyle: (el: Element) => window.getComputedStyle(el),
    getSelection: () => window.getSelection(),
    setTimeout,
    clearTimeout,
    ...overrides,
  };
  return root;
}

function setMode(mode: string | null): void {
  for (const el of [document.documentElement, document.body]) {
    if (mode === null) {
      el.removeAttribute("data-laolao-mode");
    } else {
      el.setAttribute("data-laolao-mode", mode);
    }
  }
}

function addChatThread(): HTMLElement {
  const thread = document.createElement("div");
  thread.className = "chat-thread";
  const msg = document.createElement("div");
  msg.textContent = "hello metre find world";
  thread.append(msg);
  document.body.append(thread);
  return thread;
}

afterEach(() => {
  while (handles.length > 0) {
    handles.pop()?.dispose();
  }
  setMode(null);
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("installMetreFind", () => {
  it("publishes a frozen Pinkie.metreFind surface", () => {
    const root = makeRoot();
    const handle = track(installMetreFind(root));

    expect(handle).not.toBeNull();
    const api = root.Pinkie?.metreFind as Record<string, unknown> | undefined;
    expect(api).toBeDefined();
    expect(api).toBe(handle?.api);
    expect(Object.isFrozen(api)).toBe(true);
    expect(api?.HL).toBe("pk-metre-find");
    expect(api?.HL_CUR).toBe("pk-metre-find-current");
    expect(api?.MAX).toBe(1000);
    for (const key of ["positions", "open", "close", "step", "refresh", "state"]) {
      expect(typeof api?.[key]).toBe("function");
    }
  });

  it("stays inert when legacy injection already owns Pinkie.metreFind", () => {
    const legacy = { legacy: true };
    const root = makeRoot({ Pinkie: { metreFind: legacy } });

    expect(installMetreFind(root)).toBeNull();
    expect(root.Pinkie?.metreFind).toBe(legacy);
    expect(legacy).toEqual({ legacy: true });
    expect(root.addEventListener).not.toHaveBeenCalled();
  });

  it("is idempotent: a second install returns null and keeps the first surface", () => {
    const root = makeRoot();
    const first = track(installMetreFind(root));
    const published = root.Pinkie?.metreFind;

    expect(first).not.toBeNull();
    expect(installMetreFind(root)).toBeNull();
    expect(root.Pinkie?.metreFind).toBe(published);
    expect(root.Pinkie?.metreFind).toBe(first?.api);
  });

  it("returns null when root.document is absent", () => {
    const root = makeRoot({ document: undefined });

    expect(installMetreFind(root)).toBeNull();
    expect(root.Pinkie?.metreFind).toBeUndefined();
  });

  describe("open / close / state", () => {
    it("refuses to open when Metre mode is unset", () => {
      addChatThread();
      const root = makeRoot();
      const handle = track(installMetreFind(root));

      expect(handle?.api.open()).toBe(false);
      expect(handle?.api.state().open).toBe(false);
    });

    it("refuses to open in chat mode", () => {
      setMode("chat");
      addChatThread();
      const root = makeRoot();
      const handle = track(installMetreFind(root));

      expect(handle?.api.open()).toBe(false);
      expect(handle?.api.state().open).toBe(false);
    });

    it("opens and closes the find bar in Metre mode with a chat thread", () => {
      setMode("metre");
      addChatThread();
      const root = makeRoot();
      const handle = track(installMetreFind(root));
      expect(handle).not.toBeNull();
      if (!handle) {
        return;
      }

      expect(handle.api.state().open).toBe(false);
      expect(handle.api.open()).toBe(true);
      expect(handle.api.state().open).toBe(true);

      expect(handle.api.close()).toBe(true);
      expect(handle.api.state().open).toBe(false);
    });
  });

  it("dispose detaches window listeners and removes Pinkie.metreFind", () => {
    const root = makeRoot();
    const handle = installMetreFind(root);
    expect(handle).not.toBeNull();
    if (!handle) {
      return;
    }

    const add = vi.mocked(root.addEventListener as (type: string, listener: Listener) => void);
    const remove = vi.mocked(
      root.removeEventListener as (type: string, listener: Listener) => void,
    );
    expect(add).toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();

    handle.dispose();

    for (const [type, listener] of add.mock.calls) {
      expect(remove.mock.calls.some(([t, l]) => t === type && l === listener)).toBe(true);
    }
    expect(root.Pinkie && "metreFind" in root.Pinkie).toBe(false);
  });
});
