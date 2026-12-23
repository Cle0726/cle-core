// @vitest-environment jsdom
// K6 metre-engine (3/3): the changes drawer, moved from laolao-metre-engine.js
// (loadDiff / paintDrawer and the aside in the stage markup).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { restoreHistoryAfterEach } from "../../test-helpers/restore-history.ts";
import { installMetreEngine } from "./metre-engine-boot.ts";
import { createEngineMenu } from "./metre-engine-menu.ts";
import { createEngineStage } from "./metre-engine-stage.ts";
import { createEngineStore, type EngineCatalog, type EngineView } from "./metre-engine-store.ts";
import { diffHtml, type StageChange } from "./metre-engine-text.ts";

const SESSION = "agent:metre:dashboard:current";
const SIDEBAR_KEY = "__laolaoSidebar";
const DIFF = "@@ -1 +1 @@\n+a\n-b";
const CHANGES: StageChange[] = [
  { file: "/work/app/src/login/login-form.ts", additions: 18, deletions: 3 },
  { file: "/elsewhere/notes.md", additions: 0, deletions: 0, counted: false },
];
const catalog: EngineCatalog = {
  enabled: true,
  source: "live",
  engines: [{ id: "claudeAgent", name: "Claude Code", state: "ready", models: [] }],
  levels: [],
};
const flush = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

function viewOf(changes: StageChange[] = CHANGES): EngineView {
  return {
    pref: {
      engine: "claudeAgent",
      model: "claude-sonnet-5-5",
      threadId: "t1",
      folder: "/work/app",
    },
    summary: { status: "idle", items: [], changes },
  } as EngineView;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setup(diff: (params: unknown) => unknown, changes: StageChange[] = CHANGES) {
  const view = viewOf(changes);
  const rpc = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === "pinkie.engines.diff") {
      return diff(params);
    }
    return method === "pinkie.engines.session" ? view : {};
  });
  const store = createEngineStore({ rpc, toast: vi.fn(), sessionKey: () => SESSION });
  store.key = SESSION;
  store.view = view;
  store.catalog = catalog;
  const repaint = vi.fn();
  const menu = createEngineMenu({
    doc: document,
    win: window,
    store,
    isMetre: () => true,
    repaint,
  });
  const stage = createEngineStage({
    doc: document,
    win: window,
    store,
    menu,
    isMetre: () => true,
    repaint,
    schedule: vi.fn(),
    navigateSession: vi.fn(),
  });
  stage.paint();
  const diffCalls = () => rpc.mock.calls.filter(([method]) => method === "pinkie.engines.diff");
  return { stage, store, rpc, diffCalls };
}

const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const chip = () => $(".pk-eng-stage .pk-eng-chip--changes")!;
const drawer = () => $(".pk-eng-stage > aside.pk-eng-drawer")!;
const diffBox = () => $(".pk-eng-drawer .pk-eng-diff")!;
const drawerOpen = () => $(".pk-eng-stage")!.classList.contains("pk-eng-stage--drawer");

restoreHistoryAfterEach();

beforeEach(() => {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  history.replaceState(null, "", `/chat?session=${encodeURIComponent(SESSION)}`);
  document.body.innerHTML = '<div class="chat-main"><div class="chat-thread"></div></div>';
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  document.head.querySelectorAll("script, style#pk-eng-side").forEach((node) => node.remove());
  document.documentElement.removeAttribute("data-pk-engine");
  delete document.documentElement.dataset.pkEngineTitle;
  const scope = globalThis as unknown as Record<string, unknown>;
  delete scope.Pinkie;
  delete scope[SIDEBAR_KEY];
});

