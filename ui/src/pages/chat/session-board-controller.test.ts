import { html, render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SESSION_BOARD_METRE_HOST_KEY,
  SESSION_BOARD_NATIVE_ATTR,
  SessionBoardController,
} from "./session-board-controller.ts";
import { buildView, createSessionBoard } from "./session-board-data.ts";
import * as boardSource from "./session-board-source.ts";

const metreGlobals = () => window as unknown as Record<string, unknown>;

type Request = (method: string, params?: unknown) => Promise<unknown>;

const flush = async () => {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve();
  }
};

function setup(sessions: Array<Record<string, unknown>> = [], now?: () => number) {
  const root = document.createElement("div");
  document.body.append(root);
  const request = vi.fn<Request>(async (method) => {
    if (method === "sessions.list") {
      return { sessions };
    }
    if (method === "sessions.usage") {
      return { cost: 0.5 };
    }
    return { approvals: [] };
  });
  const openSession = vi.fn();
  let client: { request: Request } | null = { request };
  const controller = new SessionBoardController({
    requestUpdate: () => paint(),
    getClient: () => client,
    openSession,
    now,
  });
  // The panel is painted onto its own document.body portal node by the
  // controller itself (see paintPanel); the host root only ever renders the pill.
  const paint = () => {
    render(html`${controller.renderPill()}`, root);
    controller.layout(root);
  };
  controller.attach();
  paint();
  return {
    root,
    request,
    openSession,
    controller,
    paint,
    setClient: (next: typeof client) => {
      client = next;
    },
  };
}

const running = (key: string) => ({
  key,
  hasActiveRun: true,
  status: "running",
  startedAt: Date.now() - 90_000,
  updatedAt: Date.now(),
});

