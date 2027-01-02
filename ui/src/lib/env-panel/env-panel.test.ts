import { readFileSync } from "node:fs";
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
  delete host["__clekkMemoryUI"];
  delete document.documentElement.dataset.laolaoMode;
});

describe("environment panel", () => {
  it("writes no placeholders where there is no project folder", async () => {
    host["__clekkMemoryUI"] = { open: vi.fn() };
    open("chat", { "pinkie.fs.git": { repo: false } });
    await vi.waitFor(() => expect(text()).toContain("记忆"));
    for (const part of ["不是 git 仓库", "读不到项目", "还没有", "没有改动", "没有远端", "输出"]) {
      expect(text()).not.toContain(part);
    }
  });

  it.each(["chat", "project", "thinking", "learning", "unrestricted", "metre"])(
    "has its button in %s mode",
    (mode) => {
      open(mode, {});
      expect(document.querySelector<HTMLElement>(".pk-env-toggle")!.hidden).toBe(false);
    },
  );

  it("can stop a review that has no task rows yet", async () => {
    const { gwRequest } = open("project", {
      "pinkie.fs.git": git,
      "pinkie.work.status": { reasoning: { phase: "reviewing", requestId: "r1" } },
    });
    const stop = () =>
      [...document.querySelectorAll<HTMLButtonElement>("button.pk-env__row")].find(
        (element) => element.textContent === "停止复核",
      );
    await vi.waitFor(() => expect(stop()).toBeTruthy());
    expect(document.querySelector(".pk-env-toggle")?.textContent).toBe("环境 · 1 个在跑");
    stop()!.click();
    await vi.waitFor(() =>
      expect(gwRequest.mock.calls.map(([method]) => method)).toContain("pinkie.reasoning.cancel"),
    );
  });

  it("steps aside while something else owns the top-right corner", () => {
    const css = readFileSync("src/styles/boot/995-env-panel.css", "utf8");
    const selector = /(html:has\(\.pk-eng-drawer[^{]*)\{\s*visibility: hidden;/.exec(css)![1]!;
    document.body.innerHTML = '<button class="pk-env-toggle"></button><div class="shell"></div>';
    const away = () => document.querySelectorAll(selector.trim()).length === 1;
    expect(away()).toBe(false);
    for (const owner of ["pk-eng-drawer", "pk-metre-find"]) {
      const node = document.body.appendChild(document.createElement("aside"));
      node.className = owner;
      expect(away()).toBe(true);
      node.hidden = true;
      expect(away()).toBe(false);
      node.remove();
    }
    document.querySelector(".shell")!.classList.add("shell--nav-drawer-open");
    expect(away()).toBe(true);
    document.querySelector(".shell")!.classList.remove("shell--nav-drawer-open");
    expect(away()).toBe(false);
    const pane = document.body.appendChild(document.createElement("openclaw-chat-pane"));
    const banner = pane.appendChild(document.createElement("div"));
    banner.className = "callout danger callout--dismissible";
    expect(away()).toBe(true);
    banner.setAttribute("data-pinkie-dup", "");
    expect(away()).toBe(false);
    document.body.innerHTML = "";
  });

  // 胶囊只能在「环境」键看得见时藏，不然在跑的任务没处看、没处停。
  it("hides the composer pill only while the panel button is visible", () => {
    const css = readFileSync("src/styles/boot/995-env-panel.css", "utf8");
    const selector = /(html:has\(\.pk-env-toggle[^{]*#pinkie-work-panel[^{]*)\{/.exec(css)![1]!;
    document.body.innerHTML =
      '<div class="chat-main"></div><div id="pinkie-work-panel"></div>' +
      '<button class="pk-env-toggle"></button>';
    const hidden = () => document.querySelector(selector.trim()) !== null;
    expect(hidden()).toBe(true);
    document.documentElement.setAttribute("data-laolao-startup-home", "");
    expect(hidden()).toBe(false);
    document.documentElement.removeAttribute("data-laolao-startup-home");
    document.querySelector<HTMLElement>(".pk-env-toggle")!.hidden = true;
    expect(hidden()).toBe(false);
    document.querySelector<HTMLElement>(".pk-env-toggle")!.hidden = false;
    // 总谱开着时键收起、胶囊照旧；总谱关掉后节点还在，只是 hidden。
    const board = document.body.appendChild(document.createElement("section"));
    board.className = "pk-metre-board";
    expect(hidden()).toBe(false);
    board.hidden = true;
    expect(hidden()).toBe(true);
    board.remove();
    document.querySelector(".chat-main")!.remove();
    expect(hidden()).toBe(false);
    document.querySelector(".pk-env-toggle")!.remove();
    expect(hidden()).toBe(false);
    document.body.innerHTML = "";
  });

  it("lists running background work and the next scheduled run, and counts it on the button", async () => {
    open("project", {
      "pinkie.fs.git": git,
      "pinkie.work.status": {
        background: [
          { id: "a", state: "running", command: "npm run watch", startedAt: Date.now() - 180_000 },
          { id: "b", state: "done", command: "npm test" },
        ],
      },
      "cron.list": {
        jobs: [{ name: "定时检查", enabled: true, state: { nextRunAtMs: Date.now() + 7_200_000 } }],
      },
    });
    await vi.waitFor(() => expect(text()).toContain("定时检查"));
    await vi.waitFor(() => expect(text()).toContain("npm run watch"));
    for (const part of ["后台任务", "3 分钟", "2 小时 0 分钟后", "1 个已结束"]) {
      expect(text()).toContain(part);
    }
    expect(document.querySelector(".pk-env-toggle")?.textContent).toBe("环境 · 1 个在跑");
  });

  it("shows the branch's PR, enabled connectors and phone switches, and acts only on a click", async () => {
    const answers = {
      "pinkie.fs.git": git,
      "pinkie.pr.status": {
        current: {
          number: 7,
          title: "购物车改版",
          url: "https://github.com/me/shop/pull/7",
          state: "OPEN",
          isDraft: true,
          additions: 12,
          deletions: 3,
          statusCheckRollup: [{ conclusion: "SUCCESS" }, { conclusion: "FAILURE" }],
        },
      },
      "pinkie.connectors.list": {
        servers: [
          { name: "gmail", enabled: true },
          { name: "off-one", enabled: false },
        ],
      },
      "pinkie.phone.status": { available: true, enabled: true, screen: false },
    };
    const { gwRequest } = open("project", answers);
    await vi.waitFor(() => expect(text()).toContain("shop #7"));
    for (const part of ["购物车改版", "+12", "−3", "检查 1/2", "gmail", "手机连接"]) {
      expect(text()).toContain(part);
    }
    expect(text()).not.toContain("off-one");
    const writes = () => gwRequest.mock.calls.filter(([method]) => /set$|markReady/.test(method));
    expect(writes()).toEqual([]);
    document.querySelector<HTMLButtonElement>('[role="switch"][aria-checked="false"]')!.click();
    document.querySelector<HTMLButtonElement>(".pk-env__ready")!.click();
    await vi.waitFor(() =>
      expect(writes().map(([method, params]) => [method, params])).toEqual([
        ["pinkie.phone.set", { screen: true }],
        ["pinkie.pr.markReady", { sessionKey: "agent:project:main", number: 7 }],
      ]),
    );
  });

  it("switches fixing failed checks on only when the person presses it", async () => {
    const answers = {
      "pinkie.fs.git": git,
      "pinkie.pr.status": {
        current: { number: 7, title: "购物车改版", state: "OPEN" },
        autofix: { on: false, max: 3, note: "" },
      },
    };
    const { gwRequest } = open("project", answers);
    const toggle = () =>
      [...document.querySelectorAll<HTMLButtonElement>('[role="switch"]')].find(
        (element) => element.textContent === "检查挂了自动修",
      );
    await vi.waitFor(() => expect(toggle()).toBeTruthy());
    expect(toggle()!.getAttribute("aria-checked")).toBe("false");
    const writes = () => gwRequest.mock.calls.filter(([method]) => method === "pinkie.pr.autofix");
    expect(writes()).toEqual([]);
    toggle()!.click();
    await vi.waitFor(() =>
      expect(writes().map(([, params]) => params)).toEqual([
        { sessionKey: "agent:project:main", number: 7, on: true },
      ]),
    );
  });

  it("opens the project's instructions and memory, instructions only with a bound folder", async () => {
    const openProjectSettings = vi.fn();
    const openMemory = vi.fn();
    host["PinkieArtifacts"] = { openProjectSettings };
    host["__clekkMemoryUI"] = { open: openMemory };
    const { handle, gwRequest } = open("project", {
      "pinkie.fs.git": { repo: false },
      "pinkie.project.bind": { binding: { root: "D:\\work\\shop", name: "" } },
    });
    const button = (label: string) =>
      [...document.querySelectorAll<HTMLButtonElement>("button.pk-env__row")].find(
        (element) => element.textContent === label,
      );
    await vi.waitFor(() => expect(button("指令")).toBeTruthy());
    button("指令")!.click();
    expect(openProjectSettings).toHaveBeenCalledExactlyOnceWith("shop", "D:\\work\\shop");
    button("记忆")!.click();
    expect(openMemory).toHaveBeenCalledOnce();

    gwRequest.mockImplementation(async (method: string) =>
      method === "pinkie.project.bind" ? { binding: null } : { repo: false },
    );
    await handle.refresh();
    expect(button("指令")).toBeUndefined();
    expect(button("记忆")).toBeTruthy();
  });

  it("shows the folder, branch, changed files and this session's outputs, and opens them", async () => {
    const order: string[] = [];
    const show = vi.fn(async () => {
      order.push("show");
      return true;
    });
    const diff = vi.fn(async () => void order.push("diff"));
    const openViewer = vi.fn();
    host["__pinkieWorkbench"] = { show, diff };
    host["PinkieArtifacts"] = { openViewer };
    const { gwRequest } = open("project", {
      "pinkie.fs.git": git,
      "pinkie.artifacts.list": { items: [{ id: "a", title: "report.pdf", version: 2 }] },
    });
    await vi.waitFor(() => expect(text()).toContain("report.pdf"));
    for (const part of ["shop", "feat/cart ↑2", "origin/feat/cart", "改动 1", "输出 1"]) {
      expect(text()).toContain(part);
    }
    await vi.waitFor(() =>
      expect(new Set(gwRequest.mock.calls.map(([method]) => method))).toEqual(
        new Set([
          "cron.list",
          "pinkie.artifacts.list",
          "pinkie.connectors.list",
          "pinkie.fs.git",
          "pinkie.phone.status",
          "pinkie.pr.status",
          "pinkie.project.bind",
          "pinkie.work.status",
        ]),
      ),
    );
    const [output, change] = document.querySelectorAll<HTMLButtonElement>("button.pk-env__row");
    output?.click();
    expect(openViewer).toHaveBeenCalledExactlyOnceWith("a", { v: 2 });
    change?.click();
    await vi.waitFor(() => expect(diff).toHaveBeenCalledExactlyOnceWith("src/cart.ts"));
    // 工作台要先显示出来，差异才看得见；看到了就把面板收起，别盖住它。
    expect(order).toEqual(["show", "diff"]);
    await vi.waitFor(() =>
      expect(document.querySelector<HTMLElement>(".pk-env")!.hidden).toBe(true),
    );
    expect(localStorage.getItem("pinkie.env-panel.open")).toBe("0");
  });

  it.each([
    ["there is no workbench", undefined],
    ["the workbench will not show", { show: async () => false, diff: vi.fn() }],
    [
      "the diff fails",
      {
        show: async () => true,
        diff: async () => {
          throw new Error("boom");
        },
      },
    ],
  ])("stays open and says so when %s", async (_why, workbench) => {
    host["__pinkieWorkbench"] = workbench;
    const { handle } = open("project", {
      "pinkie.fs.git": git,
      "pinkie.artifacts.list": { items: [] },
    });
    await vi.waitFor(() => expect(text()).toContain("src/cart.ts"));
    document.querySelector<HTMLButtonElement>("button.pk-env__row")!.click();
    await vi.waitFor(() => expect(text()).toContain("打不开这个改动"));
    expect(document.querySelector<HTMLElement>(".pk-env")!.hidden).toBe(false);
    await handle.refresh();
    expect(text()).toContain("打不开这个改动");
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

  it("waits until the mode is known and remembers being closed", () => {
    const { gwRequest } = open("", {});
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
    // 从面板里打开的作品查看器盖在上面，在里面点和关掉它都不该顺手收起面板。
    const viewer = document.body.appendChild(document.createElement("div"));
    viewer.className = "pinkie-art-viewer";
    click(viewer);
    viewer.remove();
    expect(panel.hidden).toBe(false);
    click(document.body);
    expect(panel.hidden).toBe(true);
    // 工作台开着时对话没地方让，面板盖在上面，宽窗口也点别处就收起。
    vi.stubGlobal("innerWidth", 1280);
    document.querySelector<HTMLButtonElement>(".pk-env-toggle")!.click();
    document.documentElement.dataset.pinkieWb = "on";
    click(document.body);
    expect(panel.hidden).toBe(true);
    delete document.documentElement.dataset.pinkieWb;
    vi.unstubAllGlobals();
  });
});
