// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { installMetreEngine } from "./metre-engine-boot.ts";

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