describe("SessionBoardController", () => {
  beforeEach(() => {
    document.documentElement.removeAttribute("data-laolao-mode");
  });
  afterEach(() => {
    // The pill's root and the panel's document.body portal node are both
    // direct children of body, so clearing it tears down both.
    document.body.replaceChildren();
  });

  it("keeps the pill hidden until a count arrives, then shows 在跑 N", async () => {
    const h = setup([running("agent:main:a"), running("agent:main:b")]);
    const pill = h.root.querySelector<HTMLButtonElement>(".pk-sb-pill");
    expect(pill?.hidden).toBe(true);
    window.dispatchEvent(new Event("laolao:sessions-changed"));
    await flush();
    const shown = h.root.querySelector<HTMLButtonElement>(".pk-sb-pill");
    expect(shown?.hidden).toBe(false);
    expect(shown?.textContent?.trim()).toBe("在跑 2");
    expect(shown?.title).toBe("2 个在跑");
    h.controller.detach();
  });

  it("repairs a stale sidebar tooltip cache after an unchanged authoritative badge read", async () => {
    let now = Date.now();
    const h = setup([running("agent:main:a"), running("agent:main:b")], () => now);
    try {
      window.dispatchEvent(new Event("laolao:sessions-changed"));
      await flush();
      const pill = h.root.querySelector<HTMLButtonElement>(".pk-sb-pill")!;
      expect(pill.textContent?.trim()).toBe("在跑 2");
      expect(pill.title).toBe("2 个在跑");
      expect(pill.dataset.pinkieTooltip).toBe("2 个在跑");
      expect(h.request.mock.calls.filter(([method]) => method === "sessions.list")).toHaveLength(1);

      // The legacy sidebar reads its tooltip cache ahead of the native title.
      // An unchanged authoritative count must repair that cache too.
      pill.dataset.pinkieTooltip = "都歇着呢";
      now += 6000;
      window.dispatchEvent(new Event("laolao:sessions-changed"));
      await flush();
      expect(h.request.mock.calls.filter(([method]) => method === "sessions.list")).toHaveLength(2);
      expect(h.root.querySelector(".pk-sb-pill")).toBe(pill);
      expect(pill.title).toBe("2 个在跑");
      expect(pill.dataset.pinkieTooltip).toBe("2 个在跑");

      // Hover's custom-tooltip owner removes title. Do not resurrect a
      // duplicate native tooltip on an unchanged summary repaint.
      pill.removeAttribute("title");
      pill.dataset.pinkieTooltip = "都歇着呢";
      now += 6000;
      window.dispatchEvent(new Event("laolao:sessions-changed"));
      await flush();
      expect(h.request.mock.calls.filter(([method]) => method === "sessions.list")).toHaveLength(3);
      expect(pill.dataset.pinkieTooltip).toBe("2 个在跑");
      expect(pill.hasAttribute("title")).toBe(false);
      const writes = vi.spyOn(pill, "setAttribute");
      h.paint();
      expect(writes.mock.calls.filter(([name]) => name === "data-pinkie-tooltip")).toHaveLength(0);
      writes.mockRestore();
    } finally {
      h.controller.detach();
    }
  });

  it("reads the badge at most once every 5 seconds", async () => {
    const h = setup([running("agent:main:a")]);
    window.dispatchEvent(new Event("laolao:sessions-changed"));
    window.dispatchEvent(new Event("laolao:sessions-changed"));
    h.controller.noteSessionsChanged();
    await flush();
    expect(h.request.mock.calls.filter(([m]) => m === "sessions.list")).toHaveLength(1);
    h.controller.detach();
  });

  it("portals the open panel onto document.body, outside the sidebar root", async () => {
    // Pins down the #405 regression: the panel must NOT be a descendant of the
    // host's own render root (that root stands in for <aside class="sidebar">,
    // which clips position:fixed descendants once backdrop-filter gives it a
    // containing block). It must land as a direct child of document.body instead.
    const h = setup([running("agent:main:a")]);
    h.controller.open();
    await flush();
    expect(h.root.querySelector(".pk-sb-panel")).toBeNull();
    const panel = document.body.querySelector<HTMLElement>(".pk-sb-panel");
    expect(panel).not.toBeNull();
    expect(panel?.parentElement?.parentElement).toBe(document.body);
    expect(panel?.closest("div")?.parentElement).toBe(document.body);
    h.controller.detach();
  });

  it("opens the panel, lists rows, and closes on Escape", async () => {
    const h = setup([running("agent:main:a")]);
    expect(h.controller.open()).toBe(true);
    await flush();
    const panel = document.body.querySelector<HTMLElement>(".pk-sb-panel");
    expect(panel?.getAttribute("role")).toBe("dialog");
    expect(panel?.querySelector(".pk-sb-sum")?.textContent).toBe("1 个在跑");
    expect(panel?.querySelectorAll(".pk-sb-row")).toHaveLength(1);
    expect(h.root.querySelector(".pk-sb-pill")?.getAttribute("aria-expanded")).toBe("true");
    panel?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.body.querySelector(".pk-sb-panel")).toBeNull();
    h.controller.detach();
  });

  it("folds the Pinkie panel 12 → 16 → 12, keeping the toggle focused and rows selectable", async () => {
    const h = setup(Array.from({ length: 16 }, (_, i) => running(`agent:main:s${i}`)));
    try {
      h.controller.open();
      await flush();
      const panel = document.querySelector<HTMLElement>(".pk-sb-panel")!;
      const rows = () => [...panel.querySelectorAll<HTMLElement>(".pk-sb-row")];
      const fold = () => panel.querySelector<HTMLButtonElement>("[data-sb-fold]")!;
      expect(rows()).toHaveLength(12);
      fold().focus();
      fold().click();
      expect(rows()).toHaveLength(16);
      expect(fold().textContent?.trim()).toBe("收起");
      expect(fold().getAttribute("aria-expanded")).toBe("true");
      expect(document.activeElement).toBe(fold());
      fold().click();
      expect(rows()).toHaveLength(12);
      expect(fold().textContent?.trim()).toBe("还有 4 个在跑");
      expect(fold().getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(fold());
      rows()[0].focus();
      rows()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      expect(document.activeElement).toBe(rows()[1]);
      const selected = rows()[1].dataset.sbKey;
      rows()[1].dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      expect(h.openSession).toHaveBeenCalledWith(selected);
      expect(document.querySelector(".pk-sb-panel")).toBeNull();
    } finally {
      h.controller.detach();
    }
  });

  it("opens a session from a row click and closes the panel", async () => {
    const h = setup([running("agent:main:a")]);
    h.controller.open();
    await flush();
    document.body.querySelector<HTMLElement>(".pk-sb-row")?.click();
    expect(h.openSession).toHaveBeenCalledWith("agent:main:a");
    expect(document.body.querySelector(".pk-sb-panel")).toBeNull();
    h.controller.detach();
  });

  it("loads the cost when a row is expanded and clicking the arrow does not open the session", async () => {
    const h = setup([running("agent:main:a")]);
    h.controller.open();
    await flush();
    document.body.querySelector<HTMLElement>("[data-sb-expand]")?.click();
    expect(document.body.querySelector("[data-sb-cost]")?.textContent).toBe("读取中…");
    await flush();
    expect(document.body.querySelector("[data-sb-cost]")?.textContent).toBe("$0.500");
    expect(h.openSession).not.toHaveBeenCalled();
    const usageCall = h.request.mock.calls.find(([m]) => m === "sessions.usage");
    expect(usageCall?.[1]).toEqual({ key: "agent:main:a" });
    document.body.querySelector<HTMLElement>("[data-sb-expand]")?.click();
    expect(document.body.querySelector(".pk-sb-detail")).toBeNull();
    h.controller.detach();
  });

  it("ignores a stale usage response after closing and reopening a row", async () => {
    const h = setup([running("agent:main:a")]);
    try {
      const replies: Array<(value: unknown) => void> = [];
      h.request.mockImplementation(async (method) => {
        if (method === "sessions.usage") {
          return new Promise((resolve) => {
            replies.push(resolve);
          });
        }
        return method === "sessions.list"
          ? { sessions: [running("agent:main:a")] }
          : { approvals: [] };
      });
      h.controller.open();
      await flush();
      const toggle = () =>
        document.body.querySelector<HTMLButtonElement>("[data-sb-expand]")!.click();
      toggle();
      toggle();
      toggle();
      expect(replies).toHaveLength(2);
      replies[1]({ cost: 2 });
      await flush();
      expect(document.body.querySelector("[data-sb-cost]")?.textContent).toBe("$2.000");
      replies[0]({ cost: 1 });
      await flush();
      expect(document.body.querySelector("[data-sb-cost]")?.textContent).toBe("$2.000");
      h.controller.close();
      h.controller.open();
      await flush();
      expect(document.body.querySelector("[data-sb-cost]")).toBeNull();
    } finally {
      h.controller.detach();
    }
  });

  it("closes when the user clicks outside the panel", async () => {
    const h = setup([running("agent:main:a")]);
    h.controller.open();
    await flush();
    document.body.click();
    expect(document.body.querySelector(".pk-sb-panel")).toBeNull();
    h.controller.detach();
  });

  it("moves focus into the panel when it opens", async () => {
    const h = setup([running("agent:main:a")]);
    h.controller.open();
    await flush();
    // The list is still empty when the panel opens, so focus lands on the close button.
    expect(document.activeElement?.classList.contains("pk-sb-close")).toBe(true);
    h.controller.detach();
  });

  it("marks the board offline after the gateway is lost and recovers on ready", async () => {
    const h = setup([running("agent:main:a")]);
    h.controller.handleConnection(true);
    h.controller.open();
    await flush();
    h.controller.handleConnection(false);
    expect(document.body.querySelector(".pk-sb-offline")).not.toBeNull();
    h.controller.handleConnection(true);
    await flush();
    expect(document.body.querySelector(".pk-sb-offline")).toBeNull();
    h.controller.detach();
  });

  it("folds live gateway events into the open board", async () => {
    const h = setup([running("agent:main:a")]);
    h.controller.open();
    await flush();
    h.controller.handleGatewayEvent({
      type: "event",
      event: "agent",
      payload: {
        stream: "tool",
        sessionKey: "agent:main:a",
        data: { name: "web_search" },
      },
    });
    expect(document.body.querySelector(".pk-sb-doing")?.textContent).toBe("在用搜索");
    h.controller.detach();
  });

  it("does not open the pinkie panel in the metre skin and hands the pill to the metre console", () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const toggle = vi.fn();
    metreGlobals()[SESSION_BOARD_METRE_HOST_KEY] = {
      isOpen: false,
      toggle,
      fill: vi.fn(),
    };
    const h = setup([running("agent:main:a")]);
    expect(h.controller.open()).toBe(false);
    window.dispatchEvent(new Event("laolao:sessions-changed"));
    h.root.querySelector<HTMLElement>(".pk-sb-pill")?.click();
    expect(toggle).toHaveBeenCalledWith("all");
    delete metreGlobals()[SESSION_BOARD_METRE_HOST_KEY];
    h.controller.detach();
  });

  it("paints the metre block through the console host when it is open", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const fill = vi.fn();
    metreGlobals()[SESSION_BOARD_METRE_HOST_KEY] = {
      isOpen: true,
      fill,
    };
    const h = setup([running("agent:metre:a")]);
    window.dispatchEvent(new Event("pinkie:metre-board-open"));
    await flush();
    expect(fill).toHaveBeenCalled();
    const node = fill.mock.calls.at(-1)?.[1] as HTMLElement;
    expect(fill.mock.calls.at(-1)?.[0]).toBe("all");
    expect(node.querySelector(".pk-sb-sum")?.textContent).toBe("1 个声部在奏");
    expect(node.querySelectorAll(".pk-sb-row")).toHaveLength(1);
    node.querySelector<HTMLElement>(".pk-sb-row")?.click();
    expect(h.openSession).toHaveBeenCalledWith("agent:metre:a");
    delete metreGlobals()[SESSION_BOARD_METRE_HOST_KEY];
    h.controller.detach();
  });

  it("survives detach and attach without losing its engine listeners", async () => {
    const h = setup([running("agent:main:a")]);
    h.controller.detach();
    h.controller.attach();
    h.controller.open();
    await flush();
    h.controller.handleGatewayEvent({
      type: "event",
      event: "agent",
      payload: { stream: "tool", sessionKey: "agent:main:a", data: { name: "exec" } },
    });
    expect(document.body.querySelector(".pk-sb-doing")?.textContent).toBe("在用命令");
    h.controller.detach();
  });

  it("removes the panel portal node on detach so it does not leak across re-attaches", async () => {
    const h = setup([running("agent:main:a")]);
    h.controller.open();
    await flush();
    expect(document.body.querySelector(".pk-sb-panel-host")).not.toBeNull();
    h.controller.detach();
    expect(document.body.querySelector(".pk-sb-panel-host")).toBeNull();
  });
});

