import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installComposerDock } from "../../lib/composer-extensions/composer-dock-boot.ts";
import { createRunStatusPlacement } from "./run-status-layout.ts";

const DOCK_SPACE = "--pinkie-composer-dock-space";
const DOCK_MARKER = "data-pinkie-composer-dock";
const METRE_SPACE = "--metre-run-space";
const MODE = "data-laolao-mode";
const HOST_KEY = "__pinkieComposerDock";
const frames = new Map<number, FrameRequestCallback>();
let nextFrame = 0;
const host = window as unknown as Window & Record<string, unknown>;
let previousDock: unknown;
let previousMode: string | null;
let previousMetreSpace = "";
let previousMetrePriority = "";
let previousMetreShown = false;
const destroy: Array<() => void> = [];

function box(element: HTMLElement, rect: () => DOMRect) {
  vi.spyOn(element, "getBoundingClientRect").mockImplementation(rect);
  vi.spyOn(element, "getClientRects").mockImplementation(() => {
    const value = rect();
    const visible = element.isConnected && !element.hidden && value.width > 0 && value.height > 0;
    return {
      length: visible ? 1 : 0,
      item: (index: number) => (visible && index === 0 ? value : null),
      ...(visible ? { 0: value } : {}),
      *[Symbol.iterator]() {
        if (visible) {
          yield value;
        }
      },
    } as DOMRectList;
  });
  Object.defineProperties(element, {
    offsetWidth: { configurable: true, get: () => rect().width },
    offsetHeight: { configurable: true, get: () => rect().height },
    clientWidth: { configurable: true, get: () => rect().width },
  });
}

async function flush() {
  // A real animation frame never runs before the current microtask queue.
  await Promise.resolve();
  for (let round = 0; round < 5; round += 1) {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) {
      callback(performance.now());
    }
    await Promise.resolve();
  }
}

function composer(active = true) {
  // A foreign namespace avoids upgrading the fixture to the app's real
  // custom element when the unit worker previously imported ChatPane.
  const pane = document.createElementNS(
    "urn:run-status-layout",
    "openclaw-chat-pane",
  ) as Element & {
    active: boolean;
  };
  pane.active = active;
  const shell = document.createElement("div");
  shell.className = "agent-chat__composer-shell";
  shell.style.cssText = "display:grid;row-gap:6px;width:320px";
  const wrapper = document.createElement("div");
  wrapper.className = "pinkie-run-native-container";
  const section = document.createElement("section");
  section.className = "pk-run pinkie-run-native is-shown";
  const body = document.createElement("div");
  body.className = "pk-run__body";
  const dot = document.createElement("button");
  dot.className = "pk-run__dot";
  dot.style.display = "grid";
  section.append(dot, body);
  wrapper.append(section);
  const input = document.createElement("div");
  input.className = "agent-chat__input";
  shell.append(wrapper, input);
  pane.append(shell);
  document.body.append(pane);
  destroy.push(() => pane.remove());
  const padding = () => Number.parseFloat(shell.style.getPropertyValue(DOCK_SPACE)) || 0;
  // Geometry mirrors the actual 34px native grid row plus the 6px grid gap.
  // A fixed/out-of-flow native row would instead contribute no grid height.
  const flow = () =>
    wrapper.hidden ||
    !section.isConnected ||
    wrapper.style.position === "fixed" ||
    section.style.position === "fixed"
      ? 0
      : 40;
  const rowHeight = () => (flow() ? 34 : 0);
  const inputTop = () => 440 + padding() + flow();
  box(shell, () => new DOMRect(120, 440, 320, padding() + flow() + 80));
  box(wrapper, () => new DOMRect(120, 440 + padding(), 320, rowHeight()));
  box(section, () => new DOMRect(120, 440 + padding(), 320, 34));
  box(body, () => new DOMRect(120, 333 + padding(), 320, 101));
  box(dot, () => new DOMRect(120, 440 + padding(), 34, 34));
  box(input, () => new DOMRect(120, inputTop(), 320, 80));
  return { pane, shell, wrapper, section, body, dot, input, padding, flow };
}

function lease() {
  const provider = {};
  let visible = true;
  let owns = true;
  const dock = installComposerDock();
  expect(dock).not.toBeNull();
  destroy.push(() => dock?.dispose());
  const placement = createRunStatusPlacement(
    host,
    () => (visible ? provider : undefined),
    () => owns,
  );
  destroy.push(() => placement.dispose());
  return {
    dock: dock!,
    placement,
    setVisible: (value: boolean) => {
      visible = value;
      placement.sync();
    },
    setOwner: (value: boolean) => {
      owns = value;
      placement.sync();
    },
  };
}

