import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { install } from "../../boot/562-workbench-shell.ts";

it("keeps the external tab and status owners when showing the project workbench", async () => {
  const url = location.href;
  const html = document.documentElement;
  const priorMode = html.dataset.laolaoMode;
  const main = document.createElement("main");
  main.className = "content content--chat";
  main.innerHTML = '<div class="chat-workspace-rail"></div>';
  const denied = new Error("owner rejected read");
  const openFile = vi.fn().mockRejectedValue(denied);
  const statusText = "Registered owner status";
  const mountWorkbenchStatus = vi.fn((root: HTMLElement) => ({
    render() {
      root.textContent = statusText;
    },
    scheduleRender() {},
    flash() {},
    fit() {},
  }));
  const gwRequest = vi.fn(async (method: string) => {
    switch (method) {
      case "pinkie.fs.status":
        return { root: "/synthetic", agentId: "project", name: "Synthetic" };
      case "pinkie.fs.list":
        return { entries: [] };
      case "pinkie.fs.git":
        return { repo: false, changes: [] };
      case "pinkie.fs.find":
        return { files: [] };
      case "pinkie.ext.list":
        return { items: [] };
      default:
        return {};
    }
  });
  let dispose: ReturnType<typeof install>;
  try {
    await page.viewport(1280, 800);
    history.replaceState(null, "", "/chat?session=agent:project:owner-regression");
    html.dataset.laolaoMode = "project";
    document.body.append(main);
    vi.stubGlobal("Pinkie", { workbench: { tabLifecycle: { openFile } }, mountWorkbenchStatus });
    vi.stubGlobal("__laolaoSidebar", { gwRequest });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ json: async () => ({}) })),
    );
    dispose = install();
    document.querySelector<HTMLButtonElement>(".pk-wb-reopen")!.click();
    await vi.waitFor(() =>
      expect(document.querySelector(".pk-wb-status")?.textContent).toBe(statusText),
    );
    const api = (
      window as unknown as {
        __pinkieWorkbench: {
          open(path: string, options: { preview: boolean }): Promise<void>;
          state: { tabs: { path: string }[] };
        };
      }
    )["__pinkieWorkbench"];
    await expect(api.open("not-allowed.bin", { preview: true })).rejects.toBe(denied);
    expect(openFile).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ state: api.state }),
      "not-allowed.bin",
      { preview: true },
    );
    expect(api.state.tabs.some((tab) => tab.path === "not-allowed.bin")).toBe(false);
    expect(gwRequest.mock.calls.map(([method]) => method)).not.toContain("pinkie.fs.read");
    expect(mountWorkbenchStatus).toHaveBeenCalledOnce();
  } finally {
    dispose?.();
    vi.unstubAllGlobals();
    main.remove();
    history.replaceState(null, "", url);
    if (priorMode === undefined) {
      delete html.dataset.laolaoMode;
    } else {
      html.dataset.laolaoMode = priorMode;
    }
  }
});