// super-pinkie's legacy laolao-session-board.js still ships alongside this board and
// yields to it by checking for `.pk-sb-pill[data-native]` on every paint (#731: two
// 在跑 pills on main). Keep the marker on every node the native board draws.
describe("SessionBoardController native marker", () => {
  afterEach(() => {
    delete metreGlobals()[SESSION_BOARD_METRE_HOST_KEY];
    document.documentElement.removeAttribute("data-laolao-mode");
    document.body.replaceChildren();
  });

  it("marks the pill and the panel host so the legacy injection can yield", async () => {
    expect(SESSION_BOARD_NATIVE_ATTR).toBe("data-native");
    const h = setup([running("agent:main:a")]);
    // Present (hidden) before any count arrives, so the legacy pill yields from the start.
    expect(document.querySelector(`.pk-sb-pill[${SESSION_BOARD_NATIVE_ATTR}]`)).toBe(
      h.root.querySelector(".pk-sb-pill"),
    );
    h.controller.open();
    await flush();
    expect(
      document.body.querySelector(".pk-sb-panel-host")?.getAttribute(SESSION_BOARD_NATIVE_ATTR),
    ).toBe("1");
    h.controller.detach();
  });

  it("marks the Metre 全部会话 block it fills", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const fill = vi.fn();
    metreGlobals()[SESSION_BOARD_METRE_HOST_KEY] = { isOpen: true, fill };
    const h = setup([running("agent:metre:a")]);
    window.dispatchEvent(new Event("pinkie:metre-board-open"));
    await flush();
    const node = fill.mock.calls.at(-1)?.[1] as HTMLElement;
    expect(node.getAttribute(SESSION_BOARD_NATIVE_ATTR)).toBe("1");
    // The native board keeps drawing its Metre pill too (main behaviour, no yielding).
    expect(h.root.querySelector(`.pk-sb-pill[${SESSION_BOARD_NATIVE_ATTR}]`)).not.toBeNull();
    h.controller.detach();
  });
});

