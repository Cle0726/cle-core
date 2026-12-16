/* @vitest-environment jsdom */

// K6 game-hud boot: native replacement for laolao-game-hud.js.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStudyGameHud } from "../../lib/study-game/hud.ts";
import type { StudyGameClient, StudyGameHudOptions } from "../../lib/study-game/types.ts";
import {
  GAME_HUD_BRIDGE_KEYS,
  GAME_HUD_RETRY_LIMIT_MS,
  GAME_HUD_RETRY_MS,
  installGameHud,
  type GameHudBoot,
  type GameHudTarget,
} from "./game-hud-boot.ts";

const BRIDGE = "__pinkieGame";
const ASSET = "__pinkieAsset";
const DESK = "__pinkieStudyDesk";
const here = dirname(fileURLToPath(import.meta.url));
const styles = resolve(here, "../../styles");

// The exact key list of laolao-game-hud.js's last-but-one line (`window.__pinkieGame = {...}`).
const LEGACY_KEYS = [
  "backTarget",
  "backLabel",
  "goBack",
  "avatarArt",
  "markSeen",
  "call",
  "state",
  "refresh",
  "forms",
  "formOf",
  "equippedForm",
  "manifest",
  "art",
  "portrait",
  "ultArt",
  "iconArt",
  "fxForm",
  "ambient",
  "bonusText",
  "play",
  "pending",
  "hud",
  "glyph",
  "open",
  "startNode",
  "toast",
  "plain",
  "on",
  "cache",
  "rewardText",
  "fmt",
];

function makeDesk() {
  const views = new Map<string, { title?: string; mount: unknown }>();
  return {
    views,
    registerView: vi.fn((id: string, def: { title?: string; mount: unknown }) => {
      views.set(id, def);
    }),
  };
}

/** An EventTarget standing in for window (the real client listens on it). */
function makeTarget(extra: Record<string, unknown> = {}): GameHudTarget & EventTarget {
  const events = new EventTarget();
  return Object.assign(events, {
    document,
    location: { href: "https://pinkie.test/chat?session=main" },
    ...extra,
  }) as unknown as GameHudTarget & EventTarget;
}

let boot: GameHudBoot | null = null;

