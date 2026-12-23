/* @vitest-environment jsdom */
import { html, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./metre-approval-modal.ts";
import {
  formatApprovalPayload,
  formatDescendantBadge,
  resolveAlwaysAllowPattern,
  type MetreApprovalModal,
} from "./metre-approval-modal.ts";
import { ApprovalController, type ApprovalRequestPort } from "./approval-controller.ts";
import { buildApprovalQueue } from "./approval-queue-store.ts";
import type { MetreAskCard } from "./metre-ask-card.ts";
import type { PendingRequestRecord } from "../../transport/rpc-types.ts";
import type { ExecApprovalsFile, ExecApprovalsGateway, ExecApprovalsSnapshot } from "../permissions/perm-policy.ts";

function makeAllowlistGateway(initialFile: ExecApprovalsFile, initialHash = "h0") {
  let file = initialFile;
  let hash = initialHash;
  const gateway: ExecApprovalsGateway = {
    get: vi.fn(async (): Promise<ExecApprovalsSnapshot> => ({ file, hash })),
    set: vi.fn(async ({ file: nextFile, baseHash }) => {
      if (baseHash !== hash) {
        throw new Error("base hash changed since last load");
      }
      file = nextFile;
      hash = hash + "+1";
      return { file, hash };
    }),
  };
  return { gateway, getFile: () => file };
}

function record(overrides: Partial<PendingRequestRecord> = {}): PendingRequestRecord {
  return {
    id: "req-1",
    threadId: "agent:main:main",
    source: "exec_approval",
    state: "pending",
    createdAt: 100,
    expiresAt: null,
    payload: "是否允许执行：rm -rf tmp/",
    resolvedAt: null,
    resolution: null,
    ...overrides,
  };
}

function createPort(impl: ApprovalRequestPort["request"]): ApprovalRequestPort {
  return { request: impl };
}

async function mountModal(
  queue: ReturnType<typeof buildApprovalQueue>,
  controller: ApprovalController | null = null,
  onQueueChanged: (() => void) | null = null,
): Promise<{ container: HTMLDivElement; el: MetreApprovalModal }> {
  const container = document.createElement("div");
  document.body.append(container);
  render(
    html`<metre-approval-modal
      .queue=${queue}
      .controller=${controller}
      .onQueueChanged=${onQueueChanged}
    ></metre-approval-modal>`,
    container,
  );
  const el = container.querySelector("metre-approval-modal") as MetreApprovalModal;
  await el.updateComplete;
  return { container, el };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("metre-approval-modal", () => {
  const rejectSelector = ".approval-card__actions button.approval-btn--danger";
  async function draft(el: MetreApprovalModal, value: string) {
    const root = el.shadowRoot!;
    if (!root.querySelector("textarea")) {
      root.querySelector<HTMLButtonElement>(rejectSelector)!.click();
    }
    await el.updateComplete;
    const input = root.querySelector<HTMLTextAreaElement>(".approval-card__reason")!;
    input.value = value;
    input.dispatchEvent(new Event("input"));
    await el.updateComplete;
  }

  it("retains a failed rejection reason for retry and closes it after success", async () => {
    const request = vi.fn(async () => ({})).mockRejectedValueOnce(new Error("offline"));
    const changed = vi.fn();
    const controller = new ApprovalController(createPort(request), "agent:main:main");
    const { el } = await mountModal(buildApprovalQueue([record()]), controller, changed);
    const root = el.shadowRoot!;
    await draft(el, "稍后处理");
    root.querySelector<HTMLButtonElement>(rejectSelector)!.click();
    await vi.waitFor(() => expect(root.querySelector(".approval-card__error")?.textContent).toContain("offline"));
    expect(root.querySelector("textarea")?.value).toBe("稍后处理");
    expect(changed).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>(rejectSelector)!.click();
    await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
    expect(request).toHaveBeenLastCalledWith("thread.pending.cancel", expect.objectContaining({ reason: "稍后处理" }));
    expect(root.querySelector("textarea")).toBeNull();
  });

  it("keeps the original free text after failure and clears it only after a successful retry", async () => {
    const request = vi.fn(async () => ({})).mockRejectedValueOnce(new Error("offline"));
    const changed = vi.fn();
    const controller = new ApprovalController(createPort(request), "agent:main:main");
    const queue = buildApprovalQueue([
      record({ source: "user_question", payload: { question: "说明", options: [] } }),
    ]);
    const { el } = await mountModal(queue, controller, changed);
    const root = el.shadowRoot!;
    const card = root.querySelector<MetreAskCard>("metre-ask-card")!;
    await card.updateComplete;
    const input = card.shadowRoot!.querySelector("input")!;
    input.value = "  我的答案  ";
    input.dispatchEvent(new Event("input"));
    await card.updateComplete;
    const submit = card.shadowRoot!.querySelector<HTMLButtonElement>(".ask-card__btn--primary")!;
    submit.click();
    await vi.waitFor(() => expect(root.querySelector(".approval-card__error")?.textContent).toContain("offline"));
    expect(input.value).toBe("  我的答案  ");
    expect(changed).not.toHaveBeenCalled();
    submit.click();
    await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
    expect(request).toHaveBeenLastCalledWith("thread.pending.resolve", expect.objectContaining({
      resolution: { answer: "我的答案" },
    }));
    expect(input.value).toBe("");
  });

  it("does not clear a replacement question when an earlier answer succeeds", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const changed = vi.fn();
    const controller = new ApprovalController(createPort(() => pending), "agent:main:main");
    const question = (threadId: string) => buildApprovalQueue([
      record({ threadId, source: "user_question", payload: { question: "说明", options: [] } }),
    ]);
    const { el } = await mountModal(question("agent:main:main"), controller, changed);
    const card = () => el.shadowRoot!.querySelector<MetreAskCard>("metre-ask-card")!;
    card().dispatchEvent(new CustomEvent("ask-answer", { detail: { answer: "第一条" }, cancelable: true }));
    el.queue = question("agent:main:other");
    await el.updateComplete;
    await card().updateComplete;
    const input = card().shadowRoot!.querySelector("input")!;
    input.value = "第二条";
    input.dispatchEvent(new Event("input"));
    await card().updateComplete;
    finish();
    await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
    expect(input.value).toBe("第二条");
  });

  it("rejects a queued child without submitting or clearing the primary draft", async () => {
    const request = vi.fn(async () => ({}));
    const changed = vi.fn();
    const controller = new ApprovalController(createPort(request), "agent:main:main");
    const child = record({ id: "child", threadId: "child-thread", createdAt: 101 });
    const { el } = await mountModal(buildApprovalQueue([record()], [child]), controller, changed);
    await draft(el, "primary only");
    el.shadowRoot!.querySelector<HTMLButtonElement>(".approval-queue-row__actions button:first-child")!.click();
    await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
    expect(request).toHaveBeenCalledExactlyOnceWith("thread.pending.cancel", {
      threadId: "agent:main:main", requestId: "child", descendant: true,
    });
    expect(el.shadowRoot!.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("primary only");
  });

  it("retains a reason on refresh but discards it when another thread reuses the ID", async () => {
    const { el } = await mountModal(buildApprovalQueue([record()]));
    await draft(el, "original");
    el.queue = buildApprovalQueue([record()]);
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("original");
    el.queue = buildApprovalQueue([record({ threadId: "replacement" })]);
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector("textarea")).toBeNull();
  });

  it("does not close a replacement editor when the prior cancellation settles", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const controller = new ApprovalController(createPort(() => pending), "agent:main:main");
    const changed = vi.fn();
    const { el } = await mountModal(buildApprovalQueue([record()]), controller, changed);
    await draft(el, "first");
    el.shadowRoot!.querySelector<HTMLButtonElement>(rejectSelector)!.click();
    el.queue = buildApprovalQueue([record({ id: "second" })]);
    await el.updateComplete;
    await draft(el, "second");
    finish();
    await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
    expect(el.shadowRoot!.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("second");
  });

  it("opens the native dialog modally when a primary request is present", async () => {
    const queue = buildApprovalQueue([record()]);
    const { el } = await mountModal(queue);

    const dialog = el.shadowRoot!.querySelector("dialog.approval-dialog") as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(dialog.textContent).toContain("命令执行审批");
    expect(dialog.textContent).toContain("rm -rf tmp/");
  });

  it("shows no dialog and renders nothing when the queue is empty", async () => {
    const queue = buildApprovalQueue([]);
    const { el } = await mountModal(queue);

    const dialog = el.shadowRoot!.querySelector("dialog.approval-dialog") as HTMLDialogElement;
    expect(dialog.open).toBe(false);
  });

  it("tags a descendant primary request with its child-thread badge", async () => {
    const child = record({
      id: "child-1",
      threadId: "agent:main:sub",
      childThreadId: "agent:main:sub",
      childTitle: "子任务 A",
    });
    const queue = buildApprovalQueue([], [child]);
    const { el } = await mountModal(queue);

    const dialog = el.shadowRoot!.querySelector("dialog.approval-dialog") as HTMLDialogElement;
    expect(dialog.textContent).toContain("子会话");
    expect(dialog.textContent).toContain("子任务 A");
  });

  it("renders the rest of the queue as a compact list below the dialog", async () => {
    const queue = buildApprovalQueue([record({ id: "req-1", createdAt: 100 }), record({ id: "req-2", createdAt: 200 })]);
    const { el } = await mountModal(queue);

    const rows = el.shadowRoot!.querySelectorAll(".approval-queue-row");
    expect(rows.length).toBe(1);
  });

  it("calls resolve with descendant:false for a non-descendant primary and notifies onQueueChanged", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main");
    const onQueueChanged = vi.fn();
    const queue = buildApprovalQueue([record()]);
    const { el } = await mountModal(queue, controller, onQueueChanged);

    const approveButton = el.shadowRoot!.querySelector(
      ".approval-card__actions button.approval-btn--primary",
    ) as HTMLButtonElement;
    approveButton.click();
    await el.updateComplete;
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(requestSpy).toHaveBeenCalledWith(
      "thread.pending.resolve",
      expect.objectContaining({ requestId: "req-1", descendant: false }),
    );
    expect(onQueueChanged).toHaveBeenCalledTimes(1);
  });

  it("moves focus into the rejection reason and back to Reject when editing is dismissed", async () => {
    const request = vi.fn(async () => ({}));
    const controller = new ApprovalController(createPort(request), "agent:main:main");
    const { el } = await mountModal(buildApprovalQueue([record()]), controller);
    const root = el.shadowRoot!;
    const reject = root.querySelector<HTMLButtonElement>(".approval-card__actions .approval-btn--danger")!;
    reject.focus();
    reject.click();
    await el.updateComplete;

    const reason = root.querySelector<HTMLTextAreaElement>(".approval-card__reason")!;
    expect(root.activeElement).toBe(reason);
    const dismiss = [...root.querySelectorAll<HTMLButtonElement>(".approval-card__actions button")]
      .find((button) => button.textContent?.trim() === "取消")!;
    dismiss.focus();
    el.requestUpdate();
    await el.updateComplete;
    expect(root.activeElement).toBe(dismiss);
    dismiss.click();
    await el.updateComplete;

    expect(root.querySelector(".approval-card__reason")).toBeNull();
    const restored = root.querySelector<HTMLButtonElement>(".approval-card__actions .approval-btn--danger")!;
    expect(restored.textContent?.trim()).toBe("拒绝");
    expect(root.activeElement).toBe(restored);
    expect(request).not.toHaveBeenCalled();
  });

  it("does not move focus to a replacement request after the reason editor was opened", async () => {
    const { el } = await mountModal(buildApprovalQueue([record()]));
    const root = el.shadowRoot!;
    root.querySelector<HTMLButtonElement>(".approval-card__actions .approval-btn--danger")!.click();
    el.queue = buildApprovalQueue([record({ id: "replacement" })]);
    await el.updateComplete;

    expect(root.activeElement?.matches(".approval-card__reason")).not.toBe(true);
  });

  it("opens the reason textarea on 拒绝, then cancels with the trimmed reason persisted", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main");
    const queue = buildApprovalQueue([record()]);
    const { el } = await mountModal(queue, controller);

    const rejectButton = el.shadowRoot!.querySelector(
      ".approval-card__actions button.approval-btn--danger",
    ) as HTMLButtonElement;
    rejectButton.click();
    await el.updateComplete;

    const textarea = el.shadowRoot!.querySelector(".approval-card__reason") as HTMLTextAreaElement;
    expect(textarea).toBeTruthy();
    textarea.value = "  还没准备好  ";
    textarea.dispatchEvent(new Event("input"));
    await el.updateComplete;

    const confirmButton = el.shadowRoot!.querySelector(
      ".approval-card__actions button.approval-btn--danger",
    ) as HTMLButtonElement;
    confirmButton.click();
    await el.updateComplete;
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(requestSpy).toHaveBeenCalledWith(
      "thread.pending.cancel",
      expect.objectContaining({ requestId: "req-1", reason: "还没准备好", descendant: false }),
    );
  });

  it("shows an inline error and keeps the dialog open when the RPC fails", async () => {
    const controller = new ApprovalController(
      createPort(async () => {
        throw new Error("network down");
      }),
      "agent:main:main",
    );
    const queue = buildApprovalQueue([record()]);
    const { el } = await mountModal(queue, controller);

    const approveButton = el.shadowRoot!.querySelector(
      ".approval-card__actions button.approval-btn--primary",
    ) as HTMLButtonElement;
    approveButton.click();
    await el.updateComplete;
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    await el.updateComplete;

    expect(el.shadowRoot!.querySelector(".approval-card__error")?.textContent).toContain(
      "network down",
    );
    const dialog = el.shadowRoot!.querySelector("dialog.approval-dialog") as HTMLDialogElement;
    expect(dialog.open).toBe(true);
  });
});

