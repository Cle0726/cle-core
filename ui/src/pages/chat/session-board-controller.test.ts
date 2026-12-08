import { html, render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SESSION_BOARD_LEGACY_UI_KEY,
  SESSION_BOARD_METRE_HOST_KEY,
  SessionBoardController,
} from "./session-board-controller.ts";

const metreGlobals = () => window as unknown as Record<string, unknown>;

type Request = (method: string, params?: unknown) => Promise<unknown>;

const flush = async () => {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve();
  }
};

function setup(sessions: Array<Record<string, unknown>> = []) {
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
    expect(usageCall?.[1]).toMatchObject({ key: "agent:main:a" });
    document.body.querySelector<HTMLElement>("[data-sb-expand]")?.click();
    expect(document.body.querySelector(".pk-sb-detail")).toBeNull();
    h.controller.detach();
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

// While super-pinkie still ships the legacy laolao-session-board.js injection it draws
// its own "在跑 N" pill before the new-session control (and publishes
// window.Pinkie.sessionBoardUi). The native board must stand down, or the sidebar
// shows two pills (pr-shots #468 / #717, pinkie + Metre).
describe("SessionBoardController alongside the legacy injection", () => {
  const pinkieGlobal = () => window as unknown as { Pinkie?: Record<string, unknown> };
  /** What laolao-session-board.js leaves behind: its own pill + window.Pinkie.sessionBoardUi. */
  const loadLegacy = () => {
    pinkieGlobal().Pinkie = { ...pinkieGlobal().Pinkie, [SESSION_BOARD_LEGACY_UI_KEY]: {} };
    const legacyPill = document.createElement("button");
    legacyPill.className = "pk-sb-pill";
    legacyPill.textContent = "在跑 1";
    document.body.append(legacyPill);
    return legacyPill;
  };
  const visiblePills = () =>
    [...document.querySelectorAll<HTMLButtonElement>(".pk-sb-pill")].filter((p) => !p.hidden);

  beforeEach(() => {
    document.documentElement.removeAttribute("data-laolao-mode");
  });
  afterEach(() => {
    delete pinkieGlobal().Pinkie;
    delete metreGlobals()[SESSION_BOARD_METRE_HOST_KEY];
    document.body.replaceChildren();
  });

  it("draws no pill of its own, so the sidebar has exactly one 在跑 pill", async () => {
    const legacyPill = loadLegacy();
    const h = setup([running("agent:main:a")]);
    window.dispatchEvent(new Event("laolao:sessions-changed"));
    await flush();
    h.paint();
    expect(h.root.querySelector(".pk-sb-pill")).toBeNull();
    expect(visiblePills()).toEqual([legacyPill]);
    // No duplicate badge reads behind the legacy board's back.
    expect(h.request.mock.calls.filter(([m]) => m === "sessions.list")).toHaveLength(0);
    expect(h.controller.open()).toBe(false);
    expect(document.body.querySelector(".pk-sb-panel")).toBeNull();
    h.controller.detach();
  });

  it("does not fill the Metre 全部会话 block the legacy injection already fills", async () => {
    document.documentElement.setAttribute("data-laolao-mode", "metre");
    const fill = vi.fn();
    metreGlobals()[SESSION_BOARD_METRE_HOST_KEY] = { isOpen: true, fill };
    loadLegacy();
    const h = setup([running("agent:metre:a")]);
    window.dispatchEvent(new Event("pinkie:metre-board-open"));
    await flush();
    expect(fill).not.toHaveBeenCalled();
    expect(h.request).not.toHaveBeenCalled();
    expect(h.root.querySelector(".pk-sb-pill")).toBeNull();
    h.controller.detach();
  });

  it("takes its pill down on the next paint when the legacy injection loads late", async () => {
    const h = setup([running("agent:main:a")]);
    window.dispatchEvent(new Event("laolao:sessions-changed"));
    await flush();
    expect(h.root.querySelector<HTMLButtonElement>(".pk-sb-pill")?.hidden).toBe(false);
    const legacyPill = loadLegacy();
    h.paint();
    expect(visiblePills()).toEqual([legacyPill]);
    h.controller.detach();
  });

  it("nudges the legacy pill to read its count once per gateway connect", async () => {
    loadLegacy();
    const h = setup([running("agent:main:a")]);
    const nudged = vi.fn();
    window.addEventListener("laolao:sessions-changed", nudged);
    try {
      h.controller.handleConnection(true);
      h.controller.handleConnection(true);
      await flush();
      // Sessions already running at launch: without this the legacy pill stays
      // hidden until the first live session event (pr-shots #731 found no pill).
      expect(nudged).toHaveBeenCalledTimes(1);
      expect(h.request.mock.calls.filter(([m]) => m === "sessions.list")).toHaveLength(0);
      h.controller.handleConnection(false);
      h.controller.handleConnection(true);
      expect(nudged).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener("laolao:sessions-changed", nudged);
      h.controller.detach();
    }
  });

  it("does not broadcast sessions-changed on connect when it owns the pill itself", async () => {
    const h = setup([running("agent:main:a")]);
    const nudged = vi.fn();
    window.addEventListener("laolao:sessions-changed", nudged);
    try {
      h.controller.handleConnection(true);
      await flush();
      expect(nudged).not.toHaveBeenCalled();
      expect(h.root.querySelector<HTMLButtonElement>(".pk-sb-pill")?.hidden).toBe(false);
    } finally {
      window.removeEventListener("laolao:sessions-changed", nudged);
      h.controller.detach();
    }
  });

  it("still owns the pill when the legacy injection is not loaded", async () => {
    pinkieGlobal().Pinkie = { domWatch: {} };
    const h = setup([running("agent:main:a")]);
    window.dispatchEvent(new Event("laolao:sessions-changed"));
    await flush();
    expect(visiblePills()).toHaveLength(1);
    expect(visiblePills()[0]?.parentElement).toBe(h.root);
    h.controller.detach();
  });
});
