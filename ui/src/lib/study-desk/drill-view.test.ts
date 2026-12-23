/* @vitest-environment jsdom */

// N15 study-desk-drill wiring: the native host registers "drill" and mounts the pure player.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DRILL_FIXTURES } from "../study-desk-views/drill.js";
import { createDrillViewSpec, type DrillViewDeps } from "./drill-view.ts";
import { createDeskKit, createStudyDeskController } from "./index.ts";
import type { StudyDeskViewHandle } from "./types.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

const reducedMotion = { reduced: true } as const;

// vitest runs with isolate: false, so every destroy/dispose goes through this queue and
// runs even when an assertion fails mid-test.
const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length) {
    try {
      cleanups.pop()?.();
    } catch {
      // best-effort cleanup
    }
  }
  document.body.innerHTML = "";
  delete document.documentElement.dataset.pinkieStudyDesk;
  document.documentElement.removeAttribute("data-pinkie-desk-preview");
  document.documentElement.removeAttribute("data-pinkie-desk-entry");
  vi.restoreAllMocks();
});

const mockRequest = () =>
  vi.fn<
    (
      method: string,
      params?: Record<string, unknown>,
      timeout?: number,
    ) => Promise<Record<string, unknown>>
  >(async () => ({}));

function makeDesk(gwRequest = mockRequest()) {
  document.documentElement.setAttribute("data-pinkie-desk-preview", "1");
  const desk = createStudyDeskController({
    gwRequest: gwRequest as never,
    getSessionKey: () => "agent:learning:main",
    deskKit: () => createDeskKit(),
    motion: reducedMotion,
    randomId: () => "33333333-3333-4333-8333-333333333333",
  });
  cleanups.push(() => desk.destroy());
  desk.reconcile();
  return { desk, gwRequest };
}

function mountSpec(deps: DrillViewDeps) {
  const spec = createDrillViewSpec(deps);
  cleanups.push(() => spec.dispose());
  const host = document.createElement("section");
  document.body.append(host);
  const state: Record<string, unknown> = {
    drillRoute: { demo: true, auto: false, items: [structuredClone(DRILL_FIXTURES.choice)] },
  };
  const handle = spec.mount(host, {
    request: (async () => ({})) as never,
    sessionKey: "k",
    go: vi.fn(),
    pane: { state },
    motion: reducedMotion,
  }) as StudyDeskViewHandle;
  cleanups.push(() => handle.unmount?.());
  return { spec, host, state, handle };
}

const digit = () => new KeyboardEvent("keydown", { key: "1", cancelable: true });