describe("metre-approval-modal / ask_user routing", () => {
  it.each([
    { id: "question-b", threadId: "agent:main:main" },
    { id: "question-a", threadId: "agent:main:other" },
  ])("does not project another request's unsent answer into $threadId/$id", async (next) => {
    const first = record({
      id: "question-a",
      source: "user_question",
      payload: { question: "Which color?", options: ["Blue"] },
    });
    const { el } = await mountModal(buildApprovalQueue([first]));
    async function fields() {
      await el.updateComplete;
      const card = el.shadowRoot!.querySelector<MetreAskCard>("metre-ask-card")!;
      await card.updateComplete;
      return {
        input: card.shadowRoot!.querySelector<HTMLInputElement>(".ask-card__freetext-input")!,
        submit: card.shadowRoot!.querySelector<HTMLButtonElement>(".ask-card__btn--primary")!,
      };
    }

    const original = await fields();
    original.input.value = "my unsubmitted draft";
    original.input.dispatchEvent(new Event("input"));
    // A replay rebuild for the same request must not erase ongoing typing.
    el.queue = buildApprovalQueue([{ ...first }]);
    const replay = await fields();
    expect(replay.input).toBe(original.input);
    expect(replay.input.value).toBe("my unsubmitted draft");
    expect(replay.submit.disabled).toBe(false);

    // Equal question text is not evidence that this is the same request.
    el.queue = buildApprovalQueue([{ ...first, ...next }]);
    const replacement = await fields();
    expect(replacement.input.value).toBe("");
    expect(replacement.submit.disabled).toBe(true);
  });

  it("renders metre-ask-card instead of the approve/reject card for a user_question item with a valid payload", async () => {
    const queue = buildApprovalQueue([
      record({ source: "user_question", payload: { question: "继续吗？", options: ["是", "否"] } }),
    ]);
    const { el } = await mountModal(queue);

    const askCard = el.shadowRoot!.querySelector("metre-ask-card");
    expect(askCard).toBeTruthy();
    expect(el.shadowRoot!.querySelector(".approval-card__body")).toBeNull();
  });

  it("falls back to the generic card when a user_question payload fails the question/options contract", async () => {
    const queue = buildApprovalQueue([record({ source: "user_question", payload: { not: "a question" } })]);
    const { el } = await mountModal(queue);

    expect(el.shadowRoot!.querySelector("metre-ask-card")).toBeNull();
    expect(el.shadowRoot!.querySelector(".approval-card__body")).toBeTruthy();
  });

  it("resolves with the chosen answer when the ask card fires ask-answer", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main");
    const onQueueChanged = vi.fn();
    const queue = buildApprovalQueue([
      record({ source: "user_question", payload: { question: "选一个", options: ["A", "B"] } }),
    ]);
    const { el } = await mountModal(queue, controller, onQueueChanged);

    const askCard = el.shadowRoot!.querySelector("metre-ask-card")!;
    askCard.dispatchEvent(
      new CustomEvent("ask-answer", { detail: { answer: "B" }, bubbles: true, composed: true }),
    );
    await el.updateComplete;
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(requestSpy).toHaveBeenCalledWith(
      "thread.pending.resolve",
      expect.objectContaining({ requestId: "req-1", resolution: { answer: "B" }, descendant: false }),
    );
    expect(onQueueChanged).toHaveBeenCalledTimes(1);
  });

  it("cancels (skip) when the ask card fires ask-skip, with no reason field sent", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main");
    const queue = buildApprovalQueue([
      record({ source: "user_question", payload: { question: "跳过测试", options: [] } }),
    ]);
    const { el } = await mountModal(queue, controller);

    const askCard = el.shadowRoot!.querySelector("metre-ask-card")!;
    askCard.dispatchEvent(new CustomEvent("ask-skip", { bubbles: true, composed: true }));
    await el.updateComplete;
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(requestSpy).toHaveBeenCalledWith("thread.pending.cancel", {
      threadId: "agent:main:main",
      requestId: "req-1",
      descendant: false,
    });
  });

  it("keeps queued approvals inside dialog.approval-dialog so they never overlap the topbar", async () => {
    const queue = buildApprovalQueue([
      record({ id: "req-1", createdAt: 100, payload: { command: "rm -rf build/tmp" } }),
      record({ id: "req-2", createdAt: 200, source: "user_question", payload: { question: "继续？", options: ["是"] } }),
    ]);
    const { el } = await mountModal(queue);

    const dialog = el.shadowRoot!.querySelector("dialog.approval-dialog")!;
    const queueList = dialog.querySelector(".approval-queue-rest");
    expect(queueList).not.toBeNull();
    // Never render a sibling .approval-queue-rest outside <dialog> in slot="overlay".
    expect(el.shadowRoot!.querySelectorAll(":scope > .approval-queue-rest").length).toBe(0);
    // Structured command payload renders cleanly without raw JSON braces.
    expect(dialog.querySelector(".approval-card__body")?.textContent?.trim()).toBe("rm -rf build/tmp");
  });

  it("deduplicates an existing 子会话： prefix in descendant badges and formats structured payloads", async () => {
    expect(formatDescendantBadge("子会话：清理构建缓存")).toBe("子会话：清理构建缓存");
    expect(formatDescendantBadge("清理构建缓存")).toBe("子会话：清理构建缓存");
    expect(formatDescendantBadge("")).toBe("子会话");
    expect(formatApprovalPayload({ command: "git status" })).toBe("git status");
    expect(formatApprovalPayload({ summary: "更新依赖" })).toBe("更新依赖");

    const child = record({
      id: "child-dup",
      threadId: "agent:metre:sub",
      childThreadId: "agent:metre:sub",
      childTitle: "子会话：清理构建缓存",
      payload: { command: "rm -rf build/tmp" },
    });
    const { el } = await mountModal(buildApprovalQueue([], [child]));
    const badge = el.shadowRoot!.querySelector(".approval-card__badge")?.textContent?.trim();
    expect(badge).toBe("子会话：清理构建缓存");
  });
});