beforeEach(() => {
  previousDock = host[HOST_KEY];
  delete host[HOST_KEY];
  previousMode = document.documentElement.getAttribute(MODE);
  previousMetreSpace = document.documentElement.style.getPropertyValue(METRE_SPACE);
  previousMetrePriority = document.documentElement.style.getPropertyPriority(METRE_SPACE);
  previousMetreShown = document.documentElement.classList.contains("pk-run-on");
  document.documentElement.style.removeProperty(METRE_SPACE);
  document.documentElement.classList.remove("pk-run-on");
  document.documentElement.setAttribute(MODE, "chat");
  frames.clear();
  nextFrame = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    const id = ++nextFrame;
    frames.set(id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const computed = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
    // jsdom cannot inherit CSS through a foreign-namespace pane. The two
    // layout metrics here are the fixture's explicit inline geometry; all
    // unrelated computed style reads retain the real implementation.
    if (
      element.closest("openclaw-chat-pane")?.namespaceURI === "urn:run-status-layout" &&
      (element.classList.contains("agent-chat__composer-shell") ||
        element.classList.contains("pk-run__dot"))
    ) {
      return (element as HTMLElement).style;
    }
    return computed(element, pseudo);
  });
});

afterEach(() => {
  for (const dispose of destroy.splice(0).toReversed()) {
    dispose();
  }
  frames.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (previousDock === undefined) {
    delete host[HOST_KEY];
  } else {
    host[HOST_KEY] = previousDock;
  }
  if (previousMode === null) {
    document.documentElement.removeAttribute(MODE);
  } else {
    document.documentElement.setAttribute(MODE, previousMode);
  }
  if (previousMetreSpace) {
    document.documentElement.style.setProperty(
      METRE_SPACE,
      previousMetreSpace,
      previousMetrePriority,
    );
  } else {
    document.documentElement.style.removeProperty(METRE_SPACE);
  }
  document.documentElement.classList.toggle("pk-run-on", previousMetreShown);
});

