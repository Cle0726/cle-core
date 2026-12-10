import { afterEach, describe, expect, it, vi } from "vitest";
import { createStudyGameFormStage } from "../../lib/study-game/form-stage.ts";
import type { StudyGameFormStageOptions } from "../../lib/study-game/types.ts";
import { installGameFormStage, type GameFormStageTarget } from "./game-form-stage-boot.ts";

const BRIDGE = "__pinkieFormStage";
const GAME = "__pinkieGame";
const QA = "__qaErrors";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("installGameFormStage", () => {
  it("publishes the injection's shape under its existing name and ignores writes", () => {
    const target: GameFormStageTarget = { document, window };
    const bridge = installGameFormStage(target);
    expect(bridge).not.toBeNull();
    expect(target[BRIDGE]).toBe(bridge);
    expect(Object.keys(bridge ?? {}).toSorted()).toEqual(["LOOK", "has", "mount", "tone"]);
    expect(Object.isFrozen(bridge)).toBe(true);
    target[BRIDGE] = { has: () => true };
    expect(target[BRIDGE]).toBe(bridge);
    expect(Object.keys(target).toSorted()).toEqual(["__pinkieFormStage", "document", "window"]);
  });

  it("stays inert when the name is already owned or there is no document", () => {
    const legacy = { has: () => false };
    const owned: GameFormStageTarget = { document, [BRIDGE]: legacy };
    const create = vi.fn();
    expect(installGameFormStage(owned, { create })).toBeNull();
    expect(owned[BRIDGE]).toBe(legacy);
    expect(installGameFormStage({}, { create })).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it("reads the game host's art manifest live", () => {
    const target: GameFormStageTarget = { document, window };
    const bridge = installGameFormStage(target);
    expect(bridge?.has("daily")).toBe(false);
    // The legacy HUD publishes __pinkieGame later, with `cache` as a getter.
    const cache = { manifest: { "form/daily/plate": "p.webp", "form/daily/portrait": "q.webp" } };
    target[GAME] = {
      get cache() {
        return cache;
      },
      portrait: (id: string) => `/art/${id}.webp`,
    };
    expect(bridge?.has("daily")).toBe(true);
    expect(bridge?.has("kirin")).toBe(false);
    expect(bridge?.tone("kirin")).toBe("night");
  });

  it("mounts the still fallback when the form has no stage art", () => {
    const target: GameFormStageTarget = { document, window };
    target[GAME] = { cache: { manifest: {} }, portrait: (id: string) => `/art/${id}.webp` };
    const bridge = installGameFormStage(target);
    const host = document.createElement("div");
    document.body.append(host);
    const ctl = bridge?.mount(host, "daily", { mode: "avatar" });
    const img = host.querySelector<HTMLImageElement>("img.pkfs-still--avatar");
    expect(img?.getAttribute("src")).toBe("/art/daily.webp");
    expect(host.classList.contains("pkfs-host")).toBe(true);
    ctl?.destroy();
    expect(host.childElementCount).toBe(0);
    expect(host.classList.contains("pkfs-host")).toBe(false);
  });

  it("reports renderer errors to an existing QA array only, never creating it", () => {
    let onError: StudyGameFormStageOptions["onError"];
    const create = (opts: StudyGameFormStageOptions) => {
      onError = opts.onError;
      return createStudyGameFormStage(opts);
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const target: GameFormStageTarget = { document, window };
    installGameFormStage(target, { create });
    onError?.("stage no webgl");
    expect(Object.hasOwn(target, QA)).toBe(false);
    expect(warn).toHaveBeenCalledWith("[form-stage]", "stage no webgl");
    const qa: string[] = [];
    target[QA] = qa;
    onError?.("stage lost context");
    expect(qa).toEqual(["stage lost context"]);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