describe("metre-approval-modal / 始终允许", () => {
  it("resolveAlwaysAllowPattern reads the first argv token from a structured exec_approval payload", () => {
    const item = { ...record(), isDescendant: false, payload: { command: "git push", commandArgv: ["git", "push"] } };
    expect(resolveAlwaysAllowPattern(item)).toBe("git");
  });

  it("resolveAlwaysAllowPattern falls back to the first whitespace token of plain text", () => {
    const item = { ...record(), isDescendant: false, payload: "rm -rf tmp/" };
    expect(resolveAlwaysAllowPattern(item)).toBe("rm");
  });

  it("resolveAlwaysAllowPattern returns null for a non exec_approval source", () => {
    const item = {
      ...record({ source: "user_question", payload: { question: "继续吗？", options: [] } }),
      isDescendant: false,
    };
    expect(resolveAlwaysAllowPattern(item)).toBeNull();
  });

  it("hides the 始终允许 button when the controller was not wired with an allowlist gateway", async () => {
    const controller = new ApprovalController(createPort(async () => ({})), "agent:main:main");
    const queue = buildApprovalQueue([record({ payload: { command: "git push" } })]);
    const { el } = await mountModal(queue, controller);

    const buttons = [...el.shadowRoot!.querySelectorAll(".approval-card__actions button")].map(
      (button) => button.textContent?.trim(),
    );
    expect(buttons).not.toContain("始终允许");
  });

  it("writes the allowlist entry then resolves when 始终允许 is clicked", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const { gateway, getFile } = makeAllowlistGateway({ version: 1 });
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main", gateway);
    const onQueueChanged = vi.fn();
    const queue = buildApprovalQueue([record({ payload: { command: "git push" } })]);
    const { el } = await mountModal(queue, controller, onQueueChanged);

    const buttons = [...el.shadowRoot!.querySelectorAll(".approval-card__actions button")];
    const alwaysButton = buttons.find((button) => button.textContent?.trim() === "始终允许") as HTMLButtonElement;
    expect(alwaysButton).toBeTruthy();
    alwaysButton.click();
    await el.updateComplete;
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(getFile().agents?.metre?.allowlist).toEqual([{ pattern: "git" }]);
    expect(requestSpy).toHaveBeenCalledWith(
      "thread.pending.resolve",
      expect.objectContaining({ requestId: "req-1" }),
    );
    expect(onQueueChanged).toHaveBeenCalledTimes(1);
  });

  it("shows an inline error and keeps the card open when the allowlist write fails", async () => {
    const requestSpy = vi.fn(async () => ({}));
    const gateway: ExecApprovalsGateway = {
      get: vi.fn(async () => ({ file: { version: 1 }, hash: "h0" })),
      set: vi.fn(async () => {
        throw new Error("写入允许清单失败");
      }),
    };
    const controller = new ApprovalController(createPort(requestSpy), "agent:main:main", gateway);
    const queue = buildApprovalQueue([record({ payload: { command: "git push" } })]);
    const { el } = await mountModal(queue, controller);

    const buttons = [...el.shadowRoot!.querySelectorAll(".approval-card__actions button")];
    const alwaysButton = buttons.find((button) => button.textContent?.trim() === "始终允许") as HTMLButtonElement;
    alwaysButton.click();
    await el.updateComplete;
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    await el.updateComplete;

    expect(requestSpy).not.toHaveBeenCalled();
    expect(el.shadowRoot!.querySelector(".approval-card__error")?.textContent).toContain("写入允许清单失败");
    const dialog = el.shadowRoot!.querySelector("dialog.approval-dialog") as HTMLDialogElement;
    expect(dialog.open).toBe(true);
  });
});

