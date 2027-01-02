import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installComposerDock } from "./composer-dock-boot.ts";

const GLOBAL_KEY = "__pinkieComposerDock";
const DOCK_SPACE_VAR = "--pinkie-composer-dock-space";
const DOCK_ATTR = "data-pinkie-composer-dock";
const MODE_ATTR = "data-laolao-mode";
const WINDOW_EVENTS = ["resize", "pinkie:session-selected", "laolao:modechange"] as const;

type DockApi = {
  readonly track: (kind: string, el: Element, active: boolean) => void;
  readonly schedule: () => void;
};

type DockHandle = ReturnType<typeof installComposerDock>;

const globals = (): Record<string, unknown> => window as unknown as Record<string, unknown>;

const handles: DockHandle[] = [];
const rafQueue: FrameRequestCallback[] = [];

function install(): DockHandle {
  const handle = installComposerDock();
  handles.push(handle);
  return handle;
}

function readApi(): DockApi {
  const api = globals()[GLOBAL_KEY];
  if (typeof api !== "object" || api === null) {
    throw new Error("composer dock API is not published");
  }
  return api as DockApi;
}

function makeRect(height: number): DOMRect {
  return {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    width: 320,
    height,
    right: 320,
    bottom: height,
    toJSON: () => ({}),
  };
}

function mockBox(el: HTMLElement, height: number): void {
  const rect = makeRect(height);
  const rects = {
    length: 1,
    0: rect,
    item: (index: number): DOMRect | null => (index === 0 ? rect : null),
    *[Symbol.iterator](): IterableIterator<DOMRect> {
      yield rect;
    },
  } as unknown as DOMRectList;
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue(rect);
  vi.spyOn(el, "getClientRects").mockReturnValue(rects);
  Object.defineProperty(el, "offsetHeight", { configurable: true, get: () => height });
}

async function flush(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    const pending = rafQueue.splice(0);
    for (const cb of pending) {
      cb(performance.now());
    }
    await Promise.resolve();
  }
}

function mountComposer(): { shell: HTMLElement; input: HTMLElement; run: HTMLElement } {
  document.body.innerHTML = `
    <div class="agent-chat__composer-shell">
      <div class="agent-chat__input"></div>
    </div>
    <div class="run-widget"></div>
  `;
  const shell = document.querySelector<HTMLElement>(".agent-chat__composer-shell");
  const input = document.querySelector<HTMLElement>(".agent-chat__input");
  const run = document.querySelector<HTMLElement>(".run-widget");
  if (!shell || !input || !run) {
    throw new Error("composer fixture failed to mount");
  }
  return { shell, input, run };
}

beforeEach(() => {
  rafQueue.length = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback): number => {
    rafQueue.push(cb);
    return rafQueue.length;
  });
  vi.stubGlobal("cancelAnimationFrame", (): void => {});
});

afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle?.dispose();
  }
  rafQueue.length = 0;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute(MODE_ATTR);
  document.body.innerHTML = "";
  delete globals()[GLOBAL_KEY];
});

