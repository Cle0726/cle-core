// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { installCleStage, startCleStage, type CleStageTarget } from "./cle-stage-boot.ts";

describe("K6 cle-stage boot coexistence", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("stays inert when __cleStage or Pinkie.cleStage is already owned by a legacy injection", () => {
    const withLegacyGlobal: CleStageTarget = { document };
    Reflect.set(withLegacyGlobal, "__cleStage", { legacy: true });
    expect(startCleStage(withLegacyGlobal)).toBeNull();
    expect(Reflect.get(withLegacyGlobal, "__cleStage")).toEqual({ legacy: true });

    const legacyApi = Object.freeze({ legacy: true });
    const withPinkieOwned: CleStageTarget = {
      document,
      Pinkie: { cleStage: legacyApi },
    };
    expect(startCleStage(withPinkieOwned)).toBeNull();
    expect((withPinkieOwned.Pinkie as Record<string, unknown>).cleStage).toBe(legacyApi);
  });

  it("defers during interactive readyState and installs __cleStage + Pinkie.cleStage on DOMContentLoaded", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const domWatchCalls: string[] = [];
    const fakeTarget: CleStageTarget = {
      document,
      devicePixelRatio: 2,
      localStorage: window.localStorage,
      Pinkie: {
        domWatch: {
          watch: (selector: string) => {
            domWatchCalls.push(selector);
            return { disconnect: () => {} };
          },
        },
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    installCleStage(fakeTarget);
    expect(Reflect.get(fakeTarget, "__cleStage")).toBeUndefined();

    document.dispatchEvent(new Event("DOMContentLoaded"));
    const facade = Reflect.get(fakeTarget, "__cleStage") as Record<string, unknown> | undefined;
    expect(facade).toBeDefined();
    expect(facade?.run).toBeDefined();
    expect(facade?.steps).toBeDefined();
    expect(facade?.args).toBeDefined();

    const pinkie = fakeTarget.Pinkie as Record<string, unknown>;
    const stageApi = pinkie.cleStage as
      | {
          controller: { started: boolean; dispose: () => void };
          markSvg: string;
          markSvgDataUri: string;
          createSpaceFactory: unknown;
        }
      | undefined;
    expect(stageApi).toBeDefined();
    expect(Object.isFrozen(stageApi)).toBe(true);
    expect(stageApi?.controller.started).toBe(true);
    expect(stageApi?.markSvg).toContain("<svg");
    expect(stageApi?.markSvgDataUri).toContain("data:image/svg+xml");
    expect(typeof stageApi?.createSpaceFactory).toBe("function");
    expect(domWatchCalls).toEqual([".chat-thread-inner"]);

    // Second start is a no-op
    expect(startCleStage(fakeTarget)).toBeNull();
    stageApi?.controller.dispose();
  });
});
