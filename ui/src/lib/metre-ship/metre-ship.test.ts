// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMetreShip } from "./metre-ship.ts";
import type {
  MetreShip,
  MetreShipDeps,
  ObserveHandle,
  ObserveOptions,
  ShipState,
  ShipStatus,
} from "./metre-ship.ts";

function makeWin(href: string): Window {
  return { location: { href } } as unknown as Window;
}

function makeDrawer(): HTMLElement {
  const drawer = document.createElement("div");
  drawer.className = "pk-eng-drawer";
  document.body.append(drawer);
  return drawer;
}

function makeObserve(): {
  observe: MetreShipDeps["observe"];
  disconnect: ReturnType<typeof vi.fn>;
} {
  const disconnect = vi.fn();
  const observe = vi.fn(
    (_target: Node, _options: ObserveOptions, _cb: () => void): ObserveHandle => ({ disconnect }),
  );
  return { observe, disconnect };
}

function makeDeps(overrides: Partial<MetreShipDeps> = {}): MetreShipDeps {
  return {
    doc: document,
    win: makeWin("https://example.test/chat?session=agent:metre:aaa"),
    now: () => 0,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: ((cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    }) as typeof requestAnimationFrame,
    cancelAnimationFrame: (() => undefined) as typeof cancelAnimationFrame,
    gwRequest: vi.fn(),
    observe: makeObserve().observe,
    ...overrides,
  };
}

async function waitForLoaded(ship: MetreShip, drawer: HTMLElement): Promise<ShipState> {
  await vi.waitFor(() => {
    const state = ship.stateOf(drawer);
    if (!state || state.loading) {
      throw new Error("still loading");
    }
  });
  return ship.stateOf(drawer) as ShipState;
}

function dispatchInput(node: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  node.value = value;
  node.dispatchEvent(new Event("input"));
}

function click(node: HTMLElement): void {
  node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

function makeStatus(overrides: Partial<ShipStatus> = {}): ShipStatus {
  return {
    ready: true,
    branch: "main",
    files: [],
    canCommit: true,
    commitWhy: "",
    commitToken: "commit-token",
    canPr: true,
    prWhy: "",
    prToken: "pr-token",
    ...overrides,
  };
}

function makeGw(
  status: ShipStatus,
  extra: Record<string, () => unknown> = {},
): ReturnType<typeof vi.fn> {
  return vi.fn((method: string) => {
    if (method === "pinkie.engines.ship.status") {
      return Promise.resolve(status);
    }
    const handler = extra[method];
    if (!handler) {
      return Promise.reject(new Error(`unexpected method ${method}`));
    }
    try {
      return Promise.resolve(handler());
    } catch (error) {
      return Promise.reject(error);
    }
  });
}

async function setupOpen(
  status: ShipStatus,
  extra: Record<string, () => unknown> = {},
): Promise<{ ship: MetreShip; drawer: HTMLElement; gwRequest: ReturnType<typeof vi.fn> }> {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  const drawer = makeDrawer();
  const gwRequest = makeGw(status, extra);
  const ship = createMetreShip(makeDeps({ gwRequest }));
  ship.decorate(drawer);
  await waitForLoaded(ship, drawer);
  return { ship, drawer, gwRequest };
}

beforeEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-laolao-mode");
});