describe("metre-engine changes drawer", () => {
  it("改动 opens the drawer, reads pinkie.engines.diff and lists files relative to the folder", async () => {
    const pending = deferred<unknown>();
    const { diffCalls } = setup(() => pending.promise);
    expect(drawer().hidden).toBe(true);
    expect(drawer().getAttribute("aria-label")).toBe("改动");
    expect($(".pk-eng-drawer__title")!.textContent).toBe("Changes");
    expect(drawerOpen()).toBe(false);

    chip().click();
    expect(drawer().hidden).toBe(false);
    expect(drawerOpen()).toBe(true);
    expect(chip().getAttribute("aria-pressed")).toBe("true");
    expect(diffCalls()).toEqual([["pinkie.engines.diff", { threadId: "t1" }, 30000]]);
    // still reading: the summary's own file list, and a waiting line
    expect(diffBox().textContent).toBe("正在读改动…");
    expect($(".pk-eng-drawer__sum")!.textContent).toBe("2 个文件");

    pending.resolve({ diff: DIFF, changes: CHANGES });
    await flush();
    const files = [...document.querySelectorAll<HTMLElement>(".pk-eng-drawer__file")];
    expect(files.map((row) => row.firstElementChild?.textContent)).toEqual([
      "src/login/login-form.ts",
      "/elsewhere/notes.md",
    ]);
    expect(files[0]!.firstElementChild!.getAttribute("title")).toBe(
      "/work/app/src/login/login-form.ts",
    );
    expect(files[0]!.querySelector(".pk-eng-add")!.textContent).toBe("+18");
    expect(files[0]!.querySelector(".pk-eng-del")!.textContent).toBe("−3");
    // no line counts (Antigravity): 改了, never +0 −0
    expect(files[1]!.querySelector(".pk-eng-drawer__note")!.textContent).toBe("改了");
    expect(files[1]!.querySelector(".pk-eng-add")).toBeNull();
    expect(diffBox().innerHTML).toBe(diffHtml(DIFF));
    expect(document.querySelectorAll(".pk-eng-drawer")).toHaveLength(1);
  });

  it("× closes it; a failed read says so; nothing changed reads 暂无改动", async () => {
    setup(() => Promise.reject(new Error("boom <x>")), []);
    chip().click();
    await flush();
    expect(diffBox().textContent).toBe("读不到改动：boom <x>");
    expect(diffBox().innerHTML).toContain("boom &lt;x&gt;");
    expect($(".pk-eng-drawer__files")!.textContent).toBe("暂无改动");
    expect($(".pk-eng-drawer__sum")!.textContent).toBe("");

    $(".pk-eng-drawer__close")!.click();
    expect(drawer().hidden).toBe(true);
    expect(drawerOpen()).toBe(false);
    expect(chip().getAttribute("aria-pressed")).toBe("false");
  });

  it("while open, a refresh re-reads after 4s; within 4s or closed it does not", async () => {
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const { stage, diffCalls } = setup(async () => ({ diff: DIFF, changes: CHANGES }));
    stage.afterRefresh();
    expect(diffCalls()).toHaveLength(0);

    chip().click();
    await flush();
    expect(diffCalls()).toHaveLength(1);
    now += 3_000;
    stage.afterRefresh();
    await flush();
    expect(diffCalls()).toHaveLength(1);
    now += 1_500;
    stage.afterRefresh();
    await flush();
    expect(diffCalls()).toHaveLength(2);

    chip().click();
    now += 10_000;
    stage.afterRefresh();
    await flush();
    expect(diffCalls()).toHaveLength(2);
  });

  it("keeps the latest diff when an earlier drawer read finishes last", async () => {
    const old = deferred<unknown>();
    let calls = 0;
    const { stage } = setup(() => (++calls === 1 ? old.promise : { diff: "+current" }));
    chip().click();
    stage.afterRefresh();
    chip().click();
    chip().click();
    await flush();
    old.resolve({ diff: "+old" });
    await flush();
    expect(diffBox().textContent).toBe("+current");
    expect(calls).toBe(2);
  });

  it("drops the previous thread's cached diff even inside the freshness window", async () => {
    const { stage, store, diffCalls } = setup((params) => ({
      diff: "+" + (params as { threadId: string }).threadId,
    }));
    chip().click();
    await flush();
    expect(diffBox().textContent).toBe("+t1");
    store.view = { ...viewOf(), pref: { ...store.pref(), threadId: "t2" } };
    stage.paint();
    expect(diffBox().textContent).toBe("正在读改动…");
    stage.afterRefresh();
    await flush();
    expect(diffCalls()).toHaveLength(2);
    expect(diffBox().textContent).toBe("+t2");
  });

  it("a new session closes the drawer and drops a read that lands after it", async () => {
    const reads = [deferred<unknown>(), deferred<unknown>()];
    let n = 0;
    const { stage } = setup(() => reads[n++]!.promise);
    chip().click();
    stage.reset();
    expect(stage.element).toBeNull();
    stage.paint();
    expect(drawer().hidden).toBe(true);
    expect(drawerOpen()).toBe(false);

    reads[0]!.resolve({ diff: "+stale", changes: [] });
    await flush();
    chip().click();
    expect(diffBox().textContent).toBe("正在读改动…");
    reads[1]!.resolve({ diff: DIFF, changes: CHANGES });
    await flush();
    expect(diffBox().innerHTML).toBe(diffHtml(DIFF));
  });

  it("the boot re-reads the open drawer on its refresh, like the injection's loop", async () => {
    let now = 2_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const view = viewOf();
    const gwRequest = vi.fn(async (method: string) => {
      if (method === "pinkie.engines.session") {
        return view;
      }
      if (method === "pinkie.engines.catalog") {
        return catalog;
      }
      if (method === "pinkie.engines.diff") {
        return { diff: DIFF, changes: CHANGES };
      }
      return {};
    });
    (globalThis as unknown as Record<string, unknown>)[SIDEBAR_KEY] = { gwRequest };
    const boot = installMetreEngine(globalThis as never)!;
    const diffs = () => gwRequest.mock.calls.filter(([method]) => method === "pinkie.engines.diff");
    try {
      await boot.refresh();
      expect(diffs()).toHaveLength(0);
      chip().click();
      await flush();
      expect(diffs()).toHaveLength(1);
      now += 5_000;
      await boot.refresh();
      await flush();
      expect(diffs()).toHaveLength(2);
      expect(diffBox().innerHTML).toBe(diffHtml(DIFF));
    } finally {
      boot.dispose();
    }
  });
});