// The console moves the existing node into a fresh body on every paint.
// Drive only the view subscription: no gateway, usage lookup, or session navigation.
function mountMetreList() {
  document.documentElement.setAttribute("data-laolao-mode", "metre");
  const slot = document.createElement("div");
  const outside = document.createElement("button");
  document.body.append(slot, outside);
  let afterFill = () => {};
  const host = {
    isOpen: true,
    fill(_name: string, node: Node) {
      const body = document.createElement("div");
      body.append(node);
      slot.replaceChildren(body);
      afterFill();
    },
  };
  metreGlobals()[SESSION_BOARD_METRE_HOST_KEY] = host;
  const a = "agent:metre:a";
  const now = Date.now();
  const view = buildView(
    [
      { ...running(a), startedAt: now - 180_000 },
      ...Array.from({ length: 12 }, (_, i) => running("agent:metre:" + i)),
      { ...running("agent:metre:subagent:c"), spawnedBy: a },
      { key: "agent:metre:recent", updatedAt: now },
    ],
    {
      doing: new Map(),
      waiting: new Map(),
      errors: new Map(),
      started: new Map(),
      stale: false,
      openedAt: now,
      expandedParents: new Set([a]),
    },
    now,
    { allRows: true },
  );
  const source = createSessionBoard();
  let repaint!: () => void;
  source.view = () => view;
  source.subscribe = (notify) => {
    repaint = () => notify(view);
    return vi.fn();
  };
  const spy = vi.spyOn(boardSource, "createSessionBoardSource").mockReturnValueOnce(source);
  const h = setup();
  spy.mockRestore();
  repaint();
  const find = (selector: string) => {
    const node = slot.querySelector<HTMLElement>(selector);
    if (!node) {
      throw new Error("Missing control: " + selector);
    }
    return node;
  };
  return {
    ...h,
    host,
    slot,
    outside,
    view,
    find,
    repaint,
    onFill: (fn: () => void) => {
      afterFill = fn;
    },
  };
}