afterEach(() => {
  boot?.dispose();
  boot = null;
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("installGameHud", () => {
  it("publishes the injection's exact keys under its existing name, lazily, ignoring writes", () => {
    const target = makeTarget();
    const create = vi.fn(createStudyGameHud);
    boot = installGameHud(target, { create });
    expect(boot).not.toBeNull();
    expect(create).not.toHaveBeenCalled();
    const slot = Object.getOwnPropertyDescriptor(target, BRIDGE);
    expect(typeof slot?.get).toBe("function");
    expect(slot?.configurable).toBe(false);
    const bridge = target[BRIDGE] as Record<string, unknown>;
    expect(create).toHaveBeenCalledTimes(1);
    expect(Object.keys(bridge)).toEqual(LEGACY_KEYS);
    expect([...GAME_HUD_BRIDGE_KEYS]).toEqual(LEGACY_KEYS);
    expect(Object.isFrozen(bridge)).toBe(true);
    target[BRIDGE] = { call: null };
    expect(target[BRIDGE]).toBe(bridge);
    expect(create).toHaveBeenCalledTimes(1);
    // Native-only helpers stay off the public bridge.
    for (const key of ["register", "destroy", "mountCamp", "campPlace"]) {
      expect(Object.hasOwn(bridge, key)).toBe(false);
    }
  });

  it("keeps `cache` a live getter onto the client's cache", () => {
    const target = makeTarget();
    boot = installGameHud(target);
    const bridge = target[BRIDGE] as StudyGameClient;
    expect(typeof Object.getOwnPropertyDescriptor(bridge, "cache")?.get).toBe("function");
    expect(bridge.cache).toBe(boot?.client()?.cache);
    expect(bridge.cache).toMatchObject({ state: null, forms: null, manifest: null });
  });

  it("stays inert when the name is already owned or there is no document", () => {
    const legacy = { call() {} };
    const owned: GameHudTarget = { document, [BRIDGE]: legacy };
    const create = vi.fn();
    expect(installGameHud(owned, { create })).toBeNull();
    expect(owned[BRIDGE]).toBe(legacy);
    expect(installGameHud({}, { create })).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it("never builds the client on a page without the study desk, and stops retrying", () => {
    vi.useFakeTimers();
    const create = vi.fn(createStudyGameHud);
    const ready = vi.fn();
    const target = makeTarget();
    target.addEventListener("pinkie:game-ready", ready);
    boot = installGameHud(target, { create });
    vi.advanceTimersByTime(GAME_HUD_RETRY_LIMIT_MS);
    expect(create).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();
    expect(boot?.registered()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("registers the camp as the desk's today view once the desk appears, once", () => {
    vi.useFakeTimers();
    const ready = vi.fn();
    const target = makeTarget();
    target.addEventListener("pinkie:game-ready", ready);
    boot = installGameHud(target);
    vi.advanceTimersByTime(GAME_HUD_RETRY_MS * 3);
    expect(boot?.registered()).toBe(false);
    const desk = makeDesk();
    target[DESK] = desk;
    vi.advanceTimersByTime(GAME_HUD_RETRY_MS);
    expect(boot?.registered()).toBe(true);
    expect(desk.registerView).toHaveBeenCalledTimes(1);
    expect(desk.views.get("today")).toMatchObject({ title: "营地" });
    expect(typeof desk.views.get("today")?.mount).toBe("function");
    expect(ready).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(GAME_HUD_RETRY_MS * 10);
    expect(desk.registerView).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    // The bridge read afterwards is the same client; no second ready event.
    expect(target[BRIDGE]).toBe(target[BRIDGE]);
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it("registers immediately when the desk is already there", () => {
    const desk = makeDesk();
    boot = installGameHud(makeTarget({ __pinkieStudyDesk: desk }));
    expect(boot?.registered()).toBe(true);
    expect(desk.views.has("today")).toBe(true);
  });

  it("hands the client live collaborators and the origin-root art base", () => {
    const seen: StudyGameHudOptions[] = [];
    const target = makeTarget();
    boot = installGameHud(target, {
      create: (options) => {
        seen.push(options);
        return createStudyGameHud({ ...options, attachWindowListeners: false });
      },
    });
    void target[BRIDGE];
    const options = seen[0];
    expect(options.baseUrl).toBe("https://pinkie.test/");
    expect(options.document).toBe(document);
    expect([
      options.getDesk?.(),
      options.getFx?.(),
      options.getSig?.(),
      options.getFormStage?.(),
      options.loadout,
      options.practice,
      options.lesson,
      options.drill,
      options.handbook,
      options.resolveAsset,
    ]).toEqual([null, null, null, null, null, null, null, null, null, undefined]);
    const lessonBridge = { open: vi.fn() };
    const drillBridge = { start: vi.fn() };
    const handbookBridge = { withRefs: vi.fn() };
    const formStageBridge = { mount: vi.fn() };
    const gameFxBridge = { play: vi.fn() };
    const gamePracticeBridge = { startPoint: vi.fn() };
    const gameSigBridge = { of: vi.fn() };
    const loadoutBridge = { current: vi.fn() };
    const studyDeskBridge = makeDesk();
    const late = {
      __pinkieStudyDesk: studyDeskBridge,
      __pinkieGameFx: gameFxBridge,
      __pinkieGameSig: gameSigBridge,
      __pinkieFormStage: formStageBridge,
      __pinkieLoadout: loadoutBridge,
      __pinkieGamePractice: gamePracticeBridge,
      __pinkieStudyDeskLesson: lessonBridge,
      __pinkieDrill: drillBridge,
      __pinkieDeskHandbook: handbookBridge,
      __pinkieAsset: (path: string) => `${path}?v=1`,
    };
    Object.assign(target, late);
    expect(options.getDesk?.()).toBe(studyDeskBridge);
    expect(options.getFx?.()).toBe(gameFxBridge);
    expect(options.getSig?.()).toBe(gameSigBridge);
    expect(options.getFormStage?.()).toBe(formStageBridge);
    expect(options.loadout).toBe(loadoutBridge);
    expect(options.practice).toBe(gamePracticeBridge);
    expect(options.lesson).toBe(lessonBridge);
    expect(options.drill).toBe(drillBridge);
    expect(options.handbook).toBe(handbookBridge);
    expect(options.resolveAsset).toBe(late[ASSET]);
  });

  it("resolves manifest art through the live __pinkieAsset against the origin root", async () => {
    const fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ slots: { "form/daily/portrait": { file: "forms/daily.png" } } }),
    }));
    const target = makeTarget();
    boot = installGameHud(target, {
      // Set on the boot's own options object: spreading it would freeze its live getters.
      create: (options) => createStudyGameHud(Object.assign(options, { fetch: fetch as never })),
    });
    const game = target[BRIDGE] as StudyGameClient;
    await game.manifest();
    expect(fetch).toHaveBeenCalledWith("https://pinkie.test/study-game/manifest.json", {
      cache: "no-cache",
    });
    expect(game.art("form/daily/portrait")).toBe("https://pinkie.test/study-game/forms/daily.png");
    target[ASSET] = (path: string) => `${path}?v=7`;
    expect(game.art("form/daily/portrait")).toBe(
      "https://pinkie.test/study-game/forms/daily.png?v=7",
    );
  });
});

describe("study-game-hud.css", () => {
  const css = readFileSync(resolve(styles, "study-game-hud.css"), "utf8");
  const core = readFileSync(resolve(styles, "study-game-core.css"), "utf8");
  const app = readFileSync(resolve(here, "../../styles.css"), "utf8");

  it("carries the camp/HUD styles and is imported by the app", () => {
    expect(css).toContain("#pinkie-study-desk .pkg-camp");
    expect(css).toContain("html:has(#pinkie-study-desk .pkg-camp) .pk-awards");
    expect(app).toContain('@import "./styles/study-game-hud.css";');
    // Moved, not copied: the unimported core sheet no longer has the hud section.
    expect(core).not.toContain("laolao-game-hud.css ===");
    expect(core).not.toContain(".pkg-camp");
  });

  it("follows the K6 rules", () => {
    expect(css).not.toContain("!important");
    expect(css).not.toContain(":host-context");
    expect(css.split("}").length).toBe(css.split("{").length);
  });
});
