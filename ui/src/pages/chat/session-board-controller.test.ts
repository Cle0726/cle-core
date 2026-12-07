import { html, render } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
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
  const paint = () => {
    render(html`${controller.renderPill()}${controller.renderPanel()}`, root);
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

  it("opens the panel, lists rows, and closes on Escape", async () => {
    const h = setup([running("agent:main:a")]);
    expect(h.controller.open()).toBe(true);
    await flush();
    const panel = h.root.querySelector<HTMLElement>(".pk-sb-panel");
    expect(panel?.getAttribute("role")).toBe("dialog");
    expect(panel?.querySelector(".pk-sb-sum")?.textContent).toBe("1 个在跑");
    expect(panel?.querySelectorAll(".pk-sb-row")).toHaveLength(1);
    expect(h.root.querySelector(".pk-sb-pill")?.getAttribute("aria-expanded")).toBe("true");
    panel?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(h.root.querySelector(".pk-sb-panel")).toBeNull();
    h.controller.detach();
  });

  it("opens a session from a row click and closes the panel", async () => {
    const h = setup([running("agent:main:a")]);
    h.controller.open();
    await flush();
    h.root.querySelector<HTMLElement>(".pk-sb-row")?.click();
    expect(h.openSession).toHaveBeenCalledWith("agent:main:a");
    expect(h.root.querySelector(".pk-sb-panel")).toBeNull();
    h.controller.detach();
  });

  it("loads the cost when a row is expanded and clicking the arrow does not open the session", async () => {
    const h = setup([running("agent:main:a")]);
    h.controller.open();
    await flush();
    h.root.querySelector<HTMLElement>("[data-sb-expand]")?.click();
    expect(h.root.querySelector("[data-sb-cost]")?.textContent).toBe("读取中…");
    await flush();
    expect(h.root.querySelector("[data-sb-cost]")?.textContent).toBe("$0.500");
    expect(h.openSession).not.toHaveBeenCalled();
    const usageCall = h.request.mock.calls.find(([m]) => m === "sessions.usage");
    expect(usageCall?.[1]).toMatchObject({ key: "agent:main:a" });
    h.root.querySelector<HTMLElement>("[data-sb-expand]")?.click();
    expect(h.root.querySelector(".pk-sb-detail")).toBeNull();
    h.controller.detach();
  });

  it("closes when the user clicks outside the panel", async () => {
    const h = setup([running("agent:main:a")]);
    h.controller.open();
    await flush();
    document.body.click();
    expect(h.root.querySelector(".pk-sb-panel")).toBeNull();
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
    expect(h.root.querySelector(".pk-sb-offline")).not.toBeNull();
    h.controller.handleConnection(true);
    await flush();
    expect(h.root.querySelector(".pk-sb-offline")).toBeNull();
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
    expect(h.root.querySelector(".pk-sb-doing")?.textContent).toBe("在用搜索");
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
    expect(h.root.querySelector(".pk-sb-doing")?.textContent).toBe("在用命令");
    h.controller.detach();
  });
});