describe("native run-status placement shares the real composer dock", () => {
  it("reserves exactly one collapsed and expanded row and releases it on hide and route change", async () => {
    const fixture = composer();
    const { placement, setVisible } = lease();
    placement.sync();
    await flush();
    expect(fixture.shell.hasAttribute(DOCK_MARKER)).toBe(true);
    expect(fixture.padding() + fixture.flow()).toBe(46);

    fixture.section.classList.add("is-open");
    window.dispatchEvent(new Event("resize"));
    await flush();
    expect(fixture.padding() + fixture.flow()).toBe(153);

    fixture.section.classList.remove("is-open");
    window.dispatchEvent(new Event("resize"));
    await flush();
    expect(fixture.padding() + fixture.flow()).toBe(46);

    fixture.wrapper.hidden = true;
    setVisible(false);
    await flush();
    expect(fixture.shell.hasAttribute(DOCK_MARKER)).toBe(false);
    expect(fixture.shell.style.getPropertyValue(DOCK_SPACE)).toBe("");

    fixture.wrapper.hidden = false;
    setVisible(true);
    await flush();
    expect(fixture.shell.hasAttribute(DOCK_MARKER)).toBe(true);
    fixture.pane.remove();
    placement.dispose();
    await flush();
    expect(fixture.shell.hasAttribute(DOCK_MARKER)).toBe(false);
    expect(fixture.shell.style.getPropertyValue(DOCK_SPACE)).toBe("");
  });

  it("releases the non-Metre lease and preserves the existing Metre placement on mode changes", async () => {
    const fixture = composer();
    const { placement } = lease();
    placement.sync();
    await flush();
    expect(fixture.shell.hasAttribute(DOCK_MARKER)).toBe(true);
    document.documentElement.setAttribute(MODE, "metre");
    window.dispatchEvent(new Event("laolao:modechange"));
    await flush();
    expect(fixture.shell.hasAttribute(DOCK_MARKER)).toBe(false);
    expect(fixture.shell.style.getPropertyValue(DOCK_SPACE)).toBe("");
    expect(document.documentElement.style.getPropertyValue(METRE_SPACE)).toBe(
      `${Math.ceil(window.innerHeight - fixture.input.getBoundingClientRect().top + 78)}px`,
    );
    expect(document.documentElement.classList.contains("pk-run-on")).toBe(false);
    document.documentElement.setAttribute(MODE, "chat");
    window.dispatchEvent(new Event("laolao:modechange"));
    await flush();
    expect(document.documentElement.style.getPropertyValue(METRE_SPACE)).toBe("");
    expect(fixture.shell.hasAttribute(DOCK_MARKER)).toBe(true);
    expect(fixture.padding() + fixture.flow()).toBe(46);
  });

  it("does not claim the global dock for two visible composer panes or an inactive pane", async () => {
    const left = composer();
    const right = composer(false);
    const { placement } = lease();
    placement.sync();
    await flush();
    expect(left.shell.hasAttribute(DOCK_MARKER)).toBe(false);
    expect(right.shell.hasAttribute(DOCK_MARKER)).toBe(false);
    expect(left.wrapper.hidden).toBe(false);
    expect(right.wrapper.hidden).toBe(false);
    right.pane.remove();
    window.dispatchEvent(new Event("resize"));
    await flush();
    expect(left.shell.hasAttribute(DOCK_MARKER)).toBe(true);
    expect(left.padding() + left.flow()).toBe(46);
    left.pane.active = false;
    window.dispatchEvent(new Event("resize"));
    await flush();
    expect(left.shell.hasAttribute(DOCK_MARKER)).toBe(false);
    expect(left.shell.style.getPropertyValue(DOCK_SPACE)).toBe("");
  });

  it("retains the independent work clearance when the native run ends", async () => {
    const fixture = composer();
    const { dock, placement, setVisible } = lease();
    placement.sync();
    await flush();
    expect(fixture.shell.hasAttribute(DOCK_MARKER)).toBe(true);
    const work = document.createElement("section");
    work.innerHTML = '<div class="pinkie-work__pill"></div>';
    document.body.append(work);
    destroy.push(() => work.remove());
    box(work, () => new DOMRect(120, 410, 100, 24));
    box(work.firstElementChild as HTMLElement, () => new DOMRect(120, 410, 100, 24));
    dock.publicApi.track("work", work, true);
    expect(fixture.padding() + fixture.flow()).toBe(46);
    fixture.wrapper.hidden = true;
    setVisible(false);
    await flush();
    expect(fixture.shell.hasAttribute(DOCK_MARKER)).toBe(true);
    expect(fixture.padding()).toBe(36);
    dock.publicApi.track("work", null, true);
    expect(fixture.shell.hasAttribute(DOCK_MARKER)).toBe(false);
    expect(fixture.shell.style.getPropertyValue(DOCK_SPACE)).toBe("");
  });

  it("does not claim a foreign dock facade that replaces the published API before the first frame", async () => {
    const fixture = composer();
    const { placement } = lease();
    const foreign = { track: vi.fn(), schedule: vi.fn() };
    // Simulate an external owner replacing the facade in the same synchronous
    // turn. Its own layout state must not be touched by the old controller.
    host[HOST_KEY] = foreign;
    fixture.shell.setAttribute(DOCK_MARKER, "");
    fixture.shell.style.setProperty(DOCK_SPACE, "444px");
    placement.sync();
    await flush();
    expect(host[HOST_KEY]).toBe(foreign);
    expect(fixture.padding()).toBe(444);
    expect(foreign.track).not.toHaveBeenCalled();
    expect(foreign.schedule).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("resize"));
    await flush();
    expect(fixture.padding()).toBe(444);
    expect(fixture.shell.hasAttribute(DOCK_MARKER)).toBe(true);
    placement.dispose();
    await flush();
    expect(fixture.padding()).toBe(444);
    expect(fixture.shell.hasAttribute(DOCK_MARKER)).toBe(true);
  });

  it("does not erase a replacement run owner or the independent work slot on release", async () => {
    const fixture = composer();
    const { dock, placement, setOwner, setVisible } = lease();
    placement.sync();
    await flush();
    expect(fixture.shell.hasAttribute(DOCK_MARKER)).toBe(true);
    const foreign = document.createElement("section");
    foreign.className = "pk-run is-shown";
    foreign.dataset.layout = "bar";
    document.body.append(foreign);
    destroy.push(() => foreign.remove());
    box(foreign, () => new DOMRect(120, 400, 320, 44));
    fixture.wrapper.hidden = true;
    dock.publicApi.track("run", foreign, true);
    setOwner(false);
    placement.dispose();
    await flush();
    expect(fixture.shell.hasAttribute(DOCK_MARKER)).toBe(true);
    expect(fixture.padding()).toBe(56);
    expect(foreign.style.bottom).not.toBe("");
    dock.publicApi.track("run", null, true);
    const work = document.createElement("section");
    work.innerHTML = '<div class="pinkie-work__pill"></div>';
    document.body.append(work);
    destroy.push(() => work.remove());
    box(work, () => new DOMRect(120, 410, 100, 24));
    box(work.firstElementChild as HTMLElement, () => new DOMRect(120, 410, 100, 24));
    dock.publicApi.track("work", work, true);
    setVisible(false);
    await flush();
    expect(fixture.shell.hasAttribute(DOCK_MARKER)).toBe(true);
    expect(fixture.padding()).toBe(36);
  });
});