describe("createMetreShip: session 识别与 decorate 基础行为", () => {
  it("data-laolao-mode 不是 metre 时，decorate 不会挂面板", () => {
    const drawer = makeDrawer();
    const ship = createMetreShip(makeDeps());
    ship.decorate(drawer);
    expect(ship.stateOf(drawer)).toBeNull();
    expect(drawer.querySelector(".pk-ship")).toBeNull();
  });

  it("url 没有 session 参数时，decorate 不会挂面板", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const drawer = makeDrawer();
    const ship = createMetreShip(makeDeps({ win: makeWin("https://example.test/chat") }));
    ship.decorate(drawer);
    expect(ship.stateOf(drawer)).toBeNull();
  });

  it("session 参数不是 agent:metre: 前缀时，decorate 不会挂面板", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const drawer = makeDrawer();
    const ship = createMetreShip(
      makeDeps({ win: makeWin("https://example.test/chat?session=agent:other:aaa") }),
    );
    ship.decorate(drawer);
    expect(ship.stateOf(drawer)).toBeNull();
  });

  it("url 无法解析时（非法 URL），sessionKey 兜底为空串，不挂面板", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const drawer = makeDrawer();
    const ship = createMetreShip(makeDeps({ win: makeWin("not a url") }));
    ship.decorate(drawer);
    expect(ship.stateOf(drawer)).toBeNull();
  });

  it("metre 模式 + 合法 session 时，decorate 会把 .pk-ship 面板挂到 drawer 上", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const drawer = makeDrawer();
    const ship = createMetreShip(makeDeps());
    ship.decorate(drawer);
    const bar = drawer.querySelector(".pk-ship");
    expect(bar).not.toBeNull();
    expect(bar?.getAttribute("role")).toBe("group");
    expect(bar?.getAttribute("aria-label")).toBe("提交和开 PR");
  });

  it("drawer 为 null/undefined 时，decorate 直接返回不抛错", () => {
    const ship = createMetreShip(makeDeps());
    expect(() => ship.decorate(null)).not.toThrow();
    expect(() => ship.decorate(undefined)).not.toThrow();
  });

  it("drawer.hidden 为 true 时，state.open 置为 false，不触发 load", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const drawer = makeDrawer();
    drawer.hidden = true;
    const gwRequest = vi.fn();
    const ship = createMetreShip(makeDeps({ gwRequest }));
    ship.decorate(drawer);
    const state = ship.stateOf(drawer);
    expect(state?.open).toBe(false);
    expect(gwRequest).not.toHaveBeenCalled();
  });

  it("从非 metre 模式切到 metre 模式再切回去时，之前挂的面板会被移除", () => {
    const drawer = makeDrawer();
    const ship = createMetreShip(makeDeps());
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    ship.decorate(drawer);
    expect(drawer.querySelector(".pk-ship")).not.toBeNull();
    document.documentElement.removeAttribute("data-laolao-mode");
    ship.decorate(drawer);
    expect(drawer.querySelector(".pk-ship")).toBeNull();
    expect(ship.stateOf(drawer)).toBeNull();
  });
});

