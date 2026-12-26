// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createCleSpaceFactory } from "../cle-signature/space.ts";
import { installMetreEngine } from "./metre-engine-boot.ts";

// A preceding non-isolated suite may have imported the real boot and bound
// its factory already. Reset before static imports so the mocked factory
// and stage share one actual module instance for these integration checks.
vi.hoisted(() => {
  vi.resetModules();
});
vi.mock("../cle-signature/space.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../cle-signature/space.ts")>();
  return { ...actual, createCleSpaceFactory: vi.fn(actual.createCleSpaceFactory) };
});

it.each(["session", "catalog"])(
  "does not resume refresh after disposal during a %s read",
  async (step) => {
    const url = location.href;
    const mode = document.documentElement.getAttribute("data-laolao-mode");
    history.replaceState(null, "", "/chat?session=agent:metre:abc");
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const root = document.createElement("div");
    root.className = "chat-main";
    root.innerHTML = '<div class="chat-thread"></div>';
    document.body.append(root);
    let finish!: () => void;
    const view = {
      pref: { engine: "claudeAgent", threadId: "t1" },
      summary: { items: [], changes: [] },
    };
    const pending = new Promise((resolve) => {
      finish = () => resolve(step === "session" ? view : {});
    });
    const gwRequest = vi.fn(async (method: string) =>
      method === "pinkie.engines." + step ? pending : view,
    );
    vi.stubGlobal("__laolaoSidebar", { gwRequest });
    vi.stubGlobal("Pinkie", {});
    const boot = installMetreEngine()!;
    try {
      const read = boot.refresh();
      if (step === "catalog") {
        await vi.waitFor(() => expect(gwRequest).toHaveBeenCalledTimes(2));
      }
      expect(gwRequest).toHaveBeenCalledTimes(step === "session" ? 1 : 2);
      boot.dispose();
      finish();
      await read;
      expect(boot.stage.element).toBeNull();
      expect(gwRequest).toHaveBeenCalledTimes(step === "session" ? 1 : 2);
    } finally {
      boot.dispose();
      vi.unstubAllGlobals();
      root.remove();
      history.replaceState(null, "", url);
      if (mode === null) {
        document.documentElement.removeAttribute("data-laolao-mode");
      } else {
        document.documentElement.setAttribute("data-laolao-mode", mode);
      }
    }
  },
);

it("dismisses the engine menu immediately on popstate rather than waiting for a new session RPC", async () => {
  const url = location.href;
  const mode = document.documentElement.getAttribute("data-laolao-mode");
  history.replaceState(null, "", "/chat?session=agent:metre:a");
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  const anchor = document.createElement("button");
  document.body.append(anchor);
  const gwRequest = vi.fn(async (method: string) => {
    if (method === "pinkie.engines.catalog") {
      return { enabled: false, engines: [] };
    }
    if (method === "pinkie.engines.players") {
      return { players: [] };
    }
    throw new Error("Only synthetic read-only chooser methods are available");
  });
  vi.stubGlobal("__laolaoSidebar", { gwRequest });
  vi.stubGlobal("Pinkie", {});
  const boot = installMetreEngine()!;
  try {
    await boot.menu.open(anchor);
    expect(boot.menu.isOpen()).toBe(true);
    history.replaceState(null, "", "/chat?session=agent:metre:b");
    window.dispatchEvent(new Event("popstate"));
    expect(boot.menu.isOpen()).toBe(false);
    expect(
      gwRequest.mock.calls.every(([method]) =>
        ["pinkie.engines.catalog", "pinkie.engines.players"].includes(method),
      ),
    ).toBe(true);
  } finally {
    boot.dispose();
    vi.unstubAllGlobals();
    anchor.remove();
    history.replaceState(null, "", url);
    if (mode === null) {
      document.documentElement.removeAttribute("data-laolao-mode");
    } else {
      document.documentElement.setAttribute("data-laolao-mode", mode);
    }
  }
});

it("uses a native CLE factory with the existing packaged Three loader, not the retired asset", async () => {
  const loadSignature = vi.fn(async () => undefined);
  const three = { WebGLRenderer: vi.fn() };
  const loadThree = vi.fn(async () => three);
  const resolveAsset = vi.fn();
  vi.stubGlobal("Pinkie", {});
  vi.stubGlobal("__pinkieQuiet", { loadSignature });
  vi.stubGlobal("__pinkieLoadThree", loadThree);
  vi.stubGlobal("__pinkieAsset", resolveAsset);
  vi.mocked(createCleSpaceFactory).mockClear();
  const boot = installMetreEngine()!;
  try {
    expect(createCleSpaceFactory).toHaveBeenCalledTimes(1);
    expect(loadSignature).not.toHaveBeenCalled(); // lazy until native animation is needed
    const loader = vi.mocked(createCleSpaceFactory).mock.calls[0]?.[0];
    expect(await loader?.()).toBe(three);
    expect(loadSignature).toHaveBeenCalledTimes(1);
    expect(loadThree).toHaveBeenCalledTimes(1);
    expect(resolveAsset).not.toHaveBeenCalled();
  } finally {
    boot.dispose();
    vi.unstubAllGlobals();
  }
});

