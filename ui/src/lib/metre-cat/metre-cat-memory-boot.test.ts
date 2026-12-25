// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatMemorySwitchMessage,
  installMetreCatMemory,
  isMetreSessionKey,
  startMetreCatMemory,
  type MetreCatMemoryTarget,
} from "./metre-cat-memory-boot.ts";

describe("metre-cat-memory-boot", () => {
  let runWrap: HTMLDivElement;
  let runBody: HTMLDivElement;

  beforeEach(() => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    runWrap = document.createElement("div");
    runWrap.className = "pk-run";
    runBody = document.createElement("div");
    runBody.className = "pk-run__body";
    runWrap.append(runBody);
    document.body.append(runWrap);
  });

  afterEach(() => {
    document.body.replaceChildren();
    document.documentElement.removeAttribute("data-laolao-mode");
    document.documentElement.removeAttribute("data-pinkie-reduce-motion");
    delete (window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie;
    Reflect.deleteProperty(window, "__pinkieMetreCat");
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    { app: undefined, system: true, flash: false },
    { app: undefined, system: false, flash: true },
    { app: false, system: true, flash: true },
    { app: true, system: false, flash: false },
  ])(
    "uses app motion $app before system $system for memory-chip flash",
    async ({ app, system, flash }) => {
      vi.stubGlobal("matchMedia", () => ({ matches: system }));
      vi.stubGlobal("__pinkieMotion", app === undefined ? undefined : { reduce: app });
      const rpc = vi.fn(async () => ({ ok: true, count: 1 }));
      const api = startMetreCatMemory(window as unknown as MetreCatMemoryTarget, { rpc });
      try {
        await api!.refresh("agent:metre:motion", true);
        const chip = runBody.querySelector(".pk-metre-mem");
        expect(chip).not.toBeNull();
        expect(chip!.classList.contains("is-flash")).toBe(flash);
      } finally {
        api!.dispose();
      }
    },
  );

  it("mounts the memory chip, queries pinkie.metre.memory via nativeRpc, and opens the 9-category popover", async () => {
    const request = vi.fn(async () => ({
      ok: true,
      count: 14,
      key: "proj-a",
      folder: "F:/Projects/demo",
      name: "demo",
      known: 3,
      byCategory: { overview: 4, commands: 6, pitfalls: 4 },
    }));
    (window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie = {
      nativeRpc: { request },
    };

    const api = startMetreCatMemory(window as unknown as MetreCatMemoryTarget);
    expect(api).not.toBeNull();
    expect(Object.isFrozen(api)).toBe(true);

    window.dispatchEvent(
      new CustomEvent("pinkie:run-view", {
        detail: { key: "agent:metre:s1", live: { active: true } },
      }),
    );
    await Promise.resolve();
    await Promise.resolve();

    expect(request).toHaveBeenCalledWith(
      "pinkie.metre.memory",
      { sessionKey: "agent:metre:s1", action: "stats" },
      8000,
    );
    const chip = runBody.querySelector<HTMLButtonElement>(".pk-metre-mem");
    expect(chip).not.toBeNull();
    expect(chip!.hidden).toBe(false);
    expect(chip!.textContent).toBe("◆ 14");
    expect(chip!.getAttribute("aria-label")).toBe("项目记忆 14 条");
    expect(chip!.classList.contains("is-flash")).toBe(true);

    chip!.click();
    const pop = document.body.querySelector<HTMLDivElement>(".pk-metre-pop");
    expect(pop).not.toBeNull();
    expect(pop!.hidden).toBe(false);
    expect(pop!.querySelector(".pk-metre-pop__head")?.textContent).toBe("现在用的是：demo");
    expect(pop!.querySelector(".pk-metre-pop__meta")?.textContent).toBe("14 条 · 了解了 3 / 9 类");
    expect(pop!.querySelectorAll(".pk-metre-known i")).toHaveLength(9);
    expect(pop!.querySelectorAll(".pk-metre-known i.is-on")).toHaveLength(3);

    // Outside click dismisses popover.
    document.body.click();
    expect(pop!.hidden).toBe(true);

    api!.dispose();
    expect(document.querySelector(".pk-metre-mem")).toBeNull();
    expect(document.querySelector(".pk-metre-pop")).toBeNull();
  });

  it("does not show cached stats on a run body mounted after the original run-view until the next refresh", async () => {
    let complete!: (reply: { ok: true; count: number }) => void;
    const rpc = vi.fn(
      () =>
        new Promise<{ ok: true; count: number }>((resolve) => {
          complete = resolve;
        }),
    );
    runWrap.remove();
    const api = startMetreCatMemory(window as unknown as MetreCatMemoryTarget, { rpc });
    const run = (active: boolean) =>
      window.dispatchEvent(
        new CustomEvent("pinkie:run-view", {
          detail: { key: "agent:metre:s1", live: { active } },
        }),
      );
    try {
      run(true);
      expect(rpc).toHaveBeenCalledTimes(1);
      document.body.append(runWrap);
      complete({ ok: true, count: 7 });
      await Promise.resolve();
      await Promise.resolve();
      expect(api!.getMemory().count).toBe(7);
      expect(runBody.querySelector(".pk-metre-mem")).toBeNull();

      run(true);
      const chip = runBody.querySelector<HTMLButtonElement>(".pk-metre-mem");
      expect(chip?.hidden).toBe(true);
      expect(rpc).toHaveBeenCalledTimes(1);
      run(false);
      expect(rpc).toHaveBeenCalledTimes(2);
      complete({ ok: true, count: 8 });
      await Promise.resolve();
      await Promise.resolve();
      expect(chip?.hidden).toBe(false);
      expect(chip?.textContent).toBe("◆ 8");
    } finally {
      api!.dispose();
    }
  });

  it("keeps a replaced run body's chip hidden until refreshed and does not reveal cached stats on mode change", async () => {
    const rpc = vi.fn(async () => ({ ok: true, count: 7 }));
    const api = startMetreCatMemory(window as unknown as MetreCatMemoryTarget, { rpc });
    const run = (active: boolean) =>
      window.dispatchEvent(
        new CustomEvent("pinkie:run-view", {
          detail: { key: "agent:metre:s1", live: { active } },
        }),
      );
    try {
      run(true);
      await Promise.resolve();
      await Promise.resolve();
      const oldChip = runBody.querySelector<HTMLButtonElement>(".pk-metre-mem");
      expect(oldChip?.hidden).toBe(false);

      const replacement = runBody.cloneNode(false) as HTMLDivElement;
      runBody.replaceWith(replacement);
      document.documentElement.setAttribute("data-laolao-mode", "chat");
      window.dispatchEvent(new Event("laolao:modechange"));
      document.documentElement.setAttribute("data-laolao-mode", "metre");
      window.dispatchEvent(new Event("laolao:modechange"));
      expect(replacement.querySelector(".pk-metre-mem")).toBeNull();

      run(true);
      const chip = replacement.querySelector<HTMLButtonElement>(".pk-metre-mem");
      expect(chip).not.toBe(oldChip);
      expect(chip?.hidden).toBe(true);
      expect(rpc).toHaveBeenCalledTimes(1);
      run(false);
      await Promise.resolve();
      await Promise.resolve();
      expect(chip?.hidden).toBe(false);
      expect(chip?.textContent).toBe("◆ 7");
      expect(rpc).toHaveBeenCalledTimes(2);
    } finally {
      api!.dispose();
    }
  });

  it("announces folder switches and refreshes on metre_memory tool results", async () => {
    vi.useFakeTimers();
    let reply = {
      ok: true,
      count: 5,
      key: "proj-a",
      folder: "/work/a",
      name: "项目A",
      known: 1,
      byCategory: { overview: 5 },
    };
    const rpc = vi.fn(async () => reply);

    const api = startMetreCatMemory(window as unknown as MetreCatMemoryTarget, { rpc });
    await api!.refresh("agent:metre:s2", false);
    expect(runBody.querySelector(".pk-metre-mem")?.textContent).toBe("◆ 5");

    reply = {
      ok: true,
      count: 2,
      key: "proj-b",
      folder: "/work/b",
      name: "项目B",
      known: 1,
      byCategory: { commands: 2 },
    };
    window.dispatchEvent(
      new CustomEvent("pinkie:gateway-event", {
        detail: { payload: { stream: "tool", data: { phase: "result", name: "metre_memory" } } },
      }),
    );
    await Promise.resolve();
    await Promise.resolve();

    const note = runWrap.querySelector<HTMLDivElement>(".pk-metre-switch");
    expect(note).not.toBeNull();
    expect(note!.getAttribute("role")).toBe("status");
    expect(note!.textContent).toBe(
      formatMemorySwitchMessage({ name: "项目B", folder: "/work/b" }, 5),
    );

    vi.advanceTimersByTime(3100);
    expect(note!.classList.contains("is-out")).toBe(true);
    vi.advanceTimersByTime(600);
    expect(runWrap.querySelector(".pk-metre-switch")).toBeNull();

    api!.dispose();
  });

  it("stays inert when legacy __pinkieMetreCat or an existing .pk-metre-mem owns the chip", () => {
    Reflect.set(window, "__pinkieMetreCat", { state: "idle" });
    expect(startMetreCatMemory(window as unknown as MetreCatMemoryTarget)).toBeNull();
    Reflect.deleteProperty(window, "__pinkieMetreCat");

    const foreign = document.createElement("button");
    foreign.className = "pk-metre-mem";
    runBody.append(foreign);
    expect(startMetreCatMemory(window as unknown as MetreCatMemoryTarget)).toBeNull();
  });

  it("defers installation until DOMContentLoaded when readyState is interactive and guards non-metre keys", () => {
    expect(isMetreSessionKey("agent:metre:abc")).toBe(true);
    expect(isMetreSessionKey("agent:main:abc")).toBe(false);

    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const dispose = installMetreCatMemory(window as unknown as MetreCatMemoryTarget);
    expect(
      (window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie?.metreCatMemory,
    ).toBeUndefined();
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(
      (window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie?.metreCatMemory,
    ).toBeDefined();
    dispose();
    expect(
      (window as unknown as { Pinkie?: Record<string, unknown> }).Pinkie?.metreCatMemory,
    ).toBeUndefined();
  });
});
