/// <reference types="vite/client" />
import { html, render } from "lit";
import { expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { SessionBoardController } from "./session-board-controller.ts";
import boardCss from "../../styles/chat/session-board.css?raw";

it("folds and unfolds the real Pinkie board with keyboard focus on the same toggle", async () => {
  const style = document.createElement("style");
  style.textContent = boardCss;
  document.head.append(style);
  const root = document.createElement("div");
  document.body.append(root);
  const sessions = Array.from({ length: 16 }, (_, i) => ({
    key: `agent:main:s${i}`,
    hasActiveRun: true,
    status: "running",
    startedAt: Date.now() - 1000,
    updatedAt: Date.now(),
  }));
  const openSession = vi.fn();
  const controller = new SessionBoardController({
    requestUpdate: () => {
      render(html`${controller.renderPill()}`, root);
      controller.layout(root);
    },
    getClient: () => ({
      request: async (method) => (method === "sessions.list" ? { sessions } : { approvals: [] }),
    }),
    openSession,
  });
  try {
    controller.attach();
    controller.open();
    const rows = () => [...document.querySelectorAll<HTMLElement>(".pk-sb-panel .pk-sb-row")];
    const fold = () => document.querySelector<HTMLButtonElement>(".pk-sb-panel [data-sb-fold]")!;
    await expect.poll(() => rows().length).toBe(12);
    const body = document.querySelector<HTMLElement>(".pk-sb-panel .pk-sb-body")!;
    const foldedHeight = body.scrollHeight;
    fold().focus();
    await userEvent.keyboard("{Enter}");
    expect(rows()).toHaveLength(16);
    expect(body.scrollHeight).toBeGreaterThan(foldedHeight);
    expect(fold().getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(fold());
    expect(rows()[15].getBoundingClientRect().height).toBeGreaterThan(0);
    await userEvent.keyboard("{Enter}");
    expect(rows()).toHaveLength(12);
    expect(body.scrollHeight).toBe(foldedHeight);
    expect(fold().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(fold());
    rows()[0].focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(rows()[1]);
    const key = rows()[1].dataset.sbKey;
    await userEvent.keyboard("{Enter}");
    expect(openSession).toHaveBeenCalledWith(key);
    expect(document.querySelector(".pk-sb-panel")).toBeNull();
  } finally {
    controller.detach();
    root.remove();
    style.remove();
  }
});

it("repairs an externally cached pill tooltip after a second real list refresh", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  let now = 1_000_000;
  const sessions = ["a", "b"].map((id) => ({
    key: `agent:main:${id}`,
    hasActiveRun: true,
    status: "running",
    updatedAt: now,
  }));
  const request = vi.fn(async (method: string) =>
    method === "sessions.list" ? { sessions } : { approvals: [] },
  );
  const controller = new SessionBoardController({
    requestUpdate: () => render(controller.renderPill(), root),
    getClient: () => ({ request }),
    openSession: () => {},
    now: () => now,
  });
  try {
    controller.attach();
    controller.noteSessionsChanged();
    const pill = () => root.querySelector<HTMLButtonElement>(".pk-sb-pill")!;
    await expect.poll(() => pill()?.title).toBe("2 个在跑");
    expect(pill().dataset.pinkieTooltip).toBe("2 个在跑");
    expect(request.mock.calls.filter(([method]) => method === "sessions.list")).toHaveLength(1);
    const samePill = pill();
    samePill.dataset.pinkieTooltip = "都歇着呢";
    now += 6000;
    controller.noteSessionsChanged();
    await expect
      .poll(() => request.mock.calls.filter(([method]) => method === "sessions.list").length)
      .toBe(2);
    await expect.poll(() => pill().dataset.pinkieTooltip).toBe("2 个在跑");
    expect(pill()).toBe(samePill);
    expect(pill().title).toBe("2 个在跑");
    expect(pill().textContent?.trim()).toBe("在跑 2");
  } finally {
    controller.detach();
    root.remove();
  }
});