describe("queued native exec approval descriptions", () => {
  it("distinguishes two queued approvals by the same sanitized command displayed by the primary card", async () => {
    const queue = buildApprovalQueue([
      record({ id: "fixture-primary", payload: { command: "echo fixture-primary" } }),
      record({
        id: "fixture-A",
        createdAt: 200,
        payload: { approvalKind: "exec", approvalId: "fixture-A", command: "echo fixture-A" },
      }),
      record({
        id: "fixture-B",
        createdAt: 300,
        payload: { approvalKind: "exec", approvalId: "fixture-B", command: "echo fixture-B" },
      }),
    ]);
    const { el } = await mountModal(queue, null);
    const rows = Array.from(el.shadowRoot!.querySelectorAll(".approval-queue-row"));
    expect(rows).toHaveLength(2);
    expect(el.controller).toBeNull();
    expect(el.shadowRoot!.querySelector(".approval-card__body")?.textContent).toBe("echo fixture-primary");

    const described = rows.map((row) => {
      const description = row.querySelector(".approval-queue-row__command")!;
      expect(description.tagName).toBe("CODE");
      const controls = Array.from(row.querySelectorAll("button"));
      expect(controls.map((button) => button.textContent?.trim())).toEqual(["拒绝", "允许"]);
      expect(controls.map((button) => button.getAttribute("aria-describedby"))).toEqual([
        description.id,
        description.id,
      ]);
      expect(el.shadowRoot!.getElementById(description.id)).toBe(description);
      return { id: description.id, text: description.textContent };
    });
    expect(described.map(({ text }) => text)).toEqual(["echo fixture-A", "echo fixture-B"]);
    expect(new Set(described.map(({ id }) => id)).size).toBe(2);
  });

  it("only projects a matching native request's display field, never an arbitrary or nested payload", async () => {
    const queue = buildApprovalQueue([
      record({ id: "fixture-primary", payload: { command: "echo fixture-primary" } }),
      record({
        id: "fixture-safe",
        createdAt: 200,
        payload: {
          approvalKind: "exec",
          approvalId: "fixture-safe",
          command: "echo fixture-safe",
          commandArgv: ["sentinel-raw-args"],
          env: { TEST_ONLY: "sentinel-environment" },
        },
      }),
      record({
        id: "fixture-unmarked",
        createdAt: 300,
        payload: { command: "echo sentinel-unmarked" },
      }),
      record({
        id: "fixture-other-id",
        createdAt: 400,
        payload: {
          approvalKind: "exec",
          approvalId: "not-the-queued-request",
          command: "echo sentinel-mismatched",
        },
      }),
      record({
        id: "fixture-no-display",
        createdAt: 500,
        payload: {
          approvalKind: "exec",
          approvalId: "fixture-no-display",
          systemRunPlan: { commandText: "echo sentinel-nested" },
        },
      }),
      record({
        id: "fixture-question",
        source: "user_question",
        createdAt: 600,
        payload: {
          question: "sentinel-other-kind",
          options: ["fixture"],
          command: "echo sentinel-other-kind",
          approvalKind: "exec",
          approvalId: "fixture-question",
        },
      }),
    ]);
    const { el } = await mountModal(queue, null);
    const list = el.shadowRoot!.querySelector(".approval-queue-rest")!;
    expect(list.querySelectorAll(".approval-queue-row")).toHaveLength(5);
    expect(Array.from(list.querySelectorAll("code")).map((node) => node.textContent)).toEqual([
      "echo fixture-safe",
    ]);
    expect(list.querySelectorAll("button[aria-describedby]")).toHaveLength(2);
    expect(list.textContent).not.toContain("sentinel-");
    expect(el.controller).toBeNull();
  });
});

