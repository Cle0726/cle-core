// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createExamMode, type ExamPaperSummary } from "./exam.ts";
import type { StudyGameHost } from "./types.ts";

afterEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

async function mountLobby(
  real: ExamPaperSummary[],
  onAbandon?: (params: Record<string, unknown>) => Promise<unknown>,
) {
  const root = document.createElement("div");
  root.id = "pinkie-study-desk";
  document.body.append(root);
  const toast = vi.fn();
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === "boss.state") {
      return { phase: "normal", daysLeft: 10, hpPercent: 80 };
    }
    if (method === "exam.papers") {
      return { real, papers: [], realStatus: { found: real.length, ready: real.length } };
    }
    if (method === "exam.abandon") {
      return onAbandon ? onAbandon(params ?? {}) : {};
    }
    throw new Error(`unexpected exam call: ${method}`);
  });
  const game = { call, toast, art: () => "" } as unknown as StudyGameHost;
  const page = await createExamMode({ game }).mountExam(root);
  const chip = (month: string) =>
    [...root.querySelectorAll<HTMLButtonElement>(".pke-chip")].find(
      (btn) => btn.querySelector("b")?.textContent === month,
    )!;
  const modal = () => root.querySelector<HTMLElement>(".pke-lobby-modal");
  const modalBtn = (label: string) =>
    [...(modal()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
      (btn) => btn.textContent === label,
    )!;
  return { root, page, call, toast, chip, modal, modalBtn };
}

describe("exam lobby modal focus and abandon identity", () => {
  it("focuses the primary action in choose and cancel in abandon, restoring opener on Escape, cancel, and backdrop", async () => {
    const { root, page, call, chip, modal, modalBtn } = await mountLobby([
      {
        paperId: "p-closed",
        title: "2025 年 6 月真题",
        year: 2025,
        month: 6,
        attempts: 1,
        best: 88.5,
        lastAttemptId: "prev-1",
      },
      {
        paperId: "p-open",
        title: "2025 年 7 月真题",
        year: 2025,
        month: 7,
        attempts: 1,
        best: 95,
        lastAttemptId: "prev-2",
        open: true,
        openAttemptId: "draft-2",
        openDone: 5,
        openRemainingMs: 600_000,
      },
    ]);
    try {
      const closedChip = chip("06");
      closedChip.click();
      expect(modal()).not.toBeNull();
      expect(document.activeElement).toBe(modalBtn("预览整卷与解析"));
      expect([...modal()!.querySelectorAll("button")].map((btn) => btn.textContent)).toEqual([
        "取消",
        "再考一次",
        "预览整卷与解析",
      ]);
      expect(modalBtn("预览整卷与解析").classList.contains("pkg-btn")).toBe(true);
      expect(modalBtn("再考一次").classList.contains("pks-pull")).toBe(true);
      expect(modal()?.querySelector("p")?.textContent).toContain("最高 88.5 分");

      const esc = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
      page.keydown?.(esc);
      expect(esc.defaultPrevented).toBe(true);
      expect(modal()).toBeNull();
      expect(document.activeElement).toBe(closedChip);

      closedChip.click();
      expect(document.activeElement).toBe(modalBtn("预览整卷与解析"));
      modalBtn("取消").click();
      expect(modal()).toBeNull();
      expect(document.activeElement).toBe(closedChip);

      // Backdrop click restores focus only when the modal currently holds focus.
      closedChip.click();
      modal()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(modal()).toBeNull();
      expect(document.activeElement).toBe(closedChip);

      const outside = document.createElement("button");
      root.append(outside);
      closedChip.click();
      outside.focus();
      modal()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(modal()).toBeNull();
      expect(document.activeElement).toBe(outside);

      // Paper with open draft focuses "接着考", and entering "放弃草稿" focuses "再看看".
      const openChip = chip("07");
      openChip.click();
      expect(document.activeElement).toBe(modalBtn("接着考"));
      expect([...modal()!.querySelectorAll("button")].map((btn) => btn.textContent)).toEqual([
        "取消",
        "放弃草稿",
        "看上次解析",
        "接着考",
      ]);
      expect(modalBtn("接着考").classList.contains("pkg-btn")).toBe(true);
      expect(modal()?.querySelector("p")?.textContent).toContain("最高 95 分");
      expect(modal()?.querySelector("p")?.textContent).toContain("已答 5 题 · 剩余 10:00");
      expect(modal()?.querySelector("p")?.textContent).toContain(
        "要接着考，还是回看上次整卷解析？",
      );
      modalBtn("放弃草稿").click();
      expect(document.activeElement).toBe(modalBtn("再看看"));

      page.keydown?.(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
      expect(modal()).toBeNull();
      expect(document.activeElement).toBe(openChip);

      openChip.click();
      modalBtn("放弃草稿").click();
      modalBtn("再看看").click();
      expect(modal()).toBeNull();
      expect(document.activeElement).toBe(openChip);

      expect(call.mock.calls.filter(([method]) => method === "exam.abandon")).toHaveLength(0);
    } finally {
      page.unmount?.();
    }
  });

  it("shows '放弃中…', restores button on failure, and checks modal identity when a late abandon resolves", async () => {
    let pending: { resolve: () => void; reject: (err: Error) => void } | null = null;
    const { page, toast, chip, modal, modalBtn } = await mountLobby(
      [
        {
          paperId: "p-1",
          title: "真题一",
          year: 2025,
          month: 6,
          attempts: 1,
          lastAttemptId: "last-1",
          open: true,
          openAttemptId: "draft-1",
          openDone: 3,
          openRemainingMs: 120_000,
        },
        {
          paperId: "p-2",
          title: "真题二",
          year: 2025,
          month: 7,
          attempts: 1,
          lastAttemptId: "last-2",
        },
      ],
      () =>
        new Promise<void>((resolve, reject) => {
          pending = { resolve, reject };
        }),
    );
    try {
      // Failure path restores "确认放弃" label and re-enables buttons.
      const firstChip = chip("06");
      firstChip.click();
      modalBtn("放弃草稿").click();
      const confirm = modalBtn("确认放弃");
      confirm.click();
      expect(confirm.disabled).toBe(true);
      expect(confirm.textContent).toBe("放弃中…");
      expect(firstChip.disabled).toBe(true);

      pending!.reject(new Error("网络断开"));
      await vi.waitFor(() => {
        expect(toast).toHaveBeenCalledWith("网络断开");
      });
      expect(confirm.disabled).toBe(false);
      expect(confirm.textContent).toBe("确认放弃");
      expect(firstChip.disabled).toBe(false);

      // Late resolution after the user escaped and opened a different paper modal
      // must not dismiss the newer modal.
      confirm.click();
      expect(confirm.textContent).toBe("放弃中…");
      page.keydown?.(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
      expect(modal()).toBeNull();
      // First chip is disabled while abandon is in flight, so Escape must not focus it.
      expect(document.activeElement).not.toBe(firstChip);

      const secondChip = chip("07");
      secondChip.click();
      const newerModal = modal();
      expect(newerModal?.querySelector("h3")?.textContent).toBe("真题二");

      pending!.resolve();
      for (let i = 0; i < 6; i++) {
        await Promise.resolve();
      }
      expect(modal()).toBe(newerModal);
      expect(newerModal?.isConnected).toBe(true);
    } finally {
      page.unmount?.();
    }
  });
});