describe("createMetreShip: 数据渲染（文件列表、分支状态、未就绪、错误）", () => {
  it('ready 且没有未提交文件时，顶部状态显示"都提交了"，提交/开 PR 按钮均可用', async () => {
    const { drawer } = await setupOpen(makeStatus({ files: [] }));
    const where = drawer.querySelector(".pk-ship__where");
    expect(where?.textContent).toBe("main · 都提交了");
    const buttons = Array.from(
      drawer.querySelectorAll(".pk-ship__acts .pk-ship__btn"),
    ) as HTMLButtonElement[];
    const commitBtn = buttons.find((b) => b.textContent === "提交…");
    const prBtn = buttons.find((b) => b.textContent === "开 PR…");
    expect(commitBtn?.disabled).toBe(false);
    expect(prBtn?.disabled).toBe(false);
  });

  it("ready 且有未提交文件时，顶部状态显示文件数量，打开提交确认框后文件列表按 status+file 渲染", async () => {
    const files = [
      { status: "M", file: "a.ts" },
      { status: "??", file: "b.ts" },
    ];
    const { drawer } = await setupOpen(makeStatus({ files }));
    const where = drawer.querySelector(".pk-ship__where");
    expect(where?.textContent).toBe("main · 2 个文件没提交");
    const commitBtn = Array.from(drawer.querySelectorAll(".pk-ship__acts .pk-ship__btn")).find(
      (b) => b.textContent === "提交…",
    ) as HTMLButtonElement;
    click(commitBtn);
    const items = Array.from(drawer.querySelectorAll(".pk-ship__files li")).map(
      (li) => li.textContent,
    );
    expect(items).toEqual(["M a.ts", "?? b.ts"]);
  });

  it('文件数超过 8 个时，列表最多显示 8 条，并追加"…还有 N 个"提示', async () => {
    const files = Array.from({ length: 9 }, (_, i) => ({ status: "M", file: `f${i}.ts` }));
    const { drawer } = await setupOpen(makeStatus({ files }));
    const commitBtn = Array.from(drawer.querySelectorAll(".pk-ship__acts .pk-ship__btn")).find(
      (b) => b.textContent === "提交…",
    ) as HTMLButtonElement;
    click(commitBtn);
    const items = drawer.querySelectorAll(".pk-ship__files li");
    expect(items.length).toBe(9);
    expect(items[8].className).toBe("pk-ship__more");
    expect(items[8].textContent).toBe("…还有 1 个");
  });

  it("ready=false 且有 why 时，显示该 why 文案", async () => {
    const { drawer } = await setupOpen(makeStatus({ ready: false, why: "不是 git 仓库" }));
    const note = drawer.querySelector(".pk-ship__note");
    expect(note?.textContent).toBe("不是 git 仓库");
  });

  it('ready=false 且没有 why 时，显示默认文案"这里用不了。"', async () => {
    const { drawer } = await setupOpen(makeStatus({ ready: false, why: undefined }));
    const note = drawer.querySelector(".pk-ship__note");
    expect(note?.textContent).toBe("这里用不了。");
  });

  it('status 请求失败时，显示"读不到 git 状态："前缀的错误提示', async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const drawer = makeDrawer();
    const gwRequest = vi.fn(() => Promise.reject(new Error("网络断了")));
    const ship = createMetreShip(makeDeps({ gwRequest }));
    ship.decorate(drawer);
    await waitForLoaded(ship, drawer);
    const note = drawer.querySelector(".pk-ship__note--warn");
    expect(note?.textContent).toBe("读不到 git 状态：网络断了");
  });

  it("canCommit 为 false 时，提交按钮禁用并显示 commitWhy 提示", async () => {
    const { drawer } = await setupOpen(makeStatus({ canCommit: false, commitWhy: "没有改动" }));
    const commitBtn = Array.from(drawer.querySelectorAll(".pk-ship__acts .pk-ship__btn")).find(
      (b) => b.textContent === "提交…",
    ) as HTMLButtonElement;
    expect(commitBtn.disabled).toBe(true);
    const notes = Array.from(drawer.querySelectorAll(".pk-ship__note")).map((n) => n.textContent);
    expect(notes).toContain("提交：没有改动");
  });

  it("canPr 为 false 时，开 PR 按钮禁用并显示 prWhy 提示", async () => {
    const { drawer } = await setupOpen(makeStatus({ canPr: false, prWhy: "分支是 main" }));
    const prBtn = Array.from(drawer.querySelectorAll(".pk-ship__acts .pk-ship__btn")).find(
      (b) => b.textContent === "开 PR…",
    ) as HTMLButtonElement;
    expect(prBtn.disabled).toBe(true);
    const notes = Array.from(drawer.querySelectorAll(".pk-ship__note")).map((n) => n.textContent);
    expect(notes).toContain("开 PR：分支是 main");
  });
});