it("keeps parallel approvals busy independently and ignores repeat clicks before repaint", async () => {
  const finish: Array<() => void> = [];
  const request = vi.fn(() => new Promise((resolve) => { finish.push(() => resolve({})); }));
  const controller = new ApprovalController(createPort(request), "agent:main:main");
  const child = record({ id: "child", threadId: "child-thread", createdAt: 101 });
  const changed = vi.fn();
  const { el } = await mountModal(buildApprovalQueue([record()], [child]), controller, changed);
  const primary = el.shadowRoot!.querySelector<HTMLButtonElement>(".approval-card__actions .approval-btn--primary")!;
  const queued = el.shadowRoot!.querySelector<HTMLButtonElement>(".approval-queue-row__actions .approval-btn--primary")!;
  primary.click();
  queued.click();
  queued.click();
  await el.updateComplete;
  expect(request).toHaveBeenCalledTimes(2);
  expect(primary.disabled).toBe(true);
  expect(queued.disabled).toBe(true);
  finish[0]!();
  await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
  expect(primary.disabled).toBe(false);
  expect(queued.disabled).toBe(true);
  finish[1]!();
  await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(2));
  expect(queued.disabled).toBe(false);
});

it("keeps a late approval error with its original thread when request ids match", async () => {
  let fail!: (error: Error) => void;
  const pending = new Promise<never>((_, reject) => { fail = reject; });
  const controller = new ApprovalController(createPort(() => pending), "agent:main:main");
  const first = buildApprovalQueue([record()]);
  const { el } = await mountModal(first, controller);
  const error = () => el.shadowRoot!.querySelector(".approval-card__error");
  el.shadowRoot!.querySelector<HTMLButtonElement>(".approval-btn--primary")!.click();
  el.queue = buildApprovalQueue([record({ threadId: "agent:main:other" })]);
  await el.updateComplete;
  fail(new Error("first thread only"));
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
  await el.updateComplete;
  expect(error()).toBeNull();
  el.queue = first;
  await el.updateComplete;
  expect(error()?.textContent).toContain("first thread only");
});