describe("installComposerDock", () => {
  it("does not force composer layout on a session handoff with neither widget", async () => {
    const { input } = mountComposer();
    const measure = vi.spyOn(input, "getClientRects");
    install();
    window.dispatchEvent(new Event("pinkie:session-selected"));
    await flush();
    expect(measure).not.toHaveBeenCalled();
  });

  it("returns null and preserves a pre-existing global owned by someone else", () => {
    const existing = { owner: "other" };
    globals()[GLOBAL_KEY] = existing;

    const handle = install();

    expect(handle).toBeNull();
    expect(globals()[GLOBAL_KEY]).toBe(existing);
    expect(existing).toEqual({ owner: "other" });
  });

  it("returns null on a second install while the first is active, without mutating", () => {
    const first = install();
    expect(first).not.toBeNull();
    const published = globals()[GLOBAL_KEY];

    let second: DockHandle | undefined;
    expect(() => {
      second = install();
    }).not.toThrow();

    expect(second).toBeNull();
    expect(globals()[GLOBAL_KEY]).toBe(published);
    expect(Object.isFrozen(published)).toBe(true);
  });

  it("publishes a frozen { track, schedule } global and manages its lifecycle", () => {
    const first = install();
    expect(first).not.toBeNull();

    const api = readApi();
    expect(Object.isFrozen(api)).toBe(true);
    expect(typeof api.track).toBe("function");
    expect(typeof api.schedule).toBe("function");

    first?.dispose();
    expect(GLOBAL_KEY in window).toBe(false);

    const second = install();
    expect(second).not.toBeNull();
    expect(readApi()).not.toBe(api);

    const replacement = { owner: "other" };
    globals()[GLOBAL_KEY] = replacement;
    second?.dispose();
    expect(globals()[GLOBAL_KEY]).toBe(replacement);

    delete globals()[GLOBAL_KEY];
    const third = install();
    expect(third).not.toBeNull();
    expect(typeof readApi().track).toBe("function");
  });

  it("removes every window listener it added on dispose", () => {
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    const handle = install();
    expect(handle).not.toBeNull();

    for (const type of WINDOW_EVENTS) {
      const added = addSpy.mock.calls.filter(([eventType]) => eventType === type);
      expect(added.length, `listener added for ${type}`).toBeGreaterThan(0);
    }

    handle?.dispose();

    for (const type of WINDOW_EVENTS) {
      const added = addSpy.mock.calls.filter(([eventType]) => eventType === type);
      const removed = removeSpy.mock.calls.filter(([eventType]) => eventType === type);
      expect(removed.length, `listener removal balance for ${type}`).toBe(added.length);
      for (const [, listener] of added) {
        expect(
          removed.some(([, removedListener]) => removedListener === listener),
          `same listener removed for ${type}`,
        ).toBe(true);
      }
    }
  });

  it("reserves dock space for an active run widget and clears it in metre mode", async () => {
    const { shell, input, run } = mountComposer();
    mockBox(shell, 96);
    mockBox(input, 48);
    mockBox(run, 40);

    const handle = install();
    expect(handle).not.toBeNull();
    const api = readApi();

    api.track("run", run, true);
    api.schedule();
    await flush();

    expect(shell.style.getPropertyValue(DOCK_SPACE_VAR)).not.toBe("");
    expect(shell.hasAttribute(DOCK_ATTR)).toBe(true);

    document.documentElement.setAttribute(MODE_ATTR, "metre");
    window.dispatchEvent(new Event("laolao:modechange"));
    api.schedule();
    await flush();

    expect(shell.style.getPropertyValue(DOCK_SPACE_VAR)).toBe("");
    expect(shell.hasAttribute(DOCK_ATTR)).toBe(false);
  });

  it("counts a native in-flow run row once and shares the measured dock with work", async () => {
    const { shell, input } = mountComposer();
    document.querySelector(".run-widget")?.remove();
    shell.style.rowGap = "6px";
    const wrapper = document.createElement("div");
    wrapper.className = "pinkie-run-native-container";
    const run = document.createElement("section");
    run.className = "pk-run pinkie-run-native is-shown";
    const dot = document.createElement("button");
    dot.className = "pk-run__dot";
    dot.style.display = "grid";
    const body = document.createElement("div");
    body.className = "pk-run__body";
    run.append(dot, body);
    wrapper.append(run);
    shell.prepend(wrapper);
    mockBox(shell, 142);
    mockBox(input, 88);
    mockBox(wrapper, 34);
    mockBox(run, 34);
    mockBox(body, 101);

    const handle = install();
    expect(handle).not.toBeNull();
    const api = readApi();
    api.track("run", run, true);
    await flush();
    expect(shell.hasAttribute(DOCK_ATTR)).toBe(true);
    expect(shell.style.getPropertyValue(DOCK_SPACE_VAR)).toBe("6px");
    expect(run.dataset.layout).toBe("dot");
    expect(run.style.left).toBe("");
    expect(run.style.bottom).toBe("");
    expect(run.style.width).toBe("");

    run.classList.add("is-open");
    api.track("run", run, true);
    expect(shell.style.getPropertyValue(DOCK_SPACE_VAR)).toBe("113px");
    run.classList.remove("is-open");
    api.track("run", run, true);
    expect(shell.style.getPropertyValue(DOCK_SPACE_VAR)).toBe("6px");

    const work = document.createElement("div");
    const pill = document.createElement("button");
    pill.className = "pinkie-work__pill";
    work.append(pill);
    document.body.append(work);
    mockBox(work, 32);
    mockBox(pill, 32);
    api.track("work", work, true);
    expect(shell.style.getPropertyValue(DOCK_SPACE_VAR)).toBe("6px");
    run.classList.add("is-open");
    api.track("run", run, true);
    expect(shell.style.getPropertyValue(DOCK_SPACE_VAR)).toBe("151px");

    document.documentElement.setAttribute(MODE_ATTR, "metre");
    window.dispatchEvent(new Event("laolao:modechange"));
    await flush();
    expect(shell.style.getPropertyValue(DOCK_SPACE_VAR)).toBe("");
    expect(shell.hasAttribute(DOCK_ATTR)).toBe(false);
    expect(run.dataset.layout).toBeUndefined();
    expect(run.style.getPropertyValue("--pinkie-composer-dock-width")).toBe("");
  });

  it("treats a repeated dispose as a no-op", () => {
    const handle = install();
    expect(handle).not.toBeNull();

    expect(() => {
      handle?.dispose();
      handle?.dispose();
    }).not.toThrow();
    expect(GLOBAL_KEY in window).toBe(false);

    const next = install();
    expect(next).not.toBeNull();
  });
});
