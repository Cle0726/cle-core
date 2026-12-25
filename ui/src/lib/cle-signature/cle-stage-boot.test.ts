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

  it("honors the legacy stage guard before the facade exists", () => {
    const target: CleStageTarget = {
      document,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    Reflect.set(target, "__laolaoCleStage", true);
    const accidental = startCleStage(target);
    accidental?.dispose();
    expect(accidental).toBeNull();
    expect(Reflect.get(target, "__cleStage")).toBeUndefined();
  });

  it("owns the legacy guard, follows the real selected pane and accepts main alias replay", () => {
    const target: CleStageTarget = {
      document,
      location: window.location,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const root = document.documentElement;
    root.dataset.pinkieLite = "1";
    const oldPath = window.location.pathname + window.location.search;
    window.history.replaceState(null, "", "/chat?session=main");
    const pane = document.createElement("openclaw-chat-pane") as HTMLElement & { state?: unknown };
    pane.state = { sessionKey: "agent:main:main" };
    document.body.append(pane);
    const controller = startCleStage(target);
    try {
      expect(controller).not.toBeNull();
      expect(Reflect.get(target, "__laolaoCleStage")).toBe(true);
      controller!.handleGatewayEvent({
        event: "agent",
        payload: { sessionKey: "main", stream: "lifecycle", data: { phase: "start" } },
      });
      expect(controller!.run.on).toBe(true);
      const refine = vi.fn(() => "create");
      Reflect.set(target, "__pinkieToolKind", { refine });
      controller!.handleGatewayEvent({
        event: "agent",
        payload: {
          sessionKey: "agent:main:main",
          stream: "tool",
          data: {
            phase: "start",
            name: "write",
            toolCallId: "fixture",
            args: { path: "synthetic.txt" },
          },
        },
      });
      expect(refine).toHaveBeenCalled();
      expect(controller!.args.fixture?.k).toBe("create");
      controller!.handleGatewayEvent({
        event: "agent",
        payload: {
          sessionKey: "agent:project:foreign",
          stream: "lifecycle",
          data: { phase: "end" },
        },
      });
      expect(controller!.run.on).toBe(true);
      controller!.handleGatewayEvent({
        event: "agent",
        payload: { sessionKey: "main", stream: "lifecycle", data: { phase: "end" } },
      });
      expect(controller!.run.on).toBe(false);
    } finally {
      controller?.dispose();
      pane.remove();
      window.history.replaceState(null, "", oldPath);
      delete root.dataset.pinkieLite;
    }
  });

  it("classifies image reads using the live tool-image bridge and falls back to the older trace map", () => {
    const target: CleStageTarget = {
      document,
      location: window.location,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const pane = document.createElement("div");
    pane.innerHTML = '<div class="pinkie-process"></div>';
    const root = document.documentElement;
    const oldLite = root.dataset.pinkieLite;
    root.dataset.pinkieLite = "1";
    document.body.append(pane);
    const controller = startCleStage(target);
    const trace = { images: [{ src: "data:image/png;base64,fixture" }] };
    const addRead = (id: string) => {
      const host = document.createElement("div");
      host.dataset.messageId = `tool:read:${id}`;
      host.innerHTML =
        '<div class="chat-tool-msg-summary"><span class="chat-tool-msg-summary__label">read</span></div>';
      pane.firstElementChild!.append(host);
      controller!.scan();
      return host.firstElementChild!.getAttribute("data-tool-kind");
    };
    try {
      expect(controller).not.toBeNull();
      expect(addRead("none")).toBe("read");
      // The native owner can arrive after the stage has started.
      Reflect.set(target, "__pinkieToolImages", { traces: { native: trace } });
      expect(addRead("native")).toBe("view");
      Reflect.set(target, "__pinkieToolImages", { traces: { conflict: { images: [] } } });
      Reflect.set(target, "__laolaoToolImageTraces", { conflict: trace, stale: trace });
      expect(addRead("conflict")).toBe("read");
      expect(addRead("stale")).toBe("read");
      Reflect.set(target, "__pinkieToolImages", { traces: {} });
      Reflect.set(target, "__laolaoToolImageTraces", { emptyPrimary: trace });
      expect(addRead("emptyPrimary")).toBe("read");
      Reflect.deleteProperty(target, "__pinkieToolImages");
      Reflect.set(target, "__laolaoToolImageTraces", { legacy: trace });
      expect(addRead("legacy")).toBe("view");
    } finally {
      controller?.dispose();
      pane.remove();
      if (oldLite === undefined) {
        delete root.dataset.pinkieLite;
      } else {
        root.dataset.pinkieLite = oldLite;
      }
    }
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

describe("CLE stage packaged Three loader", () => {
  it("uses the packaged same-origin Three URL and preserves the host asset hash", async () => {
    const { createCleStageThreeLoader } = await import("./cle-stage-boot.ts");
    const three = {} as import("./space.ts").ThreeNamespace;
    const local = vi.fn(async () => three);
    const target = {
      document: { baseURI: "https://fixture.invalid/chat" } as Document,
      __pinkieAsset: () => "./laolao-vendor-three.module.min.js?v=fixture",
    };
    expect(await createCleStageThreeLoader(target, local)()).toBe(three);
    expect(local).toHaveBeenCalledExactlyOnceWith(
      "https://fixture.invalid/laolao-vendor-three.module.min.js?v=fixture",
    );
  });

  it("retains existing host ownership and rejects an off-origin asset before import", async () => {
    const { createCleStageThreeLoader } = await import("./cle-stage-boot.ts");
    const three = {} as import("./space.ts").ThreeNamespace;
    const local = vi.fn(async () => three);
    const host = vi.fn(async () => three);
    const target = {
      document: { baseURI: "https://fixture.invalid/chat" } as Document,
      __pinkieAsset: () => "https://external.invalid/laolao-vendor-three.module.min.js",
    };
    expect(await createCleStageThreeLoader(target, local)()).toBeNull();
    expect(local).not.toHaveBeenCalled();
    expect(await createCleStageThreeLoader({ ...target, __pinkieLoadThree: host }, local)()).toBe(
      three,
    );
    expect(host).toHaveBeenCalledOnce();
    expect(await createCleStageThreeLoader({ ...target, THREE: three }, local)()).toBe(three);
    expect(local).not.toHaveBeenCalled();
  });

  it("falls back to the static signature when the packaged vendor is unavailable", async () => {
    const { createCleStageThreeLoader } = await import("./cle-stage-boot.ts");
    const local = vi.fn(async () => {
      throw new Error("synthetic missing vendor");
    });
    const target = { document: { baseURI: "https://fixture.invalid/chat" } as Document };
    expect(await createCleStageThreeLoader(target, local)()).toBeNull();
    expect(local).toHaveBeenCalledExactlyOnceWith(
      "https://fixture.invalid/laolao-vendor-three.module.min.js",
    );
    local.mockClear();
    expect(
      await createCleStageThreeLoader(
        { ...target, __pinkieAsset: () => "/unexpected.js" },
        local,
      )(),
    ).toBeNull();
    expect(local).not.toHaveBeenCalled();
  });
});

describe("shared CLE Three module cache", () => {
  it("deduplicates concurrent host loads across stage and engine consumers, and retries rejection", async () => {
    const { createCleStageThreeLoader } = await import("./cle-stage-boot.ts");
    const three = {} as import("./space.ts").ThreeNamespace;
    const host = vi
      .fn()
      .mockRejectedValueOnce(new Error("synthetic transient failure"))
      .mockResolvedValue(three);
    const target = { __pinkieLoadThree: host };
    const stage = createCleStageThreeLoader(target);
    const engine = createCleStageThreeLoader(target);
    expect(await Promise.all([stage(), engine()])).toEqual([null, null]);
    expect(host).toHaveBeenCalledTimes(1);
    expect(await Promise.all([stage(), engine()])).toEqual([three, three]);
    expect(await stage()).toBe(three);
    expect(host).toHaveBeenCalledTimes(2);

    const other = { __pinkieLoadThree: host };
    expect(await createCleStageThreeLoader(other)()).toBe(three);
    expect(host).toHaveBeenCalledTimes(3);
    const updated = vi.fn(async () => three);
    target["__pinkieLoadThree"] = updated;
    expect(await stage()).toBe(three);
    expect(updated).toHaveBeenCalledTimes(1);
  });

  it("shares exact same-origin vendor URLs including their hash; different revisions load independently", async () => {
    const { createCleStageThreeLoader } = await import("./cle-stage-boot.ts");
    const three = {} as import("./space.ts").ThreeNamespace;
    const local = vi.fn(async () => three);
    const target = {
      document: { baseURI: "https://fixture.invalid/chat" } as Document,
      __pinkieAsset: () => "./laolao-vendor-three.module.min.js?v=one",
    };
    const stage = createCleStageThreeLoader(target, local);
    const engine = createCleStageThreeLoader(target, local);
    expect(await Promise.all([stage(), engine()])).toEqual([three, three]);
    expect(local).toHaveBeenCalledExactlyOnceWith(
      "https://fixture.invalid/laolao-vendor-three.module.min.js?v=one",
    );
    target["__pinkieAsset"] = () => "./laolao-vendor-three.module.min.js?v=two";
    expect(await stage()).toBe(three);
    expect(local).toHaveBeenCalledTimes(2);
    target["__pinkieAsset"] = () => "./unexpected.js";
    expect(await engine()).toBeNull();
    expect(local).toHaveBeenCalledTimes(2);
  });
});