describe("createMetreShip: 提交确认流程（commitAsk 与 commit）", () => {
  it("填写提交说明并确认提交后，会调用 commit RPC 并显示成功结果，提交框关闭、说明被清空", async () => {
    const { ship, drawer, gwRequest } = await setupOpen(
      makeStatus({ files: [{ status: "M", file: "a.ts" }] }),
      {
        "pinkie.engines.ship.commit": () => ({ head: "abcdef1234567", files: 2 }),
      },
    );
    const commitBtn = Array.from(drawer.querySelectorAll(".pk-ship__acts .pk-ship__btn")).find(
      (b) => b.textContent === "提交…",
    ) as HTMLButtonElement;
    click(commitBtn);
    const msg = drawer.querySelector(".pk-ship__input") as HTMLTextAreaElement;
    dispatchInput(msg, "修一下 bug");
    const ok = Array.from(drawer.querySelectorAll(".pk-ship__acts .pk-ship__btn")).find(
      (b) => b.textContent === "确认提交",
    ) as HTMLButtonElement;
    expect(ok.disabled).toBe(false);
    click(ok);
    await vi.waitFor(() => {
      if (!drawer.querySelector(".pk-ship__done")) {
        throw new Error("still waiting");
      }
    });
    const commitCall = gwRequest.mock.calls.find((c) => c[0] === "pinkie.engines.ship.commit");
    expect(commitCall?.[1]).toEqual({
      sessionKey: "agent:metre:aaa",
      message: "修一下 bug",
      confirm: "commit-token",
    });
    expect(drawer.querySelector(".pk-ship__done")?.textContent).toBe(
      "已提交 abcdef12（2 个文件）。",
    );
    expect(ship.stateOf(drawer)?.ask).toBe("");
    expect(ship.stateOf(drawer)?.message).toBe("");
  });

  it('commit RPC 失败时，显示"没提交："前缀的错误结果，并保留输入内容以便重试', async () => {
    const { ship, drawer } = await setupOpen(
      makeStatus({ files: [{ status: "M", file: "a.ts" }] }),
      {
        "pinkie.engines.ship.commit": () => {
          throw new Error("冲突了");
        },
      },
    );
    const commitBtn = Array.from(drawer.querySelectorAll(".pk-ship__acts .pk-ship__btn")).find(
      (b) => b.textContent === "提交…",
    ) as HTMLButtonElement;
    click(commitBtn);
    const msg = drawer.querySelector(".pk-ship__input") as HTMLTextAreaElement;
    dispatchInput(msg, "修一下 bug");
    const ok = Array.from(drawer.querySelectorAll(".pk-ship__acts .pk-ship__btn")).find(
      (b) => b.textContent === "确认提交",
    ) as HTMLButtonElement;
    click(ok);
    await vi.waitFor(() => {
      if (!drawer.querySelector(".pk-ship__done")) {
        throw new Error("still waiting");
      }
    });
    expect(drawer.querySelector(".pk-ship__done")?.textContent).toBe("没提交：冲突了");
    expect(ship.stateOf(drawer)?.message).toBe("修一下 bug");
  });

  it("点击取消会关闭提交确认框，回到操作按钮", async () => {
    const { drawer } = await setupOpen(makeStatus({ files: [{ status: "M", file: "a.ts" }] }));
    const commitBtn = Array.from(drawer.querySelectorAll(".pk-ship__acts .pk-ship__btn")).find(
      (b) => b.textContent === "提交…",
    ) as HTMLButtonElement;
    click(commitBtn);
    expect(drawer.querySelector(".pk-ship__ask")).not.toBeNull();
    const cancel = Array.from(drawer.querySelectorAll(".pk-ship__ask .pk-ship__btn")).find(
      (b) => b.textContent === "取消",
    ) as HTMLButtonElement;
    click(cancel);
    expect(drawer.querySelector(".pk-ship__ask")).toBeNull();
    expect(drawer.querySelectorAll(".pk-ship__acts .pk-ship__btn").length).toBe(2);
  });

  it("提交说明输入框清空（或只剩空白）后，确认提交按钮会恢复禁用状态", async () => {
    const { drawer } = await setupOpen(makeStatus({ files: [{ status: "M", file: "a.ts" }] }));
    const commitBtn = Array.from(drawer.querySelectorAll(".pk-ship__acts .pk-ship__btn")).find(
      (b) => b.textContent === "提交…",
    ) as HTMLButtonElement;
    click(commitBtn);
    const msg = drawer.querySelector(".pk-ship__input") as HTMLTextAreaElement;
    const ok = Array.from(drawer.querySelectorAll(".pk-ship__acts .pk-ship__btn")).find(
      (b) => b.textContent === "确认提交",
    ) as HTMLButtonElement;
    dispatchInput(msg, "写点什么");
    expect(ok.disabled).toBe(false);
    dispatchInput(msg, "   ");
    expect(ok.disabled).toBe(true);
  });
});
