import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installEnvPanel } from "./env-panel.ts";

const host = window as unknown as Record<string, unknown>;
const cleanup: (() => void)[] = [];
const git = {
  repo: true,
  top: "D:\\work\\shop",
  branch: "feat/cart",
  upstream: "origin/feat/cart",
  ahead: 2,
  behind: 0,
  changes: [{ path: "src/cart.ts", status: "M" }],
};

function open(mode: string, answers: Record<string, unknown>) {
  document.documentElement.dataset.laolaoMode = mode;
  const gwRequest = vi.fn(async (method: string) => answers[method]);
  host["__laolaoSidebar"] = { gwRequest };
  const handle = installEnvPanel();
  cleanup.push(handle.dispose);
  return { handle, gwRequest };
}
const text = () => document.querySelector(".pk-env")?.textContent ?? "";

beforeEach(() => {
  localStorage.setItem("pinkie.env-panel.open", "1");
  history.replaceState({}, "", "?session=agent%3Aproject%3Amain");
});
afterEach(() => {
  cleanup.splice(0).forEach((dispose) => dispose());
  localStorage.removeItem("pinkie.env-panel.open");
  delete host["__laolaoSidebar"];
  delete host["__pinkieWorkbench"];
  delete host["PinkieArtifacts"];
  delete document.documentElement.dataset.laolaoMode;
});

describe("environment panel", () => {
  it("shows the folder, branch, changed files and this session's outputs, and opens them", async () => {
    const diff = vi.fn();
    const openViewer = vi.fn();
    host["__pinkieWorkbench"] = { diff };
    host["PinkieArtifacts"] = { openViewer };
    const { gwRequest } = open("project", {
      "pinkie.fs.git": git,
      "pinkie.artifacts.list": { items: [{ id: "a", title: "report.pdf", version: 2 }] },
    });
    await vi.waitFor(() => expect(text()).toContain("report.pdf"));
    for (const part of ["shop", "feat/cart ↑2", "origin/feat/cart", "改动 1", "输出 1"]) {
      expect(text()).toContain(part);
    }
    expect(gwRequest.mock.calls.map(([method]) => method).toSorted()).toEqual([
      "pinkie.artifacts.list",
      "pinkie.fs.git",
    ]);
    const [change, output] = document.querySelectorAll<HTMLButtonElement>("button.pk-env__row");
    change?.click();
    output?.click();
    expect(diff).toHaveBeenCalledExactlyOnceWith("src/cart.ts");
    expect(openViewer).toHaveBeenCalledExactlyOnceWith("a", { v: 2 });
  });

  it("leaves out the agent's own workspace files but keeps tracked ones the user changed", async () => {
    const changes = [
      ...["SOUL.md", "USER.md", "memory/today.md", "openclaw-workspace-state.json"].map((path) => ({
        path,
        status: "U",
      })),
      { path: "AGENTS.md", status: "M" },
      { path: "src/cart.ts", status: "U" },
    ];
    open("project", {
      "pinkie.fs.git": { ...git, changes },
      "pinkie.artifacts.list": { items: [] },
    });
    await vi.waitFor(() => expect(text()).toContain("改动 2"));
    expect(text()).not.toMatch(/openclaw|SOUL|USER\.md|today/i);
    expect(text()).toContain("AGENTS.md");
  });

  it("does not run git while the window is in the background", async () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const { handle, gwRequest } = open("project", {
      "pinkie.fs.git": git,
      "pinkie.artifacts.list": { items: [] },
    });
    await handle.refresh();
    expect(gwRequest).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(text()).toContain("feat/cart"));
    hidden.mockRestore();
  });

  it("says so when the folder is not a repository", async () => {
    open("project", { "pinkie.fs.git": { repo: false }, "pinkie.artifacts.list": { items: [] } });
    await vi.waitFor(() => expect(text()).toContain("不是 git 仓库"));
    expect(text()).toContain("还没有");
  });

  it("stays out of chat mode and remembers being closed", () => {
    const { gwRequest } = open("chat", {});
    const toggle = document.querySelector<HTMLButtonElement>(".pk-env-toggle")!;
    expect(toggle.hidden).toBe(true);
    expect(document.querySelector<HTMLElement>(".pk-env")!.hidden).toBe(true);
    expect(gwRequest).not.toHaveBeenCalled();
    document.documentElement.dataset.laolaoMode = "project";
    window.dispatchEvent(new CustomEvent("laolao:modechange"));
    expect(toggle.hidden).toBe(false);
    toggle.click();
    expect(document.querySelector<HTMLElement>(".pk-env")!.hidden).toBe(true);
    expect(localStorage.getItem("pinkie.env-panel.open")).toBe("0");
  });

  it("closes on a click elsewhere only while it covers the conversation", () => {
    open("project", {});
    const panel = document.querySelector<HTMLElement>(".pk-env")!;
    const click = (target: Element) =>
      target.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    vi.stubGlobal("innerWidth", 1280);
    click(document.body);
    expect(panel.hidden).toBe(false);
    vi.stubGlobal("innerWidth", 820);
    click(panel);
    expect(panel.hidden).toBe(false);
    click(document.body);
    expect(panel.hidden).toBe(true);
    vi.unstubAllGlobals();
  });
});