describe("N15 study-desk drill wiring", () => {
  it("registers the drill view and mounts the player from the route handed to go()", async () => {
    const globalsBefore = Object.keys(window).filter((k) => k.startsWith("__"));
    const { desk } = makeDesk();
    desk.go("drill", { demo: true, auto: false, items: [structuredClone(DRILL_FIXTURES.choice)] });
    await vi.waitFor(() =>
      expect(document.querySelector(".pk-drill .pk-drill-stem")?.textContent).toContain("do-while"),
    );
    expect(document.querySelector('[data-view="drill"]')).not.toBeNull();
    expect(Object.keys(window).filter((k) => k.startsWith("__"))).toEqual(globalsBefore);
    desk.destroy();
    expect(document.querySelector(".pk-drill")).toBeNull();
  });

  it("attaches the late-mounted compatible game arena on each drill visit", async () => {
    const { desk } = makeDesk();
    const key = "__pinkieGameBattle";
    const previous = Object.getOwnPropertyDescriptor(window, key);
    const detach = vi.fn();
    const attach = vi.fn((root: HTMLElement, opts: { top: HTMLElement }) => {
      root.dataset.battle = "1";
      const arena = document.createElement("div");
      arena.className = "pkb-arena";
      opts.top.append(arena);
      return { detach };
    });
    // Game battle boot follows desk boot; lookup must be deferred to the actual visit.
    Object.defineProperty(window, key, { value: { attach }, configurable: true });
    cleanups.push(() => {
      if (previous) {
        Object.defineProperty(window, key, previous);
      } else {
        Reflect.deleteProperty(window, key);
      }
    });
    desk.go("drill", { demo: true, auto: false, items: [structuredClone(DRILL_FIXTURES.choice)] });
    await vi.waitFor(() => expect(document.querySelector(".pk-drill .pkb-arena")).not.toBeNull());
    expect(attach).toHaveBeenCalledTimes(1);
    desk.go("today");
    expect(detach).toHaveBeenCalledTimes(1);
    desk.go("drill", { demo: true, auto: false, items: [structuredClone(DRILL_FIXTURES.choice)] });
    await vi.waitFor(() => expect(attach).toHaveBeenCalledTimes(2));
    expect(document.querySelectorAll(".pkb-arena")).toHaveLength(1);
  });

  it("opens a vocab session through the desk request function", async () => {
    const gw = mockRequest();
    makeDesk(gw).desk.go("drill", { source: "vocab", scope: { kind: "due" } });
    await vi.waitFor(() =>
      expect(gw.mock.calls.some(([method]) => method === "pinkie.learning.drill.session")).toBe(
        true,
      ),
    );
    const methods = gw.mock.calls.map(([method]) => method);
    expect(methods.indexOf("pinkie.learning.drill.settings.get")).toBeLessThan(
      methods.indexOf("pinkie.learning.drill.session"),
    );
    const session = gw.mock.calls.find(([method]) => method === "pinkie.learning.drill.session");
    expect(session?.[1]).toMatchObject({ source: "vocab", scope: { kind: "due" }, size: 10 });
  });

  it("leaves the view cleanly when the pane moves away", async () => {
    const { desk } = makeDesk();
    desk.go("drill", { demo: true, auto: false, items: [structuredClone(DRILL_FIXTURES.choice)] });
    await vi.waitFor(() => expect(document.querySelector(".pk-drill")).not.toBeNull());
    desk.go("today");
    expect(document.querySelector(".pk-drill")).toBeNull();
  });

  it("paints the Pinkie sticker from the host's sticker helper", async () => {
    const { desk } = makeDesk();
    desk.go("drill", { demo: true, auto: false, items: [structuredClone(DRILL_FIXTURES.choice)] });
    await vi.waitFor(() => expect(document.querySelector(".pk-drill-sticker")).not.toBeNull());
    const img = document.querySelector<HTMLImageElement>(".pk-drill-sticker img.pk-sticker");
    expect(img?.getAttribute("src")).toMatch(/^\/study-desk\/stickers\/[a-z0-9-]+\.webp$/u);
  });

  it("createDrillViewSpec hands getStickerSrc to the reward controller", () => {
    const getStickerSrc = vi.fn((name: string) => `/s/${name}.webp`);
    const { host } = mountSpec({ getStickerSrc });
    expect(getStickerSrc).toHaveBeenCalled();
    const src = host.querySelector(".pk-drill-sticker img.pk-sticker")?.getAttribute("src");
    expect(src).toBe(`/s/${getStickerSrc.mock.calls[0]?.[0]}.webp`);
  });

  it("paints no sticker box when no sticker source is wired", () => {
    const { host } = mountSpec({});
    expect(host.querySelector(".pk-drill-sticker")).not.toBeNull();
    expect(host.querySelector(".pk-drill-sticker img")).toBeNull();
  });

  it("createDrillViewSpec adapts focus, back label and model picker without globals", () => {
    const openBuiltinModel = vi.fn();
    const { spec, host, state } = mountSpec({
      isFocused: () => false,
      backName: (dest) => `回${dest}`,
      openBuiltinModel,
    });
    expect(spec.title).toBe("背一背");
    expect(host.classList.contains("pk-drill")).toBe(true);
    expect(state.drillRoute).toBeNull();
  });

  it("forwards keydown to the player only while the pane is focused", async () => {
    let focused = true;
    const { host, handle } = mountSpec({ isFocused: () => focused });
    await vi.waitFor(() =>
      expect(host.querySelector(".pk-drill-stem")?.textContent).toContain("do-while"),
    );
    expect(typeof handle.keydown).toBe("function");
    focused = false;
    const ignored = digit();
    handle.keydown?.(ignored);
    expect(ignored.defaultPrevented).toBe(false);
    focused = true;
    const picked = digit();
    handle.keydown?.(picked);
    expect(picked.defaultPrevented).toBe(true);
  });

  it("pause stops speech and resume is safe to call on the returned handle", () => {
    const cancel = vi.fn();
    const { handle } = mountSpec({
      speechSynthesis: { cancel, speak: vi.fn() } as unknown as SpeechSynthesis,
    });
    expect(typeof handle.resume).toBe("function");
    handle.pause?.();
    expect(cancel).toHaveBeenCalled();
    expect(() => handle.resume?.()).not.toThrow();
  });

  it("keeps drill css and wiring free of forbidden patterns", () => {
    const stylesDir = path.resolve(here, "../../styles");
    const drillCss = readdirSync(stylesDir)
      .filter((f) => f.endsWith(".css"))
      .map((f) => readFileSync(path.join(stylesDir, f), "utf8"))
      .filter((text) => text.includes(".pk-drill-top"));
    expect(drillCss.length).toBeGreaterThan(0);
    const css = drillCss.join("\n");
    // Banned keywords are assembled at runtime so this file never carries the literals.
    const bang = ["!", "important"].join("");
    const hostContext = [":host", "context("].join("-");
    expect(css).not.toContain(bang);
    expect(css).not.toContain(hostContext);
    for (const f of ["drill-view.ts"]) {
      const src = readFileSync(path.resolve(here, f), "utf8");
      expect(src).not.toMatch(/window\.__|globalThis\.__/);
      expect(src).not.toContain(bang);
      expect(src).not.toContain("as object");
    }
  });
});