it("does not transfer a focused approval button to a replacement primary", async () => {
  const { el } = await mountModal(buildApprovalQueue([record()]));
  const root = el.shadowRoot!;
  const allow = root.querySelector<HTMLButtonElement>(".approval-btn--primary")!;
  allow.focus();
  el.queue = buildApprovalQueue([record()]);
  await el.updateComplete;
  expect(root.activeElement).toBe(allow);
  el.queue = buildApprovalQueue([record({ threadId: "other" })]);
  await el.updateComplete;
  expect(allow.isConnected).toBe(false);
  expect(root.activeElement).not.toBe(root.querySelector(".approval-btn--primary"));
});

it("keeps focus with the queued request when an earlier request arrives", async () => {
  const last = record({ id: "last", createdAt: 300 });
  const { el } = await mountModal(buildApprovalQueue([record(), last]));
  const root = el.shadowRoot!;
  const selector = ".approval-queue-row .approval-btn--primary";
  const allow = root.querySelector<HTMLButtonElement>(selector)!;
  allow.focus();
  el.queue = buildApprovalQueue([record(), record({ id: "middle", createdAt: 200 }), last]);
  await el.updateComplete;
  expect(root.activeElement).toBe(allow);
  expect(root.querySelectorAll(selector)[1]).toBe(allow);
});
