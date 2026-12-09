/* @vitest-environment jsdom */

// K6 cle-stage boot: wiring contract replacing laolao-cle-stage.js + laolao-cle-space.js.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installCleStage, liveLabels, liveRefiner, type CleStageTarget } from "./cle-stage-boot.ts";
import type { CleStageController } from "./stage-controller.ts";

const LEGACY_KEY = "__laolaoCleStage";
const BRIDGE_KEY = "__cleStage";
const TOOL_KIND_KEY = "__pinkieToolKind";
const TOOL_LABELS_KEY = "__pinkieToolLabels";

let installed: CleStageController | null = null;

function makeTarget(extra: Record<string, unknown> = {}): CleStageTarget {
  // Own EventTarget: listeners (pagehide) must not pile up on the shared jsdom window.
  const events = new EventTarget();
  return {
    document,
    localStorage: window.localStorage,
    devicePixelRatio: 1,
    matchMedia: (query: string) =>
      ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as never,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    ...extra,
  } as CleStageTarget;
}

function install(target: CleStageTarget, loadThree = vi.fn(() => null)): CleStageController | null {
  installed = installCleStage(target, { loadThree });
  return installed;
}

/** .chat-thread-inner > .chat-group.chat-group--process > details.pinkie-process > summary. */
function mountProcessCard(): HTMLElement {
  const thread = document.createElement("div");
  thread.className = "chat-thread-inner";
  const group = document.createElement("div");
  group.className = "chat-group chat-group--process";
  const details = document.createElement("details");
  details.className = "pinkie-process";
  const summary = document.createElement("summary");
  summary.className = "pinkie-process__summary";
  const meta = document.createElement("span");
  meta.className = "pinkie-process__meta";
  meta.textContent = "用了 2 个工具";
  summary.append(meta);
  details.append(summary);
  group.append(details);
  thread.append(group);
  document.body.append(thread);
  return details;
}

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(() => {
  installed?.dispose();
  installed = null;
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-cle-live");
});

describe("installCleStage", () => {
  it("is inert without a document", () => {
    expect(installCleStage({} as CleStageTarget)).toBeNull();
  });

  it("stays inert when the legacy injection already owns __laolaoCleStage", () => {
    const target = makeTarget({ __laolaoCleStage: true });
    expect(install(target)).toBeNull();
    expect(Object.hasOwn(target, "__cleStage")).toBe(false);
  });

  it("claims the legacy guard so a later copy (or second install) stays inert", () => {
    const target = makeTarget();
    const controller = install(target);
    expect(controller).not.toBeNull();
    expect(controller?.started).toBe(true);
    expect(target[LEGACY_KEY]).toBe(true);
    expect(installCleStage(target)).toBeNull();
  });

  it("publishes a frozen read-only __cleStage bridge onto the controller state", () => {
    const target = makeTarget();
    const controller = install(target);
    const bridge = target[BRIDGE_KEY] as Record<string, unknown>;
    expect(Object.isFrozen(bridge)).toBe(true);
    expect(Object.keys(bridge).toSorted()).toEqual(["args", "run", "space", "steps"]);
    expect(bridge.run).toBe(controller?.run);
    expect(bridge.steps).toBe(controller?.steps);
    expect(bridge.space).toBeNull();
  });

  it("does not load three.js at install time", () => {
    const loadThree = vi.fn(() => null);
    install(makeTarget(), loadThree);
    expect(loadThree).not.toHaveBeenCalled();
  });

  it("decorates existing process cards with the static signature glyph and status line", () => {
    const details = mountProcessCard();
    install(makeTarget());
    const summary = details.querySelector(".pinkie-process__summary");
    expect(summary?.querySelector(":scope > .cle-glyph")).not.toBeNull();
    expect(summary?.querySelector(":scope > .cle-status")).not.toBeNull();
    expect(details.hasAttribute("data-cle-run")).toBe(false);
  });

  it("watches .chat-thread-inner through Pinkie.domWatch and polls to re-attach", () => {
    mountProcessCard();
    const watch = vi.fn();
    const disconnect = vi.fn();
    let callback: MutationCallback | null = null;
    const poll = vi.fn();
    const target = makeTarget({
      Pinkie: {
        domWatch: {
          createObserver: (cb: MutationCallback) => {
            callback = cb;
            return { watch, disconnect };
          },
          poll,
        },
      },
    });
    const controller = install(target);
    expect(watch).toHaveBeenCalledTimes(1);
    expect(watch.mock.calls[0]?.[0]).toBe(document.querySelector(".chat-thread-inner"));
    expect(watch.mock.calls[0]?.[1]).toMatchObject({
      childList: true,
      attributeFilter: ["data-live", "class"],
    });
    expect(poll).toHaveBeenCalledWith(expect.any(Function), 300);

    // The observer callback reads controller.schedule at call time, so the spy sees it.
    const schedule = vi.spyOn(controller as CleStageController, "schedule");
    expect(callback).not.toBeNull();
    (callback as unknown as MutationCallback)([], {} as MutationObserver);
    expect(schedule).toHaveBeenCalledTimes(1);
    schedule.mockRestore();

    // Same host on the next poll tick: no re-watch. A swapped thread: disconnect + re-watch.
    const attach = poll.mock.calls[0]?.[0] as () => void;
    attach();
    expect(watch).toHaveBeenCalledTimes(1);
    document.body.innerHTML = "";
    mountProcessCard();
    attach();
    expect(disconnect).toHaveBeenCalled();
    expect(watch).toHaveBeenCalledTimes(2);
  });

  it("dispose() stops the re-attach poll and disconnects the thread observer", () => {
    mountProcessCard();
    const disconnect = vi.fn();
    const stop = vi.fn();
    const target = makeTarget({
      Pinkie: {
        domWatch: {
          createObserver: () => ({ watch: vi.fn(), disconnect }),
          poll: vi.fn(() => ({ stop })),
        },
      },
    });
    const controller = install(target) as CleStageController;
    disconnect.mockClear();
    controller.dispose();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(controller.disposed).toBe(true);
  });

  it("looks up __pinkieQuiet at call time and registers the cle-space hooks", () => {
    const register = vi.fn();
    const target = makeTarget({ __pinkieQuiet: { register } });
    install(target);
    expect(register).toHaveBeenCalledWith(
      "cle-space",
      expect.objectContaining({ suspend: expect.any(Function) }),
    );
  });
});

describe("live window lookups", () => {
  it("liveRefiner resolves window.__pinkieToolKind on every access", () => {
    const target = makeTarget();
    const refiner = liveRefiner(target);
    expect(refiner.refine).toBeUndefined();
    target[TOOL_KIND_KEY] = {
      refine: (base: string) => `${base}!`,
      done: (kind: string, what?: string) => `${kind}:${what ?? ""}`,
    };
    expect(refiner.refine?.("write", "write")).toBe("write!");
    expect(refiner.done?.("git", "main")).toBe("git:main");
    expect(refiner.ing).toBeUndefined();
  });

  it("liveLabels reads window.__pinkieToolLabels through keys and lookups", () => {
    const target = makeTarget();
    const labels = liveLabels(target);
    expect(Object.keys(labels)).toEqual([]);
    target[TOOL_LABELS_KEY] = { exec: "执行命令", read: "读取文件" };
    expect(Object.keys(labels)).toEqual(["exec", "read"]);
    expect(labels.exec).toBe("执行命令");
    expect(labels.missing).toBeUndefined();
  });
});