describe("Metre all-session repaint", () => {
  afterEach(() => {
    delete metreGlobals()[SESSION_BOARD_METRE_HOST_KEY];
    document.documentElement.removeAttribute("data-laolao-mode");
    document.body.replaceChildren();
  });

  it.each([
    '[data-sb-key="agent:metre:a"]',
    '[data-sb-expand="agent:metre:a"]',
    '[data-sb-kids="agent:metre:a"]',
    ".is-child",
    ".is-recent .pk-sb-row",
    "[data-sb-fold]",
  ])("keeps %s through content changes and reordering", (selector) => {
    const h = mountMetreList();
    try {
      h.find(selector).focus();
      h.view.rows[0]!.doing = "updated";
      h.repaint();
      expect(h.find(".pk-sb-doing").textContent).toBe("updated");
      expect(document.activeElement).toBe(h.find(selector));
      h.view.rows.unshift(...h.view.rows.splice(0, 2).toReversed());
      h.repaint();
      expect(document.activeElement).toBe(h.find(selector));
      expect(h.find("[data-sb-kids]").getAttribute("aria-expanded")).toBe("true");
      expect(h.request).not.toHaveBeenCalled();
      expect(h.openSession).not.toHaveBeenCalled();
    } finally {
      h.controller.detach();
    }
  });

  it("keeps the fold toggle usable and row navigation on the expanded list", () => {
    const h = mountMetreList();
    try {
      h.find("[data-sb-fold]").click();
      h.repaint();
      expect(h.find("[data-sb-fold]").getAttribute("aria-expanded")).toBe("true");
      expect(document.activeElement).toBe(h.find("[data-sb-fold]"));
      h.find(".pk-sb-row").focus();
      h.repaint();
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      );
      expect(document.activeElement).toBe(h.find(".is-child"));
    } finally {
      h.controller.detach();
    }
  });

  it("never focuses a neighbour or overrides an external focus change", () => {
    const h = mountMetreList();
    try {
      h.outside.focus();
      h.repaint();
      expect(document.activeElement).toBe(h.outside);
      h.find(".pk-sb-row").focus();
      h.view.rows.shift();
      h.repaint();
      expect(h.slot.contains(document.activeElement)).toBe(false);
      h.find("[data-sb-expand]").focus();
      h.onFill(() => h.outside.focus());
      h.repaint();
      expect(document.activeElement).toBe(h.outside);
    } finally {
      h.controller.detach();
    }
  });

  it("does not carry focus into a replacement host or a closing board", () => {
    const h = mountMetreList();
    try {
      h.find(".pk-sb-row").focus();
      const replacement = { ...h.host };
      metreGlobals()[SESSION_BOARD_METRE_HOST_KEY] = replacement;
      h.repaint();
      expect(h.slot.contains(document.activeElement)).toBe(false);
      h.find(".pk-sb-row").focus();
      h.onFill(() => {
        replacement.isOpen = false;
      });
      h.repaint();
      expect(h.slot.contains(document.activeElement)).toBe(false);
    } finally {
      h.controller.detach();
    }
  });
});