it("resolves only the packaged Three vendor and rejects a cross-origin asset result", async () => {
  const resolveAsset = vi.fn(() => "https://example.invalid/three.js");
  vi.stubGlobal("Pinkie", {});
  vi.stubGlobal("__pinkieAsset", resolveAsset);
  vi.mocked(createCleSpaceFactory).mockClear();
  const boot = installMetreEngine()!;
  try {
    const loader = vi.mocked(createCleSpaceFactory).mock.calls[0]?.[0];
    expect(await loader?.()).toBeNull();
    expect(resolveAsset).toHaveBeenCalledExactlyOnceWith("./laolao-vendor-three.module.min.js");
  } finally {
    boot.dispose();
    vi.unstubAllGlobals();
  }
});

it("shares Three's host loader with the native stage, without importing a legacy signature module", async () => {
  const { createCleStageThreeLoader } = await import("../cle-signature/cle-stage-boot.ts");
  const three = { WebGLRenderer: vi.fn() };
  const loadThree = vi.fn(async () => three);
  const loadSignature = vi.fn(async () => undefined);
  vi.stubGlobal("Pinkie", {});
  vi.stubGlobal("__pinkieQuiet", { loadSignature });
  vi.stubGlobal("__pinkieLoadThree", loadThree);
  vi.mocked(createCleSpaceFactory).mockClear();
  const boot = installMetreEngine()!;
  try {
    const engine = vi.mocked(createCleSpaceFactory).mock.calls[0]?.[0];
    const stage = createCleStageThreeLoader(window as unknown as Record<string, unknown>);
    expect(await Promise.all([stage(), engine?.()])).toEqual([three, three]);
    expect(loadThree).toHaveBeenCalledTimes(1);
    expect(loadSignature).toHaveBeenCalledTimes(1);
  } finally {
    boot.dispose();
    vi.unstubAllGlobals();
  }
});

it("paints the external session only after its catalog and once per refresh", async () => {
  const url = location.href;
  const mode = document.documentElement.getAttribute("data-laolao-mode");
  history.replaceState(null, "", "/chat?session=agent:metre:abc");
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  const root = document.createElement("div");
  root.className = "chat-main";
  document.body.append(root);
  let finish!: (value: unknown) => void;
  const catalog = new Promise((resolve) => {
    finish = resolve;
  });
  const view = {
    pref: { engine: "codex-2", model: "model", threadId: "t1" },
    summary: { status: "done", items: [], changes: [] },
  };
  const gwRequest = vi.fn(async (method: string) =>
    method === "pinkie.engines.catalog" ? catalog : view,
  );
  vi.stubGlobal("__laolaoSidebar", { gwRequest });
  vi.stubGlobal("Pinkie", {});
  const boot = installMetreEngine()!;
  try {
    const paint = vi.spyOn(boot.stage, "paint");
    const read = boot.refresh();
    await vi.waitFor(() => expect(gwRequest).toHaveBeenCalledTimes(2));
    expect(paint).not.toHaveBeenCalled();
    finish({
      enabled: true,
      engines: [{ id: "codex-2", name: "Codex · Account", state: "ready" }],
    });
    await read;
    expect(paint).toHaveBeenCalledTimes(1);
    expect(boot.stage.element?.querySelector(".pk-eng-chip__name")?.textContent).toBe(
      "Codex · Account",
    );
    await boot.refresh();
    expect(paint).toHaveBeenCalledTimes(2);
    expect(gwRequest.mock.calls.map(([method]) => method)).toEqual([
      "pinkie.engines.session",
      "pinkie.engines.catalog",
      "pinkie.engines.session",
    ]);
  } finally {
    boot.dispose();
    vi.unstubAllGlobals();
    root.remove();
    history.replaceState(null, "", url);
    if (mode === null) {
      document.documentElement.removeAttribute("data-laolao-mode");
    } else {
      document.documentElement.setAttribute("data-laolao-mode", mode);
    }
  }
});
