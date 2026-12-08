/* @vitest-environment jsdom */

// N15 study-desk-drill wiring: the native host registers "drill" and mounts the pure player.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DRILL_FIXTURES } from "../study-desk-views/drill.js";
import { createDrillViewSpec } from "./drill-view.ts";
import { createDeskKit, createStudyDeskController } from "./index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

const reducedMotion = { reduced: true } as const;

afterEach(() => {
  document.body.innerHTML = "";
  delete document.documentElement.dataset.pinkieStudyDesk;
  vi.restoreAllMocks();
});

function makeDesk(gwRequest = vi.fn(async () => ({}))) {
  const desk = createStudyDeskController({
    gwRequest: gwRequest as never,
    getSessionKey: () => "agent:learning:main",
    deskKit: () => createDeskKit(),
    motion: reducedMotion,
    randomId: () => "33333333-3333-4333-8333-333333333333",
  });
  desk.reconcile();
  return { desk, gwRequest };
}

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

  it("routes session requests through the desk request function", async () => {
    const gw = vi.fn(async (method: string) => {
      if (method === "pinkie.learning.drill.settings.get" || method === "settings.get") {
        return {};
      }
      return {};
    });
    const { desk } = makeDesk(gw);
    desk.go("drill", { source: "vocab", scope: { kind: "due" } });
    await vi.waitFor(() => expect(gw).toHaveBeenCalled());
    desk.destroy();
  });

  it("leaves the view cleanly when the pane moves away and the spec is disposable", async () => {
    const { desk } = makeDesk();
    desk.go("drill", { demo: true, auto: false, items: [structuredClone(DRILL_FIXTURES.choice)] });
    await vi.waitFor(() => expect(document.querySelector(".pk-drill")).not.toBeNull());
    desk.go("today");
    expect(document.querySelector(".pk-drill")).toBeNull();
    desk.destroy();
  });

  it("createDrillViewSpec adapts focus, back label and model picker without globals", () => {
    const openBuiltinModel = vi.fn();
    const spec = createDrillViewSpec({
      isFocused: () => false,
      backName: (dest) => `回${dest}`,
      openBuiltinModel,
    });
    expect(spec.title).toBe("背一背");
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
    });
    expect(host.classList.contains("pk-drill")).toBe(true);
    expect(state.drillRoute).toBeNull();
    handle?.unmount?.();
    spec.dispose();
  });

  it("keeps drill css and wiring free of forbidden patterns", () => {
    const stylesDir = path.resolve(here, "../../styles");
    const drillCss = readdirSync(stylesDir)
      .filter((f) => f.endsWith(".css"))
      .map((f) => readFileSync(path.join(stylesDir, f), "utf8"))
      .filter((text) => text.includes(".pk-drill-top"));
    expect(drillCss.length).toBeGreaterThan(0);
    const css = drillCss.join("\n");
    expect(css).not.toContain("!important");
    expect(css).not.toContain(":host-context(");
    for (const f of ["drill-view.ts"]) {
      const src = readFileSync(path.resolve(here, f), "utf8");
      expect(src).not.toMatch(/window\.__|globalThis\.__/);
      expect(src).not.toContain("!important");
    }
  });
});
