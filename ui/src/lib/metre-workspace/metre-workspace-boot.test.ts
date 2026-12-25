// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installMetreWorkspace,
  startMetreWorkspace,
  type MetreWorkspaceBoot,
  type MetreWorkspaceTarget,
} from "./metre-workspace-boot.ts";
import * as metre from "./metre-workspace.ts";

// Registry tests can import the boot before this suite in a shared worker.
vi.hoisted(() => vi.resetModules());

vi.mock("./metre-workspace.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof metre>();
  return { ...actual, createMetreWorkspace: vi.fn(actual.createMetreWorkspace) };
});

const createSpy = vi.mocked(metre.createMetreWorkspace);

type Store = Record<PropertyKey, unknown>;

const LEGACY_SESSION_TOOLS = "__pinkieSessionTools";
const FIXTURE_GLOBALS = new Set<PropertyKey>([
  "Pinkie",
  "PinkieSessionTools",
  LEGACY_SESSION_TOOLS,
]);

/** Application globals belong to the synthetic target, never a shared test worker.
 * Only browser infrastructure (DOM, events, timers, etc.) falls through. */
function makeTarget(store: Store = {}): MetreWorkspaceTarget {
  return new Proxy<Store>(store, {
    get(own, key) {
      if (Reflect.has(own, key) || FIXTURE_GLOBALS.has(key)) {
        return Reflect.get(own, key);
      }
      const value: unknown = Reflect.get(window, key);
      return typeof value === "function" ? value.bind(window) : value;
    },
    has(own, key) {
      return Reflect.has(own, key) || (!FIXTURE_GLOBALS.has(key) && Reflect.has(window, key));
    },
  }) as unknown as MetreWorkspaceTarget;
}

function pinkieOf(store: Store): Record<string, unknown> {
  return store.Pinkie as Record<string, unknown>;
}

function lastOptions() {
  const options = createSpy.mock.calls.at(-1)?.[0];
  if (!options) {
    throw new Error("createMetreWorkspace was not called");
  }
  return options;
}

function dunderKeys(obj: object): string[] {
  return Object.keys(obj).filter((key) => key.startsWith("__"));
}

function setReadyState(state: DocumentReadyState): void {
  Object.defineProperty(document, "readyState", { configurable: true, get: () => state });
}

function fireDomContentLoaded(): void {
  window.dispatchEvent(new Event("DOMContentLoaded"));
}

function requireBoot(boot: MetreWorkspaceBoot | null): MetreWorkspaceBoot {
  if (!boot) {
    throw new Error("expected a boot");
  }
  return boot;
}

const boots: MetreWorkspaceBoot[] = [];
const cleanups: Array<() => void> = [];

function track(boot: MetreWorkspaceBoot | null): MetreWorkspaceBoot {
  const started = requireBoot(boot);
  boots.push(started);
  return started;
}

beforeEach(() => {
  createSpy.mockClear();
});

afterEach(() => {
  for (const boot of boots.splice(0)) {
    boot.dispose();
  }
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
  Reflect.deleteProperty(document, "readyState");
  document.body.replaceChildren();
});

