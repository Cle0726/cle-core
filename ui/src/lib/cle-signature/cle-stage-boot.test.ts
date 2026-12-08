/* @vitest-environment jsdom */

// K6 cle-stage boot: live wiring of the C.le. step line (cle-signature family).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLE_STAGE_ATTACH_MS,
  CLE_STAGE_DEBUG_KEY,
  CLE_STAGE_GUARD_KEY,
  CLE_STAGE_THREE_ASSET,
  createLazyQuiet,
  createLazyToolKind,
  createLazyToolLabels,
  createThreeLoader,
  installCleStage,
  type CleStageTarget,
} from "./cle-stage-boot.ts";
import type { CleStageController } from "./stage-controller.ts";

const KEY = {
  toolKind: "__pinkieToolKind",
  toolLabels: "__pinkieToolLabels",
  quiet: "__pinkieQuiet",
  asset: "__pinkieAsset",
} as const;

const started: CleStageController[] = [];

function makeTarget(extra: Record<string, unknown> = {}): CleStageTarget {
  const events = new EventTarget();
  return {
    document,
    location: window.location,
    localStorage: null,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    ...extra,
  };
}

function boot(target: CleStageTarget): CleStageController | null {
  const controller = installCleStage(target, { importModule: vi.fn() });
  if (controller) {
    started.push(controller);
  }
  return controller;
}

const flushMutations = (): Promise<void> =>
  new Promise((resolve) => {
    queueMicrotask(resolve);
  });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
});

afterEach(() => {
  for (const controller of started.splice(0)) {
    controller.dispose();
  }
  vi.clearAllTimers();
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("installCleStage", () => {
  it("starts the controller, takes the shared guard and publishes it", () => {
    const target = makeTarget();
    const controller = boot(target);
    expect(controller).not.toBeNull();
    expect(controller!.started).toBe(true);
    expect(target[CLE_STAGE_GUARD_KEY]).toBe(true);
    expect((target.Pinkie as { cleStage: unknown }).cleStage).toBe(controller);
    const debug = target[CLE_STAGE_DEBUG_KEY] as Record<string, unknown>;
    expect(debug.run).toBe(controller!.run);
    expect(debug.steps).toBe(controller!.steps);
    expect(debug.space).toBeNull();
    expect(debug.args).toBe(controller!.args);
  });

  it("keeps an existing Pinkie namespace", () => {
    const pinkie = { other: 1 };
    const target = makeTarget({ Pinkie: pinkie });
    const controller = boot(target);
    expect(target.Pinkie).toBe(pinkie);
    expect(pinkie).toMatchObject({ other: 1, cleStage: controller });
  });

  it("stays inert when the legacy injection already owns the step line", () => {
    const target = makeTarget({ [CLE_STAGE_GUARD_KEY]: true });
    expect(boot(target)).toBeNull();
    expect(target.Pinkie).toBeUndefined();
    expect(target[CLE_STAGE_DEBUG_KEY]).toBeUndefined();
  });

  it("stays inert without a document, with a foreign Pinkie or a taken slot", () => {
    expect(boot({})).toBeNull();
    const foreign = makeTarget({ Pinkie: "legacy" });
    expect(boot(foreign)).toBeNull();
    expect(foreign[CLE_STAGE_GUARD_KEY]).toBeUndefined();
    const taken = { reload() {} };
    const owned = makeTarget({ Pinkie: { cleStage: taken } });
    expect(boot(owned)).toBeNull();
    expect((owned.Pinkie as { cleStage: unknown }).cleStage).toBe(taken);
  });

  it("boots once per target", () => {
    const target = makeTarget();
    const first = boot(target);
    expect(first).not.toBeNull();
    expect(boot(target)).toBeNull();
    expect((target.Pinkie as { cleStage: unknown }).cleStage).toBe(first);
  });

  it("watches the chat thread once it appears and schedules scans on changes", async () => {
    const target = makeTarget();
    const controller = boot(target)!;
    const schedule = vi.spyOn(controller, "schedule");

    const thread = document.createElement("div");
    thread.className = "chat-thread-inner";
    document.body.append(thread);
    vi.advanceTimersByTime(CLE_STAGE_ATTACH_MS + 10);
    expect(schedule).toHaveBeenCalledTimes(1);

    thread.append(document.createElement("section"));
    await flushMutations();
    expect(schedule).toHaveBeenCalledTimes(2);

    thread.setAttribute("data-live", "");
    await flushMutations();
    expect(schedule).toHaveBeenCalledTimes(3);

    thread.setAttribute("title", "ignored");
    await flushMutations();
    expect(schedule).toHaveBeenCalledTimes(3);

    (target.dispatchEvent as (event: Event) => boolean)(new Event("pagehide"));
    thread.append(document.createElement("section"));
    await flushMutations();
    expect(schedule).toHaveBeenCalledTimes(3);
  });
});

describe("lazy providers", () => {
  it("reads __pinkieToolKind at call time and leaves fallbacks when absent", () => {
    const target: CleStageTarget = {};
    const refiner = createLazyToolKind(target);
    expect(refiner.refine).toBeUndefined();
    expect(refiner.done).toBeUndefined();

    const provider = {
      prefix: "x:",
      refine(this: { prefix: string }, base: string) {
        return this.prefix + base;
      },
    };
    target[KEY.toolKind] = provider;
    expect(refiner.refine?.("read", "read")).toBe("x:read");
    expect(refiner.ofCommand).toBeUndefined();
  });

  it("follows __pinkieToolLabels replacements", () => {
    const target: CleStageTarget = {};
    const labels = createLazyToolLabels(target);
    expect(Object.keys(labels)).toEqual([]);
    target[KEY.toolLabels] = { web_search: "网页搜索" };
    expect(Object.keys(labels)).toEqual(["web_search"]);
    expect(labels.web_search).toBe("网页搜索");
    target[KEY.toolLabels] = { read: "读取" };
    expect(Object.keys(labels)).toEqual(["read"]);
    expect(labels.web_search).toBeUndefined();
  });

  it("delegates to __pinkieQuiet only when it is present", async () => {
    const target: CleStageTarget = {};
    const quiet = createLazyQuiet(target);
    const hooks = { suspend: vi.fn(), resume: vi.fn() };
    expect(quiet.register("cle-space", hooks)).toBeUndefined();
    expect(quiet.loadSignature?.()).toBeUndefined();

    const unsub = vi.fn();
    const register = vi.fn(() => unsub);
    const loadSignature = vi.fn(async () => undefined);
    target[KEY.quiet] = { register, loadSignature };
    expect(quiet.register("cle-space", hooks)).toBe(unsub);
    expect(register).toHaveBeenCalledWith("cle-space", hooks);
    await quiet.loadSignature?.();
    expect(loadSignature).toHaveBeenCalledTimes(1);
  });

  it("loads three.js from the shell's vendor asset only", async () => {
    const importModule = vi.fn(async () => ({ REVISION: "160" }));
    const target: CleStageTarget = {};
    const load = createThreeLoader(target, document, importModule);
    await expect(load()).resolves.toBeNull();
    expect(importModule).not.toHaveBeenCalled();

    target[KEY.asset] = (path: string) => `${path}?v=7`;
    const mod = await load();
    expect(mod).toHaveProperty("REVISION", "160");
    expect(importModule).toHaveBeenCalledWith(
      new URL(`${CLE_STAGE_THREE_ASSET}?v=7`, document.baseURI).href,
    );

    target[KEY.asset] = () => "";
    await expect(load()).resolves.toBeNull();
  });
});
