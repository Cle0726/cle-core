/* @vitest-environment jsdom */
// K8-4 late-approval evidence for the live metre-web wiring: a wire-shaped
// `metre.board.snapshot` reply with one queued approval, parsed by the real
// transport parser, through BoardController and main.ts's projection into the
// live score pane. No socket, filesystem or gateway module (the gateway side of
// the same flow is src/gateway/metre-board-pending.test.ts).
//
// The `it.fails` case is a known defect written with the correct expectation:
// drop `.fails` in the PR that fixes it.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MetreEnsembleBoard } from "../components/ensemble/metre-ensemble-board.js";
import "../components/ensemble/metre-ensemble-board.js";
import type { MetreApp } from "../components/metre-app.js";
import "../components/metre-app.js";
import type { MetreTopbar } from "../components/topbar/metre-topbar.js";
import { BoardController } from "../controllers/board-controller.js";
import { toBoardSnapshotView } from "../controllers/live-shell-facade.js";
import { bindLiveShellActions, projectBoardStateToEnsembleModel } from "../main.js";
import { parseMetreBoardSnapshot } from "../transport/metre-board-client.js";

afterEach(() => {
  document.body.innerHTML = "";
});

const controllerHost = {
  addController: () => {},
  removeController: () => {},
  requestUpdate: () => {},
  updateComplete: Promise.resolve(true),
};

describe("K8-4 late approval score wiring", () => {
  it("counts and opens a queued approval from the live score pane", async () => {
    const snapshot = parseMetreBoardSnapshot({
      generatedAt: 11,
      rawCount: 1,
      lastSequence: 1,
      voices: [{ threadId: "t1", parentThreadId: null, title: "待审任务", mark: "wait" }],
      pending: [{ id: "approval-1", threadId: "t1", source: "approval", summary: "允许操作" }],
    });
    expect(snapshot?.pending.map((item) => item.id)).toEqual(["approval-1"]);
    if (!snapshot) {
      throw new Error("fixture snapshot did not parse");
    }

    const fetchSnapshot = vi.fn(async () => ({
      ok: true as const,
      data: toBoardSnapshotView(snapshot),
      fetchedAt: 11,
    }));
    const controller = new BoardController(controllerHost, {
      board: { fetchSnapshot, fetchPendingCount: vi.fn(), fetchExternalVoices: vi.fn() },
    });
    await controller.refreshNow();
    expect(controller.getTotalPendingCount()).toBe(1);
    const model = projectBoardStateToEnsembleModel(controller.getState());
    expect(model.pendingCount).toBe(1);

    const app = document.createElement("metre-app") as MetreApp;
    app.model = { sessions: [], connection: "connected", selectedKey: null, boardSnapshot: model };
    const actions = bindLiveShellActions(app, {
      rpc: { request: vi.fn() },
      getSelectedKey: () => null,
      setSelectedKey: vi.fn(),
      refreshSessions: vi.fn(),
      themeTarget: document.documentElement,
      themeStorage: localStorage,
      isThemeCurrentlyDark: () => false,
      onBoardRefresh: () => {
        void controller.refreshNow();
      },
    });
    const jump = vi.fn();
    app.addEventListener("metre-session-jump", jump);
    document.body.append(app);
    await app.updateComplete;
    const topbar = app.shadowRoot?.querySelector<MetreTopbar>("metre-topbar");
    expect(topbar).toBeTruthy();
    await topbar?.updateComplete;
    const score = [...(topbar?.shadowRoot?.querySelectorAll("button") ?? [])].find((button) =>
      button.textContent?.includes("总谱"),
    );
    expect(score).toBeTruthy();
    score?.click();
    await app.updateComplete;
    const board = app.shadowRoot?.querySelector<MetreEnsembleBoard>("metre-ensemble-board");
    expect(board).toBeTruthy();
    await board?.updateComplete;
    const root = board?.shadowRoot;
    expect(root?.textContent).toContain("待审任务");
    expect(root?.textContent).toContain("等待审批");
    const badge = root?.querySelector<HTMLButtonElement>(".pending-badge");
    expect(badge?.textContent?.replace(/\s+/g, " ").trim()).toBe("待处理 1");
    expect(badge?.classList.contains("has-pending")).toBe(true);
    expect(root?.textContent).toContain("待答");

    badge?.click();
    await board?.updateComplete;
    expect(root?.querySelector(".pending-badge")?.getAttribute("aria-pressed")).toBe("true");
    expect(root?.textContent).toContain("待审任务");
    root?.querySelector<HTMLButtonElement>(".refresh-btn")?.click();
    expect(fetchSnapshot).toHaveBeenCalledTimes(2);
    root?.querySelector<HTMLButtonElement>(".pending-action")?.click();
    expect(jump.mock.calls[0]?.[0].detail).toEqual({ key: "t1" });
    actions.dispose();
  });

  // Known defect: an initial snapshot failure reaches the board as an empty,
  // error-free model, so the live score pane never says the read failed.
  it.fails("shows an initial snapshot error on the live score pane", async () => {
    const model = projectBoardStateToEnsembleModel({
      status: "error",
      messageZh: "读取失败",
      snapshot: null,
      lastUpdatedAt: null,
      onlyPending: false,
      externalOnly: false,
    });
    expect(model.pendingCount).toBe(0);
    const board = document.createElement("metre-ensemble-board") as MetreEnsembleBoard;
    board.model = model;
    document.body.append(board);
    await board.updateComplete;
    expect(board.shadowRoot?.textContent).toContain("读取失败");
  });
});