describe("startMetreWorkspace", () => {
  it.each([{ metreWorkspace: {} }, { metreWorkspace: undefined }])(
    "stays inert when Pinkie.metreWorkspace is already owned (%o)",
    (pinkie) => {
      const legacy = pinkie.metreWorkspace;

      expect(startMetreWorkspace(makeTarget({ Pinkie: pinkie }))).toBeNull();
      expect(pinkie.metreWorkspace).toBe(legacy);
      expect(createSpy).not.toHaveBeenCalled();
    },
  );

  it.each(["pinkie", 42, true])("returns null when Pinkie is a non-object (%o)", (value) => {
    const store: Store = { Pinkie: value };

    expect(startMetreWorkspace(makeTarget(store))).toBeNull();
    expect(store.Pinkie).toBe(value);
    expect(createSpy).not.toHaveBeenCalled();
  });

  it("creates Pinkie when missing", () => {
    const store: Store = {};
    const boot = track(startMetreWorkspace(makeTarget(store)));

    expect(pinkieOf(store).metreWorkspace).toBe(boot.workspace);
  });

  it("uses only its synthetic Pinkie even when another suite already owns window.Pinkie", () => {
    const previous = Object.getOwnPropertyDescriptor(window, "Pinkie");
    const foreign = { domWatch: { poll: vi.fn() } };
    Object.defineProperty(window, "Pinkie", { value: foreign, configurable: true });
    const store: Store = {};
    try {
      const boot = track(startMetreWorkspace(makeTarget(store)));
      expect(pinkieOf(store).metreWorkspace).toBe(boot.workspace);
      expect(Object.hasOwn(foreign, "metreWorkspace")).toBe(false);
      expect(foreign.domWatch.poll).not.toHaveBeenCalled();
    } finally {
      if (previous) {
        Object.defineProperty(window, "Pinkie", previous);
      } else {
        Reflect.deleteProperty(window, "Pinkie");
      }
    }
  });

  it("publishes the workspace API and hooks Pinkie.domWatch.poll", () => {
    const poll = vi.fn(() => vi.fn());
    const pinkie: Record<string, unknown> = { domWatch: { poll } };
    const boot = track(startMetreWorkspace(makeTarget({ Pinkie: pinkie })));
    const workspace = pinkie.metreWorkspace as Record<string, unknown>;

    expect(workspace).toBe(boot.workspace);
    for (const key of ["FILTERS", "ACTIONS", "filter", "counts"]) {
      expect(workspace).toHaveProperty(key);
    }
    for (const key of [
      "setFilter",
      "handleKey",
      "menuEscape",
      "ensure",
      "ensurePalette",
      "paletteItems",
      "runAction",
      "refresh",
      "attach",
      "detach",
      "destroy",
    ]) {
      expect(typeof workspace[key]).toBe("function");
    }
    expect(poll).toHaveBeenCalledWith(expect.any(Function), 1500);
  });

  it("survives a throwing localStorage getter", () => {
    const getter = vi.fn(() => {
      throw new Error("SecurityError");
    });
    const store: Store = {};
    Object.defineProperty(store, "localStorage", { configurable: true, get: getter });

    const boot = track(startMetreWorkspace(makeTarget(store)));

    expect(getter).toHaveBeenCalled();
    expect(lastOptions().storage).toBeNull();
    expect(pinkieOf(store).metreWorkspace).toBe(boot.workspace);
  });

  it("reads Pinkie.keymap and __pinkieSessionTools live without adding window.__* globals", () => {
    const keymap = { palette: "mod+k" };
    const tools = { list: () => [] };
    const pinkie: Record<string, unknown> = { keymap };
    const store: Store = { Pinkie: pinkie, [LEGACY_SESSION_TOOLS]: tools };
    const windowBefore = dunderKeys(window);

    track(startMetreWorkspace(makeTarget(store)));
    const options = lastOptions();

    expect(options.getKeymap()).toBe(keymap);
    expect(options.getSessionTools()).toBe(tools);

    const nextKeymap = { palette: "mod+p" };
    pinkie.keymap = nextKeymap;
    delete store[LEGACY_SESSION_TOOLS];

    expect(options.getKeymap()).toBe(nextKeymap);
    expect(options.getSessionTools()).toBeNull();
    expect(dunderKeys(window)).toEqual(windowBefore);
    expect(dunderKeys(store)).toEqual([]);
  });

  it("uses the live public session tools for export before the legacy fallback", () => {
    const root = document.documentElement;
    const previousMode = root.getAttribute("data-laolao-mode");
    root.setAttribute("data-laolao-mode", "metre");
    const legacy = { openExport: vi.fn() };
    const current = { openExport: vi.fn() };
    const next = { openExport: vi.fn() };
    const store: Store = { Pinkie: {} };
    try {
      const { workspace } = track(startMetreWorkspace(makeTarget(store)));
      expect(workspace.runAction("export")).toBe(false);

      store[LEGACY_SESSION_TOOLS] = legacy;
      expect(workspace.runAction("export")).toBe(true);
      expect(legacy.openExport).toHaveBeenCalledTimes(1);

      store.PinkieSessionTools = current;
      expect(workspace.runAction("export")).toBe(true);
      expect(current.openExport).toHaveBeenCalledTimes(1);
      expect(legacy.openExport).toHaveBeenCalledTimes(1);

      store.PinkieSessionTools = next;
      expect(workspace.runAction("export")).toBe(true);
      expect(next.openExport).toHaveBeenCalledTimes(1);

      store.PinkieSessionTools = null;
      expect(workspace.runAction("export")).toBe(true);
      expect(legacy.openExport).toHaveBeenCalledTimes(2);

      delete store[LEGACY_SESSION_TOOLS];
      expect(workspace.runAction("export")).toBe(false);
    } finally {
      if (previousMode === null) {
        root.removeAttribute("data-laolao-mode");
      } else {
        root.setAttribute("data-laolao-mode", previousMode);
      }
    }
  });

  it("dispose() destroys and clears Pinkie.metreWorkspace while still owned", () => {
    const pollCancel = vi.fn();
    const pinkie: Record<string, unknown> = { domWatch: { poll: vi.fn(() => pollCancel) } };
    const boot = requireBoot(startMetreWorkspace(makeTarget({ Pinkie: pinkie })));

    boot.dispose();

    expect(pollCancel).toHaveBeenCalledTimes(1);
    expect(Object.hasOwn(pinkie, "metreWorkspace")).toBe(false);
  });

  it("stops each domWatch object handle on detach or dispose and preserves its receiver", () => {
    const active = new Set<object>();
    const handles: Array<{ stop: ReturnType<typeof vi.fn> }> = [];
    const domWatch = {
      poll: vi.fn(function (this: unknown, _refresh: () => void, interval: number) {
        expect(this).toBe(domWatch);
        expect(interval).toBe(1500);
        const handle = {
          stop: vi.fn(function (this: unknown) {
            expect(this).toBe(handle);
            active.delete(handle);
          }),
        };
        active.add(handle);
        handles.push(handle);
        return handle;
      }),
    };
    const pinkie: Record<string, unknown> = { domWatch };
    const boot = track(startMetreWorkspace(makeTarget({ Pinkie: pinkie })));
    expect(active.size).toBe(1);
    boot.workspace.attach();
    expect(domWatch.poll).toHaveBeenCalledTimes(1);

    boot.workspace.detach();
    boot.workspace.detach();
    expect(active.size).toBe(0);
    expect(handles[0].stop).toHaveBeenCalledTimes(1);

    boot.workspace.attach();
    expect(active.size).toBe(1);
    boot.dispose();
    boot.dispose();
    expect(active.size).toBe(0);
    expect(handles.map((handle) => handle.stop.mock.calls.length)).toEqual([1, 1]);
    expect(Object.hasOwn(pinkie, "metreWorkspace")).toBe(false);
  });

  it.each([null, undefined, false, 1, {}, { stop: false }])(
    "ignores malformed poll cleanup handles (%o)",
    (handle) => {
      const pinkie: Record<string, unknown> = { domWatch: { poll: vi.fn(() => handle) } };
      const boot = track(startMetreWorkspace(makeTarget({ Pinkie: pinkie })));
      expect(() => boot.dispose()).not.toThrow();
      expect(Object.hasOwn(pinkie, "metreWorkspace")).toBe(false);
    },
  );

  it("dispose() leaves a replaced Pinkie.metreWorkspace alone", () => {
    const pollCancel = vi.fn();
    const pinkie: Record<string, unknown> = { domWatch: { poll: vi.fn(() => pollCancel) } };
    const boot = requireBoot(startMetreWorkspace(makeTarget({ Pinkie: pinkie })));
    const replacement = {};
    pinkie.metreWorkspace = replacement;

    boot.dispose();

    expect(pollCancel).toHaveBeenCalledTimes(1);
    expect(pinkie.metreWorkspace).toBe(replacement);
  });
});

describe("installMetreWorkspace", () => {
  it("defers to DOMContentLoaded so a legacy claim made before it wins", () => {
    setReadyState("loading");
    const store: Store = {};
    cleanups.push(installMetreWorkspace(makeTarget(store)));

    expect(createSpy).not.toHaveBeenCalled();
    expect(store.Pinkie).toBeUndefined();

    const legacy = {};
    store.Pinkie = { metreWorkspace: legacy };
    setReadyState("interactive");
    fireDomContentLoaded();

    expect(createSpy).not.toHaveBeenCalled();
    expect(pinkieOf(store).metreWorkspace).toBe(legacy);
  });

  it("starts once on DOMContentLoaded when nothing claimed the slot", () => {
    setReadyState("loading");
    const store: Store = {};
    const cleanup = installMetreWorkspace(makeTarget(store));
    cleanups.push(cleanup);

    fireDomContentLoaded();
    fireDomContentLoaded();

    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(pinkieOf(store).metreWorkspace).toBe(createSpy.mock.results[0]?.value);

    cleanup();
    expect(Object.hasOwn(pinkieOf(store), "metreWorkspace")).toBe(false);
  });

  it.each(["interactive", "complete"] as const)(
    "starts immediately when readyState is %s",
    (state) => {
      setReadyState(state);
      const store: Store = {};
      cleanups.push(installMetreWorkspace(makeTarget(store)));

      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(pinkieOf(store).metreWorkspace).toBeDefined();
    },
  );

  it("cleanup cancels a pending DOMContentLoaded start", () => {
    setReadyState("loading");
    const store: Store = {};
    const cleanup = installMetreWorkspace(makeTarget(store));
    cleanups.push(cleanup);

    cleanup();
    fireDomContentLoaded();

    expect(createSpy).not.toHaveBeenCalled();
    expect(store.Pinkie).toBeUndefined();
  });

  it("cleanup disposes the active boot", () => {
    setReadyState("complete");
    const pollCancel = vi.fn();
    const store: Store = { Pinkie: { domWatch: { poll: vi.fn(() => pollCancel) } } };
    const cleanup = installMetreWorkspace(makeTarget(store));
    cleanups.push(cleanup);
    expect(pinkieOf(store).metreWorkspace).toBeDefined();

    cleanup();
    cleanup();

    expect(pollCancel).toHaveBeenCalledTimes(1);
    expect(Object.hasOwn(pinkieOf(store), "metreWorkspace")).toBe(false);
  });
});
